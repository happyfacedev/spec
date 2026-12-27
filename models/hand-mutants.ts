import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const fixtures = [
  {
    name: 'review limit blocks at two changes',
    file: 'src/core/pipeline.ts',
    original: 'rounds > most + answeredRoundQuestions(questions, who)',
    replacement: 'rounds >= most + answeredRoundQuestions(questions, who)',
  },
  {
    name: 'tests findings go back to the tester',
    file: 'src/core/pipeline.ts',
    original: "return roundLimit(history, questions, 'reviewer') ?? { stage: 'implementer' };",
    replacement: "return roundLimit(history, questions, 'reviewer') ?? { stage: last.findings?.some((f) => f.tests === true) && pipeline.includes('tester') ? 'tester' : 'implementer' };",
  },
  {
    name: 'marked findings leave the light lane',
    file: 'src/core/advance.ts',
    original: "if (report.lane === 'full' || widen) return 'full';",
    replacement: "if (report.lane === 'full' || widen || report.findings.some((f) => f.spec === true || f.tests === true)) return 'full';",
  },
];

const parent = resolve('models/.mutation');
mkdirSync(parent, { recursive: true });
const sandbox = mkdtempSync(parent + '/hand-');
try {
  cpSync('src', sandbox + '/src', { recursive: true });
  for (const file of ['package.json', 'tsconfig.json', 'models/known-gaps.json', 'models/run.ts', 'models/explore', 'models/pipeline']) {
    cpSync(file, sandbox + '/' + file, { recursive: true });
  }
  const check = () => spawnSync(process.execPath, ['--import', 'tsx', 'models/run.ts'], {
    cwd: sandbox, encoding: 'utf8',
  });
  const clean = check();
  if (clean.error || clean.status !== 0) throw new Error('Hand-mutant baseline failed: ' + clean.stderr);
  for (const fixture of fixtures) {
    const file = sandbox + '/' + fixture.file;
    const source = readFileSync(file, 'utf8');
    if (source.split(fixture.original).length !== 2) throw new Error('Expected one mutation anchor for ' + fixture.name);
    writeFileSync(file, source.replace(fixture.original, fixture.replacement));
    const mutant = check();
    writeFileSync(file, source);
    const cause = mutant.stdout.split('\n').find((line) => / \| (FAIL|UNREACHED) \| /.test(line));
    if (mutant.error || mutant.status !== 1 || !cause) {
      process.exitCode = 1;
      console.log('UNDETECTED ' + fixture.name + ' ' + mutant.stderr);
    } else console.log('KILLED ' + fixture.name + '\n' + cause);
  }
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}

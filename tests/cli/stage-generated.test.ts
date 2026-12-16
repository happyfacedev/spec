import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitFixture, report } from '../helpers';

const done = report('role: implementer\nticket: TASK-101\nresult: done\nsummary: Updated provider selection');
const rebuild = 'touch .git/generator-ran && cp src/app.ts bundle.txt && rm -f obsolete.txt && cp bundle.txt new-bundle.txt';

async function fixture(command: string, specGlobs: string[] = []) {
  const fx = gitFixture('spec-stage-generated', {
    setup(dir) {
      const path = join(dir, 'spec/config.json');
      const config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      config.codeGlobs = ['**'];
      config.generated = { globs: ['bundle.txt', 'new-bundle.txt', 'obsolete.txt'], command };
      config.specGlobs = specGlobs;
      config.testCommand = 'touch .git/test-ran && cp passed.json "{report}"';
      config.checkCommands = [{ command: 'touch .git/gate-ran', stages: 'all' }];
      writeFileSync(path, JSON.stringify(config));
      writeFileSync(join(dir, 'bundle.txt'), 'old bundle\n');
      writeFileSync(join(dir, 'obsolete.txt'), 'old output\n');
      writeFileSync(join(dir, 'passed.json'), JSON.stringify({ testResults: [{ assertionResults: [{ title: 'PRV-001/S1 Streams tokens', status: 'passed' }] }] }));
    },
  });
  const started = await fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer');
  expect(started.code, started.stderr).toBe(0);
  return fx;
}

it('PIP-005/S18 Stale generated files are refused before any stage command', async () => {
  const fx = await fixture(rebuild);
  const updated = 'export const updated = true;\n';
  writeFileSync(join(fx.repo, 'src/app.ts'), updated);
  writeFileSync(join(fx.repo, 'bundle.txt'), 'staged bundle\n');
  expect(fx.git('add', 'bundle.txt').code).toBe(0);
  const index = fx.git('write-tree').stdout;
  writeFileSync(join(fx.repo, 'bundle.txt'), 'unstaged bundle\n');

  const out = await fx.spec(done, 'check-report', 'implementer', 'TASK-101');
  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(out.stdout).toContain(`generated files are stale: bundle.txt, new-bundle.txt, obsolete.txt; run ${rebuild}`);
  expect(readFileSync(join(fx.repo, 'bundle.txt'), 'utf8')).toBe('unstaged bundle\n');
  expect(readFileSync(join(fx.repo, 'obsolete.txt'), 'utf8')).toBe('old output\n');
  expect(existsSync(join(fx.repo, 'new-bundle.txt'))).toBe(false);
  expect(fx.git('write-tree').stdout).toBe(index);
  expect(existsSync(join(fx.repo, '.git/generator-ran'))).toBe(true);

  const refused = await fx.spec(done, 'ticket', 'advance', 'TASK-101', '--report', '-');
  expect(refused.code, refused.stderr).toBe(1);
  expect(refused.stderr).toContain(`run ${rebuild}`);
  for (const marker of ['test-ran', 'gate-ran']) expect(existsSync(join(fx.repo, '.git', marker))).toBe(false);

  writeFileSync(join(fx.repo, 'bundle.txt'), updated);
  writeFileSync(join(fx.repo, 'new-bundle.txt'), updated);
  expect(fx.git('rm', 'obsolete.txt').code).toBe(0);
  const advance = await fx.spec(done, 'ticket', 'advance', 'TASK-101', '--report', '-');
  expect(advance.code, advance.stderr).toBe(0);
  expect(fx.git('show', 'HEAD:bundle.txt').stdout).toBe(updated);
  expect(fx.git('show', 'HEAD:new-bundle.txt').stdout).toBe(updated);
  for (const marker of ['test-ran', 'gate-ran']) expect(existsSync(join(fx.repo, '.git', marker))).toBe(true);
});

it('PIP-005/S19 A failed generator or a change to an intent file cannot pass', async () => {
  const failed = `${rebuild}; echo build-broke; exit 1`;
  for (const entry of [
    { command: failed, spec: [], problem: `generated command failed: build-broke; run ${failed}` },
    { command: rebuild, spec: ['bundle.txt'], problem: `generated command ${rebuild} changes paths outside the stage's generated outputs: bundle.txt` },
  ]) {
    const fx = await fixture(entry.command, entry.spec);
    writeFileSync(join(fx.repo, 'src/app.ts'), 'updated\n');
    const out = await fx.spec(done, 'check-report', 'implementer', 'TASK-101');
    expect(out.code).toBe(1);
    expect(out.stdout).toContain(entry.problem);
    expect(readFileSync(join(fx.repo, 'bundle.txt'), 'utf8')).toBe('old bundle\n');
    for (const marker of ['test-ran', 'gate-ran']) expect(existsSync(join(fx.repo, '.git', marker))).toBe(false);
  }
});

it('PIP-005/S20 A stage that changes only tests does not run the generator', async () => {
  const fx = await fixture(rebuild);
  writeFileSync(join(fx.repo, 'tests/new.test.ts'), '// a test-only edit\n');
  const out = await fx.spec(done, 'check-report', 'implementer', 'TASK-101');
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(existsSync(join(fx.repo, '.git/generator-ran'))).toBe(false);
  for (const marker of ['test-ran', 'gate-ran']) expect(existsSync(join(fx.repo, '.git', marker))).toBe(true);
});

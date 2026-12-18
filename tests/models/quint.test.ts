import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { impactPath } from '../../models/impact';
import { knownUnspecifiedPath } from '../../models/completeness/coverage';
import { tempDir } from '../tmp';
import { testGitEnv } from '../git-environment';

const repo = resolve(import.meta.dirname, '../..');
const tsx = join(repo, 'node_modules/tsx/dist/cli.mjs');
const runner = join(repo, 'models/run.ts');
const manifest = 'models/workspace/demo.gate.json';
const modelled = 'spec/modules/pipeline/features/PIP-001-modelled.md';
const uncited = 'spec/modules/pipeline/features/PIP-999-uncited.md';
const profile = { step: 'step', samples: 2, steps: 3 };
const gate = {
  main: 'demo', test: true,
  runs: [{ ...profile, invariants: ['inv_holds'] }],
  known: { inv_known: 'fixture finding' },
  witnesses: [{ ...profile, name: 'w_once' }],
};

function fixture(quintCli?: string) {
  const cwd = tempDir('quint-gates-');
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  const git = (...args: string[]) => execFileSync('git', args, { env: testGitEnv(), cwd, stdio: 'pipe' });
  const models = (args: string[], env?: NodeJS.ProcessEnv) => {
    const run = spawnSync(process.execPath, [tsx, runner, ...args], { cwd, env: testGitEnv({ ...process.env, ...env }), encoding: 'utf8', timeout: 60_000 });
    if (run.error) throw run.error;
    return { status: run.status, output: run.stdout + run.stderr };
  };
  put('.gitignore', `/node_modules\n${impactPath}\n`);
  put('package.json', '{"type":"module"}\n');
  if (quintCli === undefined) symlinkSync(join(repo, 'node_modules'), join(cwd, 'node_modules'), 'dir');
  else put('node_modules/@informalsystems/quint/dist/src/cli.js', quintCli);
  put(modelled, 'Modelled feature\n');
  put(uncited, 'Uncited feature\n');
  put('models/MUTATION.md', '');
  put(knownUnspecifiedPath, '[]\n');
  put('models/pipeline/demo.explore.ts', `export default { name: 'fixture explorer', outside: [], run: () => ({
    states: 1, transitions: 0, maxDepth: 0, elapsedMs: 0, properties: [], interruptedProbes: [],
  }) };\n`);
  put('models/workspace/demo.qnt', `// PIP-001/R1
module demo {
  var n: int
  action init = n' = 0
  action step = n' = n + 1
  val inv_holds = n >= 0
  val inv_known = n < 1
  val w_once = n != 1
  val w_never = n != -1
  run firstTest = init.then(step).expect(n == 1)
}
`);
  put(manifest, JSON.stringify(gate));
  git('init', '-q', '-b', 'main');
  git('add', '--all');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '-qm', 'Fixture baseline');
  return { put, git, models, cwd };
}

it('PIP-036/S3 scopes the guarded Quint runs to the working-tree diff and supports forcing them', () => {
  const { put, git, models } = fixture();
  const guard = ['--guard', 'main'];
  put(uncited, 'Uncited edit\n');
  const skip = models(guard);
  expect(skip.status, skip.output).toBe(0);
  expect(skip.output).toContain('SKIPPED (no modelled unit touched)');
  expect(skip.output).toContain('fixture explorer');
  expect(skip.output).toContain('No model intent changes.');
  expect(skip.output).not.toContain('Quint gate accounting:');

  for (const args of [[], [...guard, '--all']]) {
    const full = models(args);
    expect(full.status, full.output).toBe(0);
    expect(full.output).toContain('Quint gate accounting: 4/4 required checks completed');
  }
  put(modelled, 'Modelled edit\n');
  const modelledDiff = models(guard);
  expect(modelledDiff.status, modelledDiff.output).toBe(0);
  expect(modelledDiff.output).toContain('4/4 required checks completed');
  git('restore', '--', modelled);
  put('models/workspace/new-profile.md', 'Untracked profile documentation\n');
  const modelsDiff = models(guard);
  expect(modelsDiff.status, modelsDiff.output).toBe(0);
  expect(modelsDiff.output).toContain('4/4 required checks completed');
}, 120_000);

it('PIP-036/S3 does not fail on a stale, an unreadable or a missing impact report, and a guard scopes by what the models cite now', () => {
  const { put, git, models, cwd } = fixture();
  const guard = ['--guard', 'main'];
  const row = (output: string) => output.split('\n').find((line) => line.includes('Model impact index')) ?? '';
  const missing = models(guard);
  expect(missing.status, missing.output).toBe(0);
  expect(row(missing.output)).toContain('PASS');
  expect(row(missing.output)).toContain('1 features cited by 1 models');
  put(impactPath, '{"formatVersion":1,"units":{"PIP-999":["models/gone.qnt"]},"models":{"models/gone.qnt":{}}}\n');
  const stale = models(guard);
  expect(stale.status, stale.output).toBe(0);
  expect(row(stale.output)).toContain('1 features cited by 1 models');
  put(impactPath, 'not json');
  expect(models(guard).status).toBe(0);
  // The run never rewrites the report.
  expect(readFileSync(join(cwd, impactPath), 'utf8')).toBe('not json');
  // A spec edit to a feature a model cites runs Quint even though the report lists no model for it.
  put(modelled, 'Modelled edit\n');
  const scoped = models(guard);
  expect(scoped.status, scoped.output).toBe(0);
  expect(scoped.output).toContain('4/4 required checks completed');
  // `--write-impact` writes the report, and only then.
  git('restore', '--', modelled);
  const written = models(['--write-impact']);
  expect(written.status, written.output).toBe(0);
  expect(row(written.output)).toContain('local report written');
  expect(JSON.parse(readFileSync(join(cwd, impactPath), 'utf8'))).toMatchObject({ units: { 'PIP-001': ['models/workspace/demo.qnt'] } });
}, 120_000);

it('PIP-036/S4 accounts for a mixed manifest and fails when required Quint checks cannot complete', () => {
  const { put, models } = fixture();
  const full = models([]);
  expect(full.status, full.output).toBe(0);
  expect(full.output).toContain('4/4 required checks completed');
  expect(full.output).toContain('w_once | REACHED');
  expect(full.output).toContain('inv_known | KNOWN');
  expect(full.output).toContain('Quint scripted runs | PASS');

  put(manifest, JSON.stringify({
    ...gate, runs: [{ ...profile, invariants: ['inv_holds', 'inv_missing'] }],
    known: { inv_missing: 'missing known re-check' },
    witnesses: [{ ...profile, name: 'w_never' }, { ...profile, name: 'w_missing' }],
  }));
  const failed = models([]);
  expect(failed.status, failed.output).toBe(1);
  expect(failed.output).toContain('2/6 required checks completed');
  expect(failed.output).toContain('2 invariants, step | ERROR');
  expect(failed.output).toContain('w_never | UNREACHED');
  expect(failed.output).toContain('w_missing | ERROR');
  expect(failed.output.match(/^MISSING .*: inv_missing$/gm)).toHaveLength(2);
  expect(failed.output).toMatch(/^MISSING .*: w_missing$/m);

  put(manifest, JSON.stringify({ ...gate, runs: [{ ...profile, invariants: ['inv_known', 'inv_holds'] }] }));
  const violated = models([]);
  expect(violated.status, violated.output).toBe(1);
  expect(violated.output).toContain('2 invariants, step | VIOLATED');
  expect(violated.output).toContain('5/5 required checks completed');
  expect(violated.output).not.toMatch(/^MISSING /m);
}, 120_000);

it('PIP-036/S4 reports a Quint timeout separately from a violation', () => {
  const { models } = fixture();
  const timed = models([], { QUINT_TIMEOUT_MS: '1' });
  expect(timed.status, timed.output).toBe(1);
  expect(timed.output).toContain('w_once | TIMEOUT');
  expect(timed.output).toContain('0/4 required checks completed');
  expect(timed.output.match(/^MISSING /gm)).toHaveLength(4);
  expect(timed.output).not.toContain(' | VIOLATED | ');
}, 120_000);

it.each(['reached', 'stderr verdict', 'stderr property', 'late tool error'] as const)(
  'PIP-036/S4 accounts for a witness after a large Quint trace (%s)',
  (outcome) => {
    const { put, models } = fixture(`
const outcome = ${JSON.stringify(outcome)};
const trace = ('  state: ' + '.'.repeat(160) + '\\n').repeat(8000);
process.stdout.write(trace);
process.stderr.write(trace);
const verdict = outcome === 'stderr verdict' ? process.stderr : process.stdout;
verdict.write('  [violation] Found ');
verdict.write('an issue\\r\\n');
const property = outcome === 'stderr property' ? process.stderr : process.stdout;
const name = Buffer.from('  ❌ w_once\\n');
property.write(name.subarray(0, 3));
property.write(name.subarray(3));
console.error(outcome === 'late tool error' ? 'error: fixture error after the trace' : 'error: Invariant violated');
process.exit(1);
`);
    put(manifest, JSON.stringify({ main: 'demo', runs: [], known: {}, witnesses: gate.witnesses }));
    const result = models([]);
    const reached = outcome === 'reached';
    expect(result.status, result.output).toBe(reached ? 0 : 1);
    expect(result.output).toContain(`w_once | ${reached ? 'REACHED' : 'ERROR'}`);
    expect(result.output).toContain(`${reached ? 1 : 0}/1 required checks completed`);
    if (outcome === 'late tool error') expect(result.output).toContain('error: fixture error after the trace');
  },
  120_000,
);

import { spawnSync } from 'node:child_process';
import { existsSync, globSync, readFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { matchesAny } from '../../src/core/glob';
import { testGitEnv } from '../git-environment';
import { gitFixture, REPO, tempDir } from '../helpers';
import { evidence, failures, invariantId, protocol, protocolStage, witnessId } from '../cli/protocol-check-fixture';
import { config, gitOk, put, quote, TIMEOUT } from '../cli/stage-selection-fixture';

const protocols = ['concurrency', 'merge-order', 'turns'];
const turns = 'models/workspace/turns.qnt';
const gate = (name: string) => `models/workspace/${name}.gate.json`;
const model = (name: string) => `models/workspace/${name}.qnt`;
const prefix = 'SPEC_MODEL_FAILURES ';
const profile = { step: 'step', samples: 1, steps: 3 };
const invariant = 'val inv_held = n < 2 // CNV-001/S1';
const names = { concurrency: 'locks', 'merge-order': 'order', turns: 'turns', scenarios: 'scenarios' };
type Failure = { id: string; kind: string; added: boolean; cites: string[] };
const tsx = join(REPO, 'node_modules/tsx/dist/cli.mjs');
const runner = join(REPO, 'models/run.ts');
const protocolCommand = [process.execPath, tsx, runner].map(quote).join(' ') + ' --guard "$SPEC_CHECK_BASE" --protocols';
const diagnosticLines = (stream: string) => stream.split(/[\r\n\u2028\u2029\v\f]/);

function quint(main: string, added = '') {
  return `// CNV-001/S1 and CNV-001/S2
module ${main} {
  var n: int
  action init = n' = 0
  action step = n' = n + 1
  val inv_ok = n >= 0
  val w_waiter = n != -1 // CNV-001/S2
  ${added}
}
`;
}

it('PIP-036/S3 Standalone diagnostics still select Quint by diff and support forcing a run', () => {
  const fx = modelProject();
  const guard = ['--guard', fx.base];
  put(fx.repo, 'spec/modules/conversation/features/CNV-999-uncited.md', 'Uncited feature edit\n');
  const skipped = fx.run(guard);
  expect(skipped.output).toContain('SKIPPED (no modelled unit touched)');
  expect(skipped.output).toContain('stage_order fixture explorer');
  expect(skipped.output).toContain('No model intent changes.');

  for (const args of [[], [...guard, '--all']]) {
    const forced = fx.run(args);
    expect(forced.output).toContain('4/4 required checks completed');
    expect(forced.output).toContain(model('scenarios'));
  }
  const feature = 'spec/modules/conversation/features/CNV-001-send-a-message.md';
  put(fx.repo, feature, readFileSync(join(fx.repo, feature), 'utf8') + '\nChanged modelled feature.\n');
  expect(fx.run(guard).output).toContain('4/4 required checks completed');
  gitOk(fx, 'restore', '--', feature);
  put(fx.repo, 'models/workspace/profiles.md', 'Untracked model input\n');
  expect(fx.run(guard).output).toContain('4/4 required checks completed');
}, TIMEOUT);

it('PIP-036/R2 Intent-only mode compares the working tree without starting the explorer or Quint', () => {
  const intentPath = 'models/pipeline/stage_order.invariants.ts';
  const fx = modelProject((dir) => {
    put(dir, intentPath, "export const invariants = [check('order', 'CNV-001/S1', () => true)];\n");
    put(dir, 'models/pipeline/stage_order.explore.ts', `
import { appendFileSync } from 'node:fs';
appendFileSync('.git/diagnostics-ran', 'explorer\\n');
throw new Error('explorer must not run in intent-only mode');
`);
    rmSync(join(dir, 'node_modules'));
    put(dir, 'node_modules/@informalsystems/quint/dist/src/cli.js', `
require('node:fs').appendFileSync('.git/diagnostics-ran', 'Quint\\n');
process.exitCode = 1;
`);
  });
  const args = ['--guard', fx.base, '--intent-only'];
  // A changed model input would normally select Quint, even if it leaves intent intact.
  put(fx.repo, 'models/workspace/profiles.md', 'Working-tree model input.\n');
  const passed = fx.run(args);
  expect.soft(passed.status, passed.output).toBe(0);

  put(fx.repo, intentPath, 'export const invariants = [];\n');
  const weakened = fx.run(args);
  expect.soft(weakened.status, weakened.output).toBe(1);
  expect.soft(weakened.output).toMatch(/approval required|unapproved weaken\w*|weaken\w*[^\n]*need[^\n]*approval/i);

  const unavailable = fx.run(['--guard', 'refs/heads/no-intent-base', '--intent-only']);
  expect.soft(unavailable.status, unavailable.output).toBe(3);
  expect(existsSync(join(fx.repo, '.git/diagnostics-ran'))).toBe(false);
}, TIMEOUT);

function manifest(main: string, props: { runs?: object[]; witnesses?: object[]; known?: Record<string, string> } = {}) {
  return JSON.stringify({
    main,
    runs: props.runs ?? [{ ...profile, invariants: ['inv_ok'] }],
    known: props.known ?? {},
    witnesses: props.witnesses ?? [],
  }, null, 2) + '\n';
}

function installQuintModels(dir: string) {
  for (const [file, main] of Object.entries(names)) {
    put(dir, model(file), quint(main, file === 'scenarios' ? 'val inv_never = false' : ''));
    put(dir, gate(file), file === 'scenarios'
      ? manifest(main, { runs: [{ ...profile, invariants: ['inv_never'] }] })
      : manifest(main));
  }
}

function runModels(repo: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  const child = spawnSync(process.execPath, [tsx, runner, ...args], {
    cwd: repo, encoding: 'utf8', env: testGitEnv({ ...process.env, ...env }), timeout: 60_000,
  });
  expect(child.error, child.error?.message).toBeUndefined();
  return {
    status: child.status, stdout: child.stdout, stderr: child.stderr, output: child.stdout + child.stderr,
    evidence: diagnosticLines(child.stdout).filter((line) => line.startsWith(prefix)),
  };
}

function modelProject(setup?: (dir: string) => void) {
  const fx = gitFixture('protocol-models', {
    setup(dir) {
      installQuintModels(dir);
      put(dir, 'models/MUTATION.md', '');
      put(dir, 'models/known-gaps.json', '[]\n');
      put(dir, 'models/completeness/known-unspecified.json', '[]\n');
      put(dir, 'models/pipeline/stage_order.explore.ts', `export default {
        name: 'stage_order fixture explorer', outside: [],
        run: () => ({ states: 1, transitions: 0, maxDepth: 0, elapsedMs: 0, properties: [], interruptedProbes: [] }),
      };\n`);
      setup?.(dir);
    },
  });
  const base = gitOk(fx, 'rev-parse', 'main');
  const mode = ['--guard', base, '--protocols'];
  return {
    ...fx,
    base,
    run: (args = mode, env?: NodeJS.ProcessEnv) => runModels(fx.repo, args, env),
  };
}

it('PIP-036/S6 The automatic model command checks three protocol manifests', () => {
  const fx = modelProject();
  // The excluded manifest has a failing invariant. Dropping it from the report alone would still fail.
  put(fx.repo, turns, quint('turns', 'val inv_added_to_turns = true'));
  put(fx.repo, model('scenarios'), quint('scenarios', 'val inv_never = false\n  val inv_added_to_scenarios = true'));
  const out = fx.run();
  expect(out.status, out.output).toBe(0);
  for (const name of protocols) expect.soft(out.output).toContain(model(name));
  expect.soft(out.output).toContain('3/3 required checks completed');
  expect.soft(out.output).toContain(`Model intent · ${fx.base.slice(0, 8)} → working tree`);
  expect.soft(out.output).toContain('inv_added_to_turns');
  expect.soft(out.output).not.toContain('inv_added_to_scenarios');
  expect.soft(out.output).not.toContain(model('scenarios'));
  expect.soft(out.output).not.toMatch(/stage_order fixture explorer|Contract → code map|Exports of src|CLI surface/i);
  expect(out.evidence).toEqual([]);
}, TIMEOUT);

it('PIP-036/S6 The automatic model command checks three protocol manifests (option constraints)', () => {
  const fx = modelProject();
  for (const argv of [['--protocols'], ['--protocols', '--guard'], ['--guard', fx.base, '--protocols', '--all']]) {
    const out = fx.run(argv);
    expect.soft(out.status, out.output).toBe(1);
    expect.soft(out.output).not.toContain('required checks completed');
  }
}, TIMEOUT);

it('PIP-036/S7 Emits one ID per new property even if more than one profile fails it', () => {
  const fx = modelProject();
  put(fx.repo, turns, quint('turns', invariant));
  put(fx.repo, gate('turns'), manifest('turns', {
    runs: [{ ...profile, invariants: ['inv_ok'] },
      { ...profile, invariants: ['inv_held'] }, { ...profile, samples: 2, invariants: ['inv_held'] }],
    witnesses: [{ ...profile, name: 'w_waiter' }],
  }));
  const out = fx.run();
  expect.soft(out.status, out.output).toBe(1);
  expect(out.evidence, out.output).toHaveLength(1);
  const payload = JSON.parse(out.evidence[0]?.slice(prefix.length) ?? '') as Failure[];
  expect(payload).toHaveLength(2);
  const inv = payload.find(({ id }) => id === `${turns}#invariant/inv_held`);
  const witness = payload.find(({ id }) => id === `${turns}#witness/w_waiter`);
  expect(inv).toMatchObject({ kind: 'invariant', added: true });
  expect(witness).toMatchObject({ kind: 'witness', added: true });
  expect(inv?.cites).toContain('CNV-001/S1');
  expect(witness?.cites).toContain('CNV-001/S2');
  for (const item of payload) expect(Object.keys(item).sort()).toEqual(['added', 'cites', 'id', 'kind']);
}, TIMEOUT);

it('PIP-036/S8 A longer run that exposes an existing invariant marks it added false', () => {
  const fx = modelProject((dir) => {
    put(dir, turns, quint('turns', invariant));
    put(dir, gate('turns'), manifest('turns', { runs: [{ ...profile, steps: 1, invariants: ['inv_held'] }] }));
  });
  put(fx.repo, gate('turns'), manifest('turns', { runs: [{ ...profile, invariants: ['inv_held'] }] }));
  const out = fx.run();
  expect.soft(out.status, out.output).toBe(1);
  expect(out.evidence, out.output).toHaveLength(1);
  expect(JSON.parse(out.evidence[0]?.slice(prefix.length) ?? '')).toEqual([
    expect.objectContaining({ id: `${turns}#invariant/inv_held`, added: false }),
  ]);
}, TIMEOUT);

it.each(['tool error', 'timeout', 'unapproved weakening'] as const)(
  'PIP-036/S8 Suppresses failure evidence on a %s',
  (kind) => {
    const fx = modelProject((dir) => {
      put(dir, gate('concurrency'), manifest('locks', { runs: [{ ...profile, samples: 2, invariants: ['inv_ok'] }] }));
    });
    put(fx.repo, turns, quint('turns', invariant));
    put(fx.repo, gate('turns'), manifest('turns', {
      runs: [{ ...profile, invariants: ['inv_ok'] }, { ...profile, invariants: ['inv_held'] }],
      witnesses: [{ ...profile, name: 'w_waiter' }],
    }));
    if (kind === 'tool error') {
      put(fx.repo, gate('merge-order'), manifest('order', {
        runs: [{ ...profile, invariants: ['inv_ok'] }, { ...profile, invariants: ['inv_unknown'] }],
      }));
    }
    if (kind === 'unapproved weakening') put(fx.repo, gate('concurrency'), manifest('locks'));
    const out = fx.run(undefined, kind === 'timeout' ? { QUINT_TIMEOUT_MS: '1' } : {});
    expect.soft(out.status, out.output).toBe(1);
    expect.soft(out.output).toMatch(kind === 'tool error' ? /\bERROR\b/ : kind === 'timeout' ? /\bTIMEOUT\b/ : /approval required|Model intent FAILED/);
    expect(out.evidence).toEqual([]);
  }, TIMEOUT,
);

function protocolModelStage(setup: (dir: string) => void, command = protocolCommand) {
  const stage = protocolStage({
    checks: () => [protocol(command, ['models/workspace/*.gate.json', 'models/workspace/*.qnt'])],
    setup(dir) {
      installQuintModels(dir);
      setup(dir);
    },
  });
  return {
    ...stage, command,
    run: () => runModels(stage.fx.repo, ['--guard', stage.base, '--protocols']),
  };
}

type ModelStage = ReturnType<typeof protocolModelStage>;

async function refusesModelReport(stage: ModelStage, ids: string[]) {
  for (const operation of ['check', 'advance'] as const) {
    const out = await stage[operation](ids);
    expect.soft(out.code, out.stdout + out.stderr).toBe(1);
    const { problems } = JSON.parse(out.stdout) as { problems: string[] };
    expect.soft(problems).toContainEqual(expect.stringContaining(`${stage.command} fails (exit 1)`));
  }
  expect(stage.fx.ticket(stage.ticket)?.history).not.toContainEqual(
    expect.objectContaining({ role: 'tester', result: 'done' }),
  );
}

async function acceptsModelReport(stage: ModelStage, ids: string[]) {
  const checked = await stage.check(ids);
  expect.soft(checked.code, checked.stdout + checked.stderr).toBe(0);
  expect.soft(JSON.parse(checked.stdout)).toMatchObject({ ok: true, report: { expectedModelFailures: ids } });
  const advanced = await stage.advance(ids);
  expect.soft(advanced.code, advanced.stdout + advanced.stderr).toBe(0);
  expect.soft(stage.fx.ticket(stage.ticket)?.history.at(-1)).toMatchObject({
    role: 'tester', result: 'done', expectedModelFailures: ids,
  });
}

function installQuintDouble(dir: string, stream: 'stdout' | 'stderr' = 'stderr') {
  // The fixture initially links the shared dependencies. Replace the link before creating the double.
  rmSync(join(dir, 'node_modules'));
  put(dir, 'node_modules/@informalsystems/quint/dist/src/cli.js', `
const step = process.argv.find(arg => arg.startsWith('--step='));
const name = process.argv[process.argv.indexOf('--invariants') + 1];
if (name === 'inv_tool_error') {
  process.${stream}.write(['error: Quint fixture tool error', ...step.split('\\n').slice(1)].join('\\n') + '\\n');
  process.exitCode = 1;
} else if (name.startsWith('inv_known_')) {
  console.log('[violation] Found an issue');
  console.log('❌ ' + name);
  process.exitCode = 1;
} else {
  console.log('[ok] No violation found');
  console.log('Checked invariants: ' + name);
}
`);
}

function assertNoProtocolEvidence(out: ReturnType<typeof runModels>) {
  const count = (stream: string) => diagnosticLines(stream).filter((line) => line.startsWith(prefix)).length;
  expect({ stdout: count(out.stdout), stderr: count(out.stderr) }).toEqual({ stdout: 0, stderr: 0 });
}

const evidenceInDiagnostic = evidence([failures[0]]);
const displaysEvidenceText = (line: string) => [evidenceInDiagnostic, JSON.stringify(evidenceInDiagnostic).slice(1, -1)]
  .some((text) => line.indexOf(text) > 0);
const lineBreaks = ['\n', '\r', '\r\n', '\u2028', '\u2029', '\v', '\f'];

it('PIP-036/S16 Manifest explanations stay within diagnostics', async () => {
  const explanations = ['', ...lineBreaks.flatMap((lineBreak) => [lineBreak, `known issue${lineBreak}`])];
  const known = Object.fromEntries(explanations.map((start, index) => [`inv_known_${index}`, start + evidenceInDiagnostic]));
  const stage = protocolModelStage((dir) => {
    installQuintDouble(dir);
    put(dir, model('concurrency'), quint('locks', Object.keys(known).map((name) => `val ${name} = false`).join('\n  ')));
    put(dir, gate('concurrency'), manifest('locks', { known }));
  });
  put(stage.fx.repo, turns, quint('turns', invariant));
  put(stage.fx.repo, gate('turns'), manifest('turns', { runs: [
    { ...profile, invariants: ['inv_ok'] }, { ...profile, invariants: ['inv_tool_error'] },
  ] }));
  const out = stage.run();
  expect.soft(out.status).toBe(1);
  expect.soft(out.output).toContain('Quint fixture tool error');
  const lines = diagnosticLines(out.output);
  const missing = explanations.filter((start, index) => {
    const property = new RegExp(`\\binv_known_${index}\\b`);
    return !lines.some((line) => property.test(line) && displaysEvidenceText(line)
      && (!start.startsWith('known issue') || /known issue.*SPEC_MODEL_FAILURES /.test(line)));
  });
  expect.soft(missing.map((value) => JSON.stringify(value)), 'explanations missing from their diagnostic line').toEqual([]);
  assertNoProtocolEvidence(out);
  await refusesModelReport(stage, [invariantId]);
}, TIMEOUT);

it.each([false, true])('PIP-036/S17 A new invariant can fail in an existing run (existing invariant fails: %s)', async (existingFails) => {
  const modelText = (added = '') => quint('turns', added)
    .replace('n >= 0', existingFails ? 'n < 2' : 'n >= 0');
  const stage = protocolModelStage((dir) => {
    put(dir, turns, modelText());
    const path = 'spec/modules/conversation/features/CNV-001-send-a-message.md';
    const feature = readFileSync(join(dir, path), 'utf8');
    put(dir, path, feature.replace('## Rules\nNone', '## Rules\n- R1: Sending a message keeps its draft until the provider accepts it.'));
  });
  put(stage.fx.repo, turns, modelText('val inv_held = n < 1 // CNV-001/R1'));
  put(stage.fx.repo, gate('turns'), manifest('turns', { runs: [{ ...profile, invariants: ['inv_held', 'inv_ok'] }] }));

  const out = stage.run();
  expect.soft(out.status, out.output).toBe(1);
  expect.soft(out.output).toContain('4/4 required checks completed');
  expect(out.evidence, out.output).toHaveLength(1);
  const payload = JSON.parse(out.evidence[0]?.slice(prefix.length) ?? '') as Failure[];
  const existingId = `${turns}#invariant/inv_ok`;
  const newFailure = { id: invariantId, kind: 'invariant', added: true, cites: ['CNV-001/R1'] };
  if (existingFails) {
    expect.soft(payload).toHaveLength(2);
    expect.soft(payload).toEqual(expect.arrayContaining([
      newFailure, expect.objectContaining({ id: existingId, kind: 'invariant', added: false }),
    ]));
    await refusesModelReport(stage, [invariantId, existingId]);
  } else {
    expect.soft(payload).toEqual([newFailure]);
    await acceptsModelReport(stage, [invariantId]);
  }
}, TIMEOUT);

it.each(['stdout', 'stderr'] as const)('PIP-036/S18 Tool errors cannot produce evidence (Quint %s)', async (stream) => {
  const stage = protocolModelStage((dir) => { installQuintDouble(dir, stream); });
  put(stage.fx.repo, turns, quint('turns', invariant));
  put(stage.fx.repo, gate('turns'), manifest('turns', { runs: [
    { ...profile, invariants: ['inv_ok'] },
    { ...profile, step: `invalid step\n${evidenceInDiagnostic}`, invariants: ['inv_tool_error'] },
  ] }));

  const out = stage.run();
  expect.soft(out.status).toBe(1);
  expect.soft(out.output).toContain('Quint fixture tool error');
  expect.soft(diagnosticLines(out.output)
    .some((line) => /invalid step.*SPEC_MODEL_FAILURES /.test(line) && displaysEvidenceText(line))).toBe(true);
  assertNoProtocolEvidence(out);
  await refusesModelReport(stage, [invariantId]);
}, TIMEOUT);

it('PIP-036/S19 Known explanations leave genuine evidence intact', async () => {
  const known = { inv_known: `known issue\n${evidenceInDiagnostic}` };
  const command = protocolCommand + '; status=$?; '
    + 'if test -f .git/after-evidence; then printf "diagnostic after the model check\\n"; fi; exit "$status"';
  const stage = protocolModelStage((dir) => {
    put(dir, model('concurrency'), quint('locks', 'val inv_known = false'));
    put(dir, gate('concurrency'), manifest('locks', { known }));
  }, command);
  put(stage.fx.repo, gate('turns'), manifest('turns', { witnesses: [{ ...profile, name: 'w_waiter' }] }));

  const out = stage.run();
  expect.soft(out.status, out.output).toBe(1);
  expect.soft(diagnosticLines(out.output)
    .some((line) => /known issue.*SPEC_MODEL_FAILURES /.test(line) && displaysEvidenceText(line))).toBe(true);
  expect.soft(diagnosticLines(out.stderr).filter((line) => line.startsWith(prefix))).toEqual([]);
  expect(out.evidence, out.output).toHaveLength(1);
  expect(JSON.parse(out.evidence[0]?.slice(prefix.length) ?? '')).toEqual([failures[1]]);

  put(stage.fx.repo, '.git/after-evidence', '');
  const trailing = await stage.check([witnessId]);
  expect.soft(trailing.code, trailing.stdout + trailing.stderr).toBe(0);
  expect.soft(JSON.parse(trailing.stdout)).toMatchObject({ ok: true, report: { expectedModelFailures: [witnessId] } });
  rmSync(join(stage.fx.repo, '.git/after-evidence'));
  await acceptsModelReport(stage, [witnessId]);
}, TIMEOUT);

it('PIP-036/S12 This project\'s stage globs cover all five protocols', () => {
  const command = 'npm run --silent models -- --guard "$SPEC_CHECK_BASE" --protocols';
  const control = [
    'spec/config.json', 'package.json', 'package-lock.json', 'tsconfig.json', 'models/run.ts', 'models/guard.ts',
    'models/quint.ts', 'models/approvals.json', 'models/workspace/check.sh', 'models/workspace/check.ts', 'models/workspace/run.sh',
    'models/completeness/**',
  ];
  const importedControls = [
    'src/core/citations.ts', 'src/core/derive.ts', 'src/core/findings.ts', 'src/core/frontmatter.ts', 'src/core/glob.ts',
    'src/core/ids.ts', 'src/core/markdown.ts', 'src/core/model.ts', 'src/core/parse/common.ts', 'src/core/parse/contracts.ts',
    'src/core/parse/core-files.ts', 'src/core/parse/feature.ts', 'src/core/parse/spec.ts', 'src/core/parse/units.ts',
    'src/core/schemas.ts', 'src/core/scope.ts', 'src/core/source.ts',
    'src/core/stage-command.ts', 'src/core/stubs.ts', 'src/core/test-report.ts', 'src/core/transcript.ts', 'src/core/types.ts',
    'src/io/fs.ts', 'src/io/model-impact.ts', 'src/io/stage-command.ts', 'src/io/test-gate.ts', 'src/io/test-run-store.ts',
    'src/io/test-turn-request.ts',
  ];
  const inputs = [
    'models/workspace/concurrency.*', 'models/workspace/merge-order.*', 'models/workspace/turns.*',
    'src/io/lock.ts', 'src/io/test-run-turn.ts', 'src/io/test-load.ts', 'src/io/test-command.ts', 'src/io/test-process-tree.ts',
    'src/core/merge-order.ts', 'src/cli/merge*.ts', 'src/cli/worktree.ts', 'src/io/ticket-state.ts',
    'src/cli/tickets.ts', 'src/cli/sync-renumber.ts', 'src/cli/generated.ts', 'src/io/stash.ts', 'src/io/git*.ts',
  ];
  const features = [
    ...['002', '009'].map((id) => `spec/modules/pipeline/features/PIP-${id}-*.md`),
    ...['001', '002', '006', '007', '008', '009', '010', '011'].map((id) => `spec/modules/workspace/features/WSP-${id}-*.md`),
  ];
  const projectConfig = JSON.parse(readFileSync(join(REPO, 'spec/config.json'), 'utf8')) as {
    checkCommands: (string | { command: string; stages: string; protocolGlobs?: string[] })[];
  };
  const entries = projectConfig.checkCommands.filter((entry) => typeof entry === 'object').filter((entry) => entry.command === command);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ command, stages: 'protocol' });
  const globs = entries[0]?.protocolGlobs ?? [];
  expect.soft(globs.toSorted()).toEqual([...inputs, ...features, ...control, ...importedControls].sort());
  const fixture = (protocolGlobs: string[]) => modelProject((dir) => {
    config(dir, (cfg) => { cfg.checkCommands = [protocol(command, protocolGlobs)]; });
  });

  // Observe imports of the actual command, including dynamic imports made in this mode.
  const scratch = tempDir('protocol-imports-');
  const log = join(scratch, 'imports.jsonl');
  put(scratch, 'register.mjs', `
import { register } from 'node:module';
register('./resolve.mjs', import.meta.url, { data: ${JSON.stringify(log)} });
`);
  put(scratch, 'resolve.mjs', `
import { appendFileSync } from 'node:fs';
let log;
export function initialize(file) { log = file; }
export async function resolve(specifier, context, nextResolve) {
  const result = await nextResolve(specifier, context);
  if (result.url.startsWith('file:')) appendFileSync(log, JSON.stringify(result.url) + '\\n');
  return result;
}
`);
  const nodeOptions = [process.env.NODE_OPTIONS, `--import=${pathToFileURL(join(scratch, 'register.mjs')).href}`].filter(Boolean).join(' ');
  const covered = fixture(globs);
  const out = covered.run(undefined, { NODE_OPTIONS: nodeOptions });
  expect.soft(out.status, out.output).toBe(0);
  const imports = new Set(readFileSync(log, 'utf8').trimEnd().split('\n')
    .map((line) => relative(REPO, fileURLToPath(JSON.parse(line) as string)))
    .filter((path) => !path.startsWith('../') && !path.startsWith('node_modules/')));
  const transitive = 'src/io/model-impact.ts';
  expect.soft(imports).toContain(transitive);
  const tracked = gitOk(covered, '-C', REPO, 'ls-files').trimEnd().split('\n');
  const required = new Set(tracked.filter((path) => imports.has(path) || matchesAny(path, [...inputs, ...features, ...control])));
  expect.soft([...required].filter((path) => !matchesAny(path, globs)), 'uncovered paths').toEqual([]);
  expect.soft(tracked.filter((path) => matchesAny(path, globs) && !required.has(path)), 'extra paths').toEqual([]);

  for (const path of ['src/io/lock.ts', 'src/io/test-run-turn.ts', 'src/core/merge-order.ts', 'src/cli/worktree.ts',
    'src/cli/sync-renumber.ts', ...protocols.flatMap((name) => [model(name), gate(name)]),
    ...features.flatMap((pattern) => globSync(pattern, { cwd: REPO })), 'models/completeness/nested/new.ts']) {
    expect.soft(matchesAny(path, globs), path).toBe(true);
  }
  const uncovered = fixture(globs.filter((glob) => !matchesAny(transitive, [glob]))).run();
  expect.soft(uncovered.status, uncovered.output).toBe(1);
  expect(uncovered.output).toContain(transitive);
}, TIMEOUT);

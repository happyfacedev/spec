import { existsSync, readFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { compareIntent } from '../../models/guard';
import { loadReport, loadReportRefusals } from '../../src/io/report-store';
import { REPO, report } from '../helpers';
import { safeJson } from './build-lane-fixture';
import { protocol, protocolStage } from './protocol-check-fixture';
import { TIMEOUT, commit, config, gitOk, put, quote, setTicket } from './stage-selection-fixture';

const invariant = 'models/pipeline/stage_order.invariants.ts';
const approvals = 'models/approvals.json';
const manifest = 'models/workspace/scenarios.gate.json';
const turns = 'models/workspace/turns.gate.json';
const faults = 'models/pipeline/stage_order.faults.ts';
const guard = 'sh check-intent.sh';
const failure = 'model intent weakened without approval';
const unavailable = guard + ' cannot compare model intent: no usable base or diff';
const original = "export const invariants = [check('order', 'CNV-001/S1', (n: number) => n < 2)];\n";
const weakened = original.replace('n < 2', 'n < 3');
const modelsCommand = 'npm run --silent models -- --guard "$SPEC_CHECK_BASE"';
const intentCommand = modelsCommand + ' --intent-only';
const protocolCommand = modelsCommand + ' --protocols';
const intentGlobs = ['models/**/*.invariants.ts', approvals, 'models/**/*.gate.json'];
const intent = (command: string) => ({ command, stages: 'intent', protocolGlobs: intentGlobs });
const output = (out: { stdout: string; stderr: string }) => out.stdout + out.stderr;

function intentStage(options: Parameters<typeof protocolStage>[0]) {
  return protocolStage({
    ...options,
    setup(dir) {
      if (options.role === 'spec-writer') {
        // This is the first writer stage, before the fixture's usual protocol review.
        setTicket(dir, 'PROP-205', (text) => text.replace(/^history:.*$/m, 'history: []'));
      }
      options.setup?.(dir);
    },
  });
}

function loggingStage(role: 'spec-writer' | 'tester', baseIntent = true, setup?: (dir: string) => void) {
  const stage = intentStage({
    role,
    checks: () => [...(baseIntent ? [intent(intentCommand)] : []), protocol(protocolCommand)],
    setup(dir) {
      config(dir, (cfg) => {
        if (role === 'spec-writer') cfg.specGlobs = ['models/**/*.invariants.ts', approvals];
      });
      put(dir, 'package.json', JSON.stringify({ scripts: { models: 'node model-args.cjs' } }));
      put(dir, 'model-args.cjs', `
const { appendFileSync } = require('node:fs');
appendFileSync('.git/model-args', JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }) + '\\n');
`);
      setup?.(dir);
    },
  });
  return {
    ...stage,
    calls() {
      const log = join(stage.fx.repo, '.git/model-args');
      return existsSync(log) ? readFileSync(log, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line) as {
        cwd: string; args: string[];
      }) : [];
    },
    invocation(mode: '--intent-only' | '--protocols') {
      return { cwd: gitOk(stage.fx, 'rev-parse', '--show-toplevel'), args: ['--guard', stage.base, mode] };
    },
  };
}

it('PIP-036/S22 Changed model intent paths select an intent-only stage check (spec-writer, models/pipeline/stage_order.invariants.ts, unchanged)',
  () => checkIntentSelection('spec-writer', invariant, 'unchanged'), TIMEOUT);
it('PIP-036/S22 Changed model intent paths select an intent-only stage check (spec-writer, models/approvals.json, unchanged)',
  () => checkIntentSelection('spec-writer', approvals, 'unchanged'), TIMEOUT);
it('PIP-036/S22 Changed model intent paths select an intent-only stage check (tester, models/workspace/scenarios.gate.json, unchanged)',
  () => checkIntentSelection('tester', manifest, 'unchanged'), TIMEOUT);
it('PIP-036/S22 Changed model intent paths select an intent-only stage check (tester, models/workspace/turns.gate.json, unchanged)',
  () => checkIntentSelection('tester', turns, 'unchanged'), TIMEOUT);
it('PIP-036/S22 Changed model intent paths select an intent-only stage check (spec-writer, models/pipeline/stage_order.invariants.ts, remove)',
  () => checkIntentSelection('spec-writer', invariant, 'remove'), TIMEOUT);
it('PIP-036/S22 Changed model intent paths select an intent-only stage check (spec-writer, models/pipeline/stage_order.invariants.ts, replace)',
  () => checkIntentSelection('spec-writer', invariant, 'replace'), TIMEOUT);
it('PIP-036/S22 Changed model intent paths select an intent-only stage check (spec-writer, models/pipeline/stage_order.invariants.ts, ticket only)',
  () => checkIntentSelection('spec-writer', invariant, 'ticket only'), TIMEOUT);

async function checkIntentSelection(role: 'spec-writer' | 'tester', path: string, configEdit: 'unchanged' | 'remove' | 'replace' | 'ticket only') {
  const f = loggingStage(role, configEdit !== 'ticket only');
  put(f.fx.repo, path, path.endsWith('.ts') ? 'export const invariants = [];\n' : '[]\n');
  commit(f.fx, 'Record the model input change on the ticket');
  if (configEdit !== 'unchanged') {
    config(f.fx.repo, (cfg) => {
      const replacement = intent(modelsCommand + ' --ticket-only');
      cfg.checkCommands = [
        ...(configEdit === 'remove' ? [] : [replacement]),
        protocol(protocolCommand),
      ];
    });
    commit(f.fx, 'Change the ticket configuration independently');
  }

  const checked = await f.check();
  expect.soft(checked.code, output(checked)).toBe(0);
  expect.soft(safeJson(checked.stdout), output(checked)).toMatchObject({ ok: true });
  expect(f.calls()).toEqual([
    ...(configEdit === 'ticket only' ? [] : [f.invocation('--intent-only')]),
    ...(path === turns ? [f.invocation('--protocols')] : []),
  ]);
}

it('PIP-022/S4 A run that gave results, or a report with another problem, is still refused (intent exit 3)',
  () => checkIntentExit('intent'), TIMEOUT);
it('PIP-022/S4 A run that gave results, or a report with another problem, is still refused (legacy exit 3)',
  () => checkIntentExit('legacy'), TIMEOUT);
it('PIP-022/S4 A run that gave results, or a report with another problem, is still refused (all exit 3)',
  () => checkIntentExit('all'), TIMEOUT);
it('PIP-022/S4 A run that gave results, or a report with another problem, is still refused (protocol exit 3)',
  () => checkIntentExit('protocol'), TIMEOUT);
it('PIP-022/S4 A run that gave results, or a report with another problem, is still refused (intent and all exit 3)',
  () => checkIntentExit('intent and all'), TIMEOUT);

async function checkIntentExit(kind: 'intent' | 'legacy' | 'all' | 'protocol' | 'intent and all') {
  const role = kind === 'intent' || kind === 'intent and all' ? 'spec-writer' : 'implementer';
  const allCommand = 'sh check-all.sh';
  const line = 'fixture check failed';
  const f = intentStage({
    role,
    checks: () => {
      if (kind === 'intent') return [intent(guard)];
      if (kind === 'intent and all') return [intent(guard), { stages: 'all', command: allCommand }];
      if (kind === 'protocol') return [protocol(guard, [invariant])];
      if (kind === 'all') return [{ stages: 'all', command: guard }];
      return [guard];
    },
    setup(dir) {
      config(dir, (cfg) => { cfg.specGlobs = ['models/**/*.invariants.ts']; });
      const script = `printf '%s\\n' '${line}'\nexit 3\n`;
      put(dir, 'check-intent.sh', script);
      put(dir, 'check-all.sh', script);
    },
  });
  put(f.fx.repo, invariant, original);
  commit(f.fx, 'Select the changed model input');
  const out = await f.fx.spec(f.message(), 'ticket', 'advance', f.ticket, '--report', '-');
  const couldNotRun = kind === 'intent';
  expect.soft(out.code, output(out)).toBe(couldNotRun ? 3 : 1);
  expect.soft(loadReportRefusals(f.fx.repo, f.ticket, role)).toBe(couldNotRun ? 0 : 1);
  if (couldNotRun) {
    expect.soft(out.stderr.split('\n')).toContain('the check could not run: ' + unavailable);
    expect.soft(out.stderr).not.toContain('report refused');
    expect(f.fx.ticket(f.ticket)).toMatchObject({ status: 'in_progress', stage: role, history: [] });
  } else {
    const command = kind === 'intent and all' ? allCommand : guard;
    expect.soft(out.stderr).toContain('report refused (attempt 1 of 3):');
    expect(out.stderr).toContain(`${command} fails (exit 3): ${line}`);
  }
}

it('PIP-036/R9 The project configures intent selection before the Quint protocol gate', () => {
  const cfg = JSON.parse(readFileSync(new URL('../../spec/config.json', import.meta.url), 'utf8')) as {
    checkCommands: (string | { command: string; stages: string; protocolGlobs?: string[] })[];
  };
  const modelChecks = cfg.checkCommands.filter((entry) => typeof entry === 'object')
    .filter(({ command }) => command === intentCommand || command === protocolCommand);
  expect(modelChecks).toMatchObject([
    { command: intentCommand, stages: 'intent' },
    { command: protocolCommand, stages: 'protocol' },
  ]);
  for (const glob of [...intentGlobs, 'models/**/*.qnt']) expect(modelChecks[0]?.protocolGlobs).toContain(glob);
});

it('PIP-036/R9 A matching intent check is eligible for spec-review', () => checkIntentEligibility('spec-review'), TIMEOUT);
it('PIP-036/R9 A matching intent check is eligible for reviewer', () => checkIntentEligibility('reviewer'), TIMEOUT);
it('PIP-036/R9 A matching intent check is eligible for implementer hand-off',
  () => checkIntentEligibility('implementer hand-off'), TIMEOUT);

async function checkIntentEligibility(stage: 'spec-review' | 'reviewer' | 'implementer hand-off') {
  const handoff = stage === 'implementer hand-off';
  const role = handoff ? 'implementer' : stage;
  const f = protocolStage({ role, ...(handoff ? { lane: 'full' } : {}), checks: (marker) => [intent(marker('intent'))] });
  put(f.fx.repo, manifest, '{}\n');
  commit(f.fx, 'Record the manifest change before the stage');
  const out = handoff
    ? await f.fx.spec(report([
      `role: implementer\nticket: ${f.ticket}\nresult: blocked\nsummary: Hand off a test fix`,
      'blockers: [{ text: Correct the assertion, cites: [CNV-001/S1], tests: true }]',
    ].join('\n')), 'ticket', 'advance', f.ticket, '--report', '-', '--format', 'json')
    : await f.check();
  expect.soft(out.code, output(out)).toBe(0);
  if (handoff) expect.soft(safeJson(out.stdout), output(out)).toMatchObject({ status: 'open', next: 'tester' });
  else expect.soft(safeJson(out.stdout), output(out)).toMatchObject({ ok: true });
  expect(f.events()).toEqual([`intent:${f.base}`]);
}

it('PIP-036/S25 Intent selection covers working-tree path forms (untracked, models/order.invariants.ts)',
  () => checkWorkingTreePath('untracked', 'models/order.invariants.ts', true), TIMEOUT);
it('PIP-036/S25 Intent selection covers working-tree path forms (unstaged, models/order.invariants.ts)',
  () => checkWorkingTreePath('unstaged', 'models/order.invariants.ts', true), TIMEOUT);
it('PIP-036/S25 Intent selection covers working-tree path forms (deleted, models/order.invariants.ts)',
  () => checkWorkingTreePath('deleted', 'models/order.invariants.ts', true), TIMEOUT);
it('PIP-036/S25 Intent selection covers working-tree path forms (renamed in, models/order.invariants.ts)',
  () => checkWorkingTreePath('renamed in', 'models/order.invariants.ts', true), TIMEOUT);
it('PIP-036/S25 Intent selection covers working-tree path forms (renamed out, models/order.invariants.ts)',
  () => checkWorkingTreePath('renamed out', 'models/order.invariants.ts', true), TIMEOUT);
it('PIP-036/S25 Intent selection covers working-tree path forms (untracked, models/order.gate.json)',
  () => checkWorkingTreePath('untracked', 'models/order.gate.json', true), TIMEOUT);
it('PIP-036/S25 Intent selection covers working-tree path forms (unstaged, models/order.gate.json)',
  () => checkWorkingTreePath('unstaged', 'models/order.gate.json', true), TIMEOUT);
it('PIP-036/S25 Intent selection covers working-tree path forms (deleted, models/order.gate.json)',
  () => checkWorkingTreePath('deleted', 'models/order.gate.json', true), TIMEOUT);
it('PIP-036/S25 Intent selection covers working-tree path forms (renamed in, models/order.gate.json)',
  () => checkWorkingTreePath('renamed in', 'models/order.gate.json', true), TIMEOUT);
it('PIP-036/S25 Intent selection covers working-tree path forms (renamed out, models/order.gate.json)',
  () => checkWorkingTreePath('renamed out', 'models/order.gate.json', true), TIMEOUT);
it('PIP-036/S25 Intent selection covers working-tree path forms (untracked, models/pipeline/stage_order.faults.ts)',
  () => checkWorkingTreePath('untracked', faults, false), TIMEOUT);
it('PIP-036/S25 Intent selection covers working-tree path forms (untracked, models/order.GATE.json)',
  () => checkWorkingTreePath('untracked', 'models/order.GATE.json', false), TIMEOUT);
it('PIP-036/S25 Intent selection covers working-tree path forms (ignored, models/order.gate.json)',
  () => checkWorkingTreePath('ignored', 'models/order.gate.json', false), TIMEOUT);

async function checkWorkingTreePath(change: 'untracked' | 'unstaged' | 'deleted' | 'renamed in' | 'renamed out' | 'ignored', path: string, selected: boolean) {
  const outside = 'models/order.notes';
  const original = 'Original content kept unchanged when renamed.\n';
  const f = loggingStage('tester', true, (dir) => {
    if (change === 'ignored') put(dir, 'models/.gitignore', '/order.gate.json\n');
    if (change === 'renamed in') put(dir, outside, original);
    if (change === 'renamed out' || change === 'deleted' || change === 'unstaged') put(dir, path, original);
  });
  if (change === 'deleted') gitOk(f.fx, 'rm', '--', path);
  else if (change === 'renamed in') gitOk(f.fx, 'mv', '--', outside, path);
  else if (change === 'renamed out') gitOk(f.fx, 'mv', '--', path, outside);
  else put(f.fx.repo, path, 'Changed content.\n');

  const out = await f.check();
  expect.soft(out.code, output(out)).toBe(0);
  expect.soft(safeJson(out.stdout), output(out)).toMatchObject({ ok: true });
  expect(f.calls()).toEqual(selected ? [f.invocation('--intent-only')] : []);
}

it('PIP-036/S23 An unapproved weakening refuses the stage against its comparison base (committed)',
  () => checkWeakening('committed'), TIMEOUT);
it('PIP-036/S23 An unapproved weakening refuses the stage against its comparison base (unstaged)',
  () => checkWeakening('unstaged'), TIMEOUT);
it('PIP-036/S23 An unapproved weakening refuses the stage against its comparison base (approved)',
  () => checkWeakening('approved'), TIMEOUT);
it('PIP-036/S23 An unapproved weakening refuses the stage against its comparison base (unrelated histories)',
  () => checkWeakening('unrelated histories'), TIMEOUT);
it('PIP-036/S23 An unapproved weakening refuses the stage against its comparison base (command exit 3)',
  () => checkWeakening('command exit 3'), TIMEOUT);
it('PIP-036/S23 An unapproved weakening refuses the stage against its comparison base (same-second unstaged edit)',
  async () => {
    const f = intentStage({
      role: 'spec-writer',
      checks: () => [intent(guard)],
      setup(dir) {
        config(dir, (cfg) => { cfg.specGlobs = ['models/**/*.invariants.ts', approvals]; });
        put(dir, invariant, original);
        put(dir, approvals, '[]\n');
        put(dir, 'check-intent.sh', `
base=$(git show "$SPEC_CHECK_BASE:${invariant}") || exit 3
current=$(cat ${quote(invariant)}) || exit 3
if [ "$base" = ${quote(original.trimEnd())} ] && [ "$current" = ${quote(weakened.trimEnd())} ]; then
  printf '%s\\n' ${quote(failure)}
  exit 1
fi
`);
      },
    });
    gitOk(f.fx, 'switch', '-q', 'main');
    put(f.fx.repo, invariant, weakened);
    commit(f.fx, 'Advance main independently with the same predicate');
    gitOk(f.fx, 'switch', '-q', 'ticket/' + f.ticket);
    expect(gitOk(f.fx, 'merge-base', 'main', 'HEAD')).toBe(f.base);

    const tracked = join(f.fx.repo, invariant);
    const index = join(f.fx.repo, '.git/index');
    const sameSecond = new Date('2020-01-01T00:00:00Z');
    // ctime changes on rewrite even when we restore mtime. Cache the original file's
    // stat data, then make both mtimes old enough that a fresh index copy breaks the tie.
    gitOk(f.fx, 'config', 'core.trustctime', 'false');
    utimesSync(tracked, sameSecond, sameSecond);
    gitOk(f.fx, 'update-index', '--', invariant);
    expect(Buffer.byteLength(weakened)).toBe(Buffer.byteLength(original));
    put(f.fx.repo, invariant, weakened);
    utimesSync(tracked, sameSecond, sameSecond);
    utimesSync(index, sameSecond, sameSecond);
    // Verify that the live index detects the unstaged edit without letting status refresh it.
    expect(gitOk(f.fx, '--no-optional-locks', 'status', '--porcelain=v1', '--', invariant)).toBe(` M ${invariant}`);

    const checked = await f.check();
    expect.soft(checked.code, output(checked)).toBe(1);
    const check = safeJson<{ problems: string[] }>(checked.stdout);
    expect.soft(check, output(checked)).toMatchObject({ ok: false });
    expect(check?.problems).toContain(`${guard} fails (exit 1): ${failure}`);
  }, TIMEOUT);

async function checkWeakening(variant: 'committed' | 'unstaged' | 'approved' | 'unrelated histories' | 'command exit 3') {
  const decision = 'ADR-001';
  const approvalFile = 'spec/decisions/ADR-001-one-message-format.md';
  const comparison = compareIntent(new Map([[invariant, original]]), new Map([[invariant, weakened]]));
  const digest = /; ([0-9a-f]{64})\]$/.exec(comparison.lines[0] ?? '')?.[1];
  if (!digest) throw new Error('The fixture change must weaken the invariant');
  const tsx = join(REPO, 'node_modules/tsx/dist/cli.mjs');
  const guardModule = fileURLToPath(new URL('../../models/guard.ts', import.meta.url));
  const f = intentStage({
    role: 'spec-writer',
    checks: () => [intent(guard)],
    setup(dir) {
      config(dir, (cfg) => { cfg.specGlobs = ['models/**/*.invariants.ts', approvals]; });
      put(dir, invariant, original);
      put(dir, approvals, '[]\n');
      if (variant === 'approved') {
        const adr = readFileSync(join(dir, approvalFile), 'utf8');
        put(dir, approvalFile, adr + `\napproves: ${digest}\n`);
      }
      // Use the existing intent comparison and control only the command's output and unavailable case.
      put(dir, 'check-intent-fixture.ts', `
import { compareIntent, readIntent } from ${JSON.stringify(guardModule)};
const root = process.cwd();
const base = process.argv[2];
const files = [${JSON.stringify(invariant)}];
if (compareIntent(readIntent(root, base, false, files), readIntent(root, undefined, true, files)).failed) {
console.log(${JSON.stringify(failure)});
process.exitCode = 1;
}
`);
        const command = variant === 'command exit 3' ? 'exit 3' :
          `exec ${quote(process.execPath)} ${quote(tsx)} check-intent-fixture.ts "$SPEC_CHECK_BASE"`;
        put(dir, 'check-intent.sh', `
printf '%s\\n' "$SPEC_CHECK_BASE" >> .git/intent-runs
${command}
`);
      },
    });
    if (variant === 'unrelated histories') {
      const tree = gitOk(f.fx, 'rev-parse', 'main^{tree}');
      const unrelated = gitOk(f.fx, 'commit-tree', tree, '-m', 'Independent base history');
      gitOk(f.fx, 'update-ref', 'refs/heads/main', unrelated);
      expect(f.fx.git('merge-base', 'main', 'HEAD').code).toBe(1);
    } else {
      if (variant === 'committed' || variant === 'approved') {
        put(f.fx.repo, invariant, weakened);
        if (variant === 'approved') put(f.fx.repo, approvals, JSON.stringify([{ change: digest, decision }]) + '\n');
        commit(f.fx, 'Weaken the invariant on the ticket');
        gitOk(f.fx, 'commit', '--allow-empty', '-qm', 'Keep the weakening in the first parent');
        expect(gitOk(f.fx, 'show', 'HEAD^:' + invariant)).toBe(weakened.trimEnd());
      }
      gitOk(f.fx, 'switch', '-q', 'main');
      put(f.fx.repo, invariant, weakened);
      commit(f.fx, 'Advance main independently with the same predicate');
      gitOk(f.fx, 'switch', '-q', 'ticket/' + f.ticket);
      if (variant === 'unstaged' || variant === 'command exit 3') put(f.fx.repo, invariant, weakened);
      expect(gitOk(f.fx, 'merge-base', 'main', 'HEAD')).toBe(f.base);
    }

    const accepted = variant === 'approved';
    const couldNotRun = variant === 'unrelated histories' || variant === 'command exit 3';
    const problem = couldNotRun ? unavailable : `${guard} fails (exit 1): ${failure}`;
    const log = join(f.fx.repo, '.git/intent-runs');
    const calls = () => existsSync(log) ? readFileSync(log, 'utf8').trimEnd().split('\n') : [];
    const checked = await f.check();
    expect.soft(checked.code, output(checked)).toBe(accepted ? 0 : 1);
    const check = safeJson<{ problems: string[] }>(checked.stdout);
    expect.soft(check, output(checked)).toMatchObject({ ok: accepted });
    if (!accepted) expect.soft(check?.problems).toContain(problem);
    expect.soft(calls()).toEqual(variant === 'unrelated histories' ? [] : [f.base]);

    const state = () => ({
      head: gitOk(f.fx, 'rev-parse', 'HEAD'),
      changes: gitOk(f.fx, 'status', '--porcelain=v1'),
      stashes: gitOk(f.fx, 'stash', 'list', '--format=%H'),
      ticket: readFileSync(join(f.fx.repo, 'tickets', f.ticket + '.md'), 'utf8'),
      report: loadReport(f.fx.repo, f.ticket),
    });
    const before = state();
    const history = f.fx.ticket(f.ticket)?.history;
    expect(loadReportRefusals(f.fx.repo, f.ticket, 'spec-writer')).toBe(0);
    const advanced = await f.advance();
    expect.soft(advanced.code, output(advanced)).toBe(accepted ? 0 : couldNotRun ? 3 : 1);
    const advance = safeJson<{ problems: string[] }>(advanced.stdout);
    if (!accepted) {
      expect.soft(advance?.problems, output(advanced)).toContain(problem);
      expect.soft(f.fx.ticket(f.ticket)?.history).toEqual(history);
      expect.soft(loadReportRefusals(f.fx.repo, f.ticket, 'spec-writer')).toBe(couldNotRun ? 0 : 1);
    }
    if (accepted) expect(f.fx.ticket(f.ticket)?.history.at(-1)).toMatchObject({ role: 'spec-writer', result: 'done' });
    if (couldNotRun) {
      expect.soft(advance, output(advanced)).toMatchObject({ ticket: f.ticket, status: 'in_progress', next: null });
      expect.soft(f.fx.ticket(f.ticket)).toMatchObject({ status: 'in_progress', stage: 'spec-writer' });
      expect.soft(state()).toEqual(before);
      expect(calls()).toEqual(variant === 'unrelated histories' ? [] : [f.base, f.base]);
    }
}

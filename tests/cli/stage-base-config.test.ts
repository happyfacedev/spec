import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { report } from '../helpers';
import { safeJson } from './build-lane-fixture';
import { protocolStage } from './protocol-check-fixture';
import { TIMEOUT, commit, config, gitOk, put } from './stage-selection-fixture';

const unreadable = [
  'cannot read stage policy from committed config spec/config.json on main',
  'cannot read stage check commands from the committed config on main',
];
const output = (out: { stdout: string; stderr: string }) => out.stdout + out.stderr;

async function expectUnavailableBase(
  f: ReturnType<typeof protocolStage>, role: 'tester' | 'implementer' | 'reviewer', problems: readonly string[],
  advanceReport = f.message(),
) {
  const state = () => {
    const ticket = f.fx.ticket(f.ticket);
    return {
      status: ticket?.status, stage: ticket?.stage, history: ticket?.history,
      head: gitOk(f.fx, 'rev-parse', 'HEAD'), stashes: gitOk(f.fx, 'stash', 'list', '--format=%H'),
      attempts: loadReportRefusals(f.fx.repo, f.ticket, role),
    };
  };
  const before = state();
  expect(before).toMatchObject({ status: 'in_progress', stage: role, attempts: 0 });

  const checked = await f.check();
  const checkResult = safeJson<{ problems: string[] }>(checked.stdout);
  expect.soft(checked.code, output(checked)).toBe(1);
  expect.soft(checkResult, output(checked)).toMatchObject({ ok: false });
  expect.soft(checkResult?.problems.slice(0, problems.length), output(checked)).toEqual(problems);
  expect.soft(f.events()).toEqual([]);

  const advanced = await f.fx.spec(advanceReport, 'ticket', 'advance', f.ticket, '--report', '-', '--format', 'json');
  const advanceResult = safeJson<{ problems: string[] }>(advanced.stdout);
  expect.soft(advanced.code, output(advanced)).toBe(3);
  expect.soft(advanceResult, output(advanced)).toMatchObject({ ticket: f.ticket, status: 'in_progress', next: null });
  expect.soft(advanceResult?.problems.slice(0, problems.length), output(advanced)).toEqual(problems);
  expect.soft(f.events()).toEqual([]);
  expect(state()).toEqual(before);
}

it.each([
  ['missing from the base tip', 'reviewer'],
  ['invalid at the base tip', 'tester'],
] as const)('PIP-036/S21 A stage check cannot run without readable base config (%s)', async (variant, role) => {
  const f = protocolStage({ role, recordedBase: 'main', checks: (marker) => role === 'reviewer'
    ? [marker('string'), { command: marker('all'), stages: 'all' }]
    : [marker('string')] });
  gitOk(f.fx, 'switch', 'main');
  if (variant === 'missing from the base tip') rmSync(join(f.fx.repo, 'spec/config.json'));
  else config(f.fx.repo, (cfg) => { cfg.checkCommands = 'invalid list'; });
  commit(f.fx, 'Make the committed base config unavailable');
  gitOk(f.fx, 'switch', 'ticket/' + f.ticket);
  if (role === 'tester') put(f.fx.repo, 'tests/CNV-001.test.ts', '// Test-stage change to classify\n');

  await expectUnavailableBase(f, role, unreadable);
}, TIMEOUT);

it('PIP-036/S21 A stage check cannot run without readable base config (unresolved base ref)', async () => {
  const f = protocolStage({
    role: 'reviewer', recordedBase: 'main', checks: (marker) => [marker('string'), { command: marker('all'), stages: 'all' }],
  });
  gitOk(f.fx, 'branch', '-D', 'main');

  await expectUnavailableBase(f, 'reviewer', ['base ref main does not exist', 'could not resolve main']);
}, TIMEOUT);

it('PIP-036/S21 A stage check cannot run without readable base config (implementer hand-off)', async () => {
  const f = protocolStage({ role: 'implementer', lane: 'full', recordedBase: 'main', checks: (marker) => [marker('string')] });
  gitOk(f.fx, 'switch', 'main');
  rmSync(join(f.fx.repo, 'spec/config.json'));
  commit(f.fx, 'Remove the config from the base tip');
  gitOk(f.fx, 'switch', 'ticket/' + f.ticket);
  put(f.fx.repo, 'src/ready.ts', 'export const ready = true;\n');

  // CheckReport takes the done report. AdvanceTicket takes the blocked report that requests the hand-off.
  const handoff = report([
    'role: implementer', `ticket: ${f.ticket}`, 'result: blocked', 'summary: Ready for the test fix',
    'blockers: [{ text: Correct the assertion, cites: [CNV-001/S1], tests: true }]',
  ].join('\n'));
  await expectUnavailableBase(f, 'implementer', unreadable, handoff);
}, TIMEOUT);

it('PIP-036/S21 A stage check cannot run without readable base config (outside Git)', async () => {
  const f = protocolStage({ role: 'reviewer', checks: (marker) => [{ command: marker('all'), stages: 'all' }] });
  rmSync(join(f.fx.repo, '.git'), { recursive: true });

  const checked = await f.check();
  expect.soft(checked.code, output(checked)).toBe(0);
  expect.soft(safeJson(checked.stdout), output(checked)).toMatchObject({ ok: true });
  expect(f.events()).toHaveLength(1);
}, TIMEOUT);

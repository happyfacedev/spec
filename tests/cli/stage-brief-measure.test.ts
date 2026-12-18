import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { parseTicket } from '../../src/core/parse/tickets';
import { gitFixture, report, tempDir } from '../helpers';
import { stageRecord, stageRecordPath } from './model-lists-helpers';
import { GENERATED, diffGroup, patches, reviewerBudgets, tokens } from './reviewer-diff-helpers';
import { NOW, TASK, TIMEOUT, cli, commit, config, entry, gitOk, put, setTicket, withHistory } from './stage-selection-fixture';

type Fx = ReturnType<typeof gitFixture>;
type Delegate = { action: string; ticket: string; role: string; model: string | null; task: string; worktree: string };
const BUG = 'BUG-301';
const SMALL = 20;
const DONE = report(`role: implementer\nticket: ${TASK}\nresult: done\nsummary: Implementation finished`);

function project(prefix: string, id = TASK, setup?: (dir: string) => void): Fx {
  return gitFixture(prefix, {
    setup: (dir) => {
      for (const name of readdirSync(join(dir, 'tickets'))) {
        const other = name.replace(/\.md$/, '');
        if (other !== id) setTicket(dir, other, (text) => text.replace(/^status: .*$/m, 'status: done'));
      }
      config(dir, (cfg) => {
        cfg.budgets = { 'brief.implementer': SMALL };
        cfg.testCommand = `printf '%s\\n' '{"testResults":[{"assertionResults":[{"title":"PRV-001/S1 Streams tokens","status":"passed"}]}]}' > "{report}"`;
      });
      setup?.(dir);
    },
  });
}

function removeWorktreeAfterTest(fx: Fx, dir: string) {
  onTestFinished(() => { fx.git('worktree', 'remove', '--force', dir); });
}

function from(dir: string, stdin: string, ...args: string[]) {
  return cli(dir, join(dir, 'spec'), stdin, args);
}

function liveTicket(dir: string, id: string) {
  const file = `tickets/${id}.md`;
  return parseTicket(file, readFileSync(join(dir, file), 'utf8')).ticket?.data;
}

async function advance(dir: string, id: string, message: string) {
  const result = await from(dir, message, 'ticket', 'advance', id);
  expect(result.code, result.stderr).toBe(0);
  return liveTicket(dir, id)?.history;
}

async function start(fx: Fx, id = TASK, ...options: string[]): Promise<Delegate> {
  const out = await fx.spec('', 'next', id, ...options, '--format', 'json');
  expect(out.code, out.stderr).toBe(0);
  const delegate = JSON.parse(out.stdout) as Delegate;
  expect(delegate).toMatchObject({ action: 'delegate', ticket: id, role: 'implementer' });
  return delegate;
}

function taskBrief(task: string): string {
  const brief = /\n## Brief\n([\s\S]+?)\n\n## Report block\n/.exec(task)?.[1];
  expect(brief, 'the delegated task contains its brief').toBeDefined();
  return brief ?? '';
}

function warningMeasure(task: string, budget: number) {
  const brief = taskBrief(task);
  const warning = /\n> Warning: this brief is about (\d+) tokens, over the implementer budget of (\d+)\. Nothing required was dropped\./;
  const match = warning.exec(brief);
  expect(match, 'the delivered brief exceeds its budget').not.toBeNull();
  const measured = { tokens: Number(match?.[1]), budget: Number(match?.[2]) };
  expect(measured).toEqual({ tokens: tokens(brief.replace(warning, '')), budget });
  expect(measured.tokens).toBeGreaterThan(budget);
  return measured;
}

function blocked(id: string, tests = false): string {
  return report(`role: implementer\nticket: ${id}\nresult: blocked\nsummary: Waiting for an answer\nblockers: [{ text: What should the implementation do?, cites: [${id}]${tests ? ', tests: true' : ''} }]`);
}

it('PIP-047/S1 Record the size and budget of the task that started the stage', async () => {
  const fx = project('brief-measure-start');
  const started = await start(fx);
  removeWorktreeAfterTest(fx, started.worktree);
  expect(taskBrief(started.task)).toMatch(/cut to fit|not listed to fit/i);
  const brief = warningMeasure(started.task, SMALL);

  const missing = await from(started.worktree, '', 'ticket', 'advance', TASK);
  expect(missing.code, missing.stderr).toBe(2);
  expect.soft(stageRecord(fx, TASK).brief).toEqual(brief);
  const wait = await fx.spec('', 'next', TASK, '--format', 'json');
  expect(wait.code, wait.stderr).toBe(1);
  const waiting = JSON.parse(wait.stdout) as Pick<Delegate, 'action' | 'role' | 'task'>;
  expect(waiting).toMatchObject({ action: 'waiting', role: 'implementer' });
  expect(waiting.task).toBeTypeOf('string');
  expect(liveTicket(started.worktree, TASK)).toMatchObject({ history: [], status: 'in_progress' });
  const remembered = stageRecord(fx, TASK);
  expect.soft(remembered).toMatchObject({ started: NOW, entries: 0, brief });

  const history = await advance(started.worktree, TASK, DONE);
  expect(history).toHaveLength(1);
  expect.soft(history?.[0]).toMatchObject({ role: 'implementer', result: 'done', brief });
  expect(stageRecord(fx, TASK)).toMatchObject({ started: remembered.started });
  expect(stageRecord(fx, TASK)).not.toHaveProperty('brief');
}, TIMEOUT);

it('PIP-047/S2 Measure the reviewer brief with the warning\'s counting rules', async () => {
  const baseBudget = 8_000;
  const diffBudget = 18_000;
  const omittedPath = 'src/generated.ts';
  const patchLine = 'ordinary patch content';
  const fx = project('brief-measure-reviewer', TASK, (dir) => {
    config(dir, (cfg) => {
      Object.assign(cfg, reviewerBudgets(diffBudget, baseBudget));
      cfg.generated = { globs: [omittedPath], command: 'true' };
    });
    setTicket(dir, TASK, (text) => withHistory(text, [entry('implementer', { reviewRequired: true })]));
  });
  const dir = tempDir('brief-measure-reviewer-ticket-');
  gitOk(fx, 'worktree', 'add', '-b', `ticket/${TASK}`, dir);
  removeWorktreeAfterTest(fx, dir);
  config(dir, (cfg) => { Object.assign(cfg, reviewerBudgets(diffBudget, 1)); });
  put(dir, 'src/long.ts', `${patchLine}\n`.repeat(2_000));
  put(dir, omittedPath, 'export const generated = true;\n');
  commit(fx, 'Add a large inline patch and a generated file', dir);

  const wave = await fx.spec('', 'next', '--start', '--format', 'json');
  expect(wave.code, wave.stderr).toBe(0);
  const reviewer = (JSON.parse(wave.stdout) as Delegate[]).find((candidate) => candidate.ticket === TASK);
  expect(reviewer).toMatchObject({ action: 'delegate', role: 'reviewer', model: null });
  const brief = taskBrief(reviewer?.task ?? '');
  const renderedDiff = diffGroup(brief);
  const omitted = renderedDiff.slice(renderedDiff.indexOf(`### ${GENERATED}`));
  expect(omitted).toContain(`### ${GENERATED}\n- \`${omittedPath}\`: +1 / -0`);
  expect(patches(renderedDiff)).toContain(patchLine);
  expect(brief).not.toContain('> Warning:');
  const withoutDiff = brief.replace(/\n\n## Diff\n[\s\S]*?(?=\n\n## |$)/, '');
  const expectedTokens = tokens(withoutDiff + omitted);
  expect(expectedTokens).toBeGreaterThan(tokens(withoutDiff));
  expect(expectedTokens).toBeLessThanOrEqual(baseBudget);
  expect(tokens(brief)).toBeGreaterThan(baseBudget);

  config(fx.repo, (cfg) => { Object.assign(cfg, reviewerBudgets(diffBudget, 9_000)); });
  commit(fx, 'Change the base role budget while review runs');
  const history = await advance(dir, TASK, report(`role: reviewer\nticket: ${TASK}\nresult: done\nsummary: Review finished\nverdict: approve`));
  expect(history?.at(-1)).toMatchObject({ role: 'reviewer', brief: { budget: baseBudget, tokens: expectedTokens } });
}, TIMEOUT);

it('PIP-047/S3 A replacement run gets its own measurement', async () => {
  const fx = project('brief-measure-restart');
  const started = await start(fx);
  const dir = started.worktree;
  removeWorktreeAfterTest(fx, dir);
  const original = warningMeasure(started.task, SMALL);
  const replacementBudget = 40;
  config(fx.repo, (cfg) => { cfg.budgets = { 'brief.implementer': replacementBudget }; });
  commit(fx, 'Change the implementer budget');

  gitOk(fx, '-C', dir, 'merge', '--no-ff', '--no-commit', 'main');
  try {
    const wait = await fx.spec('', 'next', TASK, '--restart', '--format', 'json');
    expect(wait.code, wait.stderr).toBe(1);
    expect(JSON.parse(wait.stdout)).toMatchObject({ action: 'waiting', reason: { kind: 'sync-conflict' } });
    expect.soft(stageRecord(fx, TASK)).toMatchObject({ brief: original });
  } finally {
    gitOk(fx, '-C', dir, 'merge', '--abort');
  }
  const replacement = await start(fx, TASK, '--restart');
  const measured = warningMeasure(replacement.task, replacementBudget);
  const history = await advance(dir, TASK, DONE);
  expect(history).toHaveLength(1);
  expect.soft(history?.[0]).toMatchObject({ role: 'implementer', brief: measured });

  const usable = { tokens: 100, budget: 50 };
  const noMeasurement: [string, Record<string, unknown> | undefined][] = [
    ['direct', undefined],
    ['old pin', { stage: 'implementer', started: NOW, model: 'sonnet', entries: 0 }],
    ['other role', { stage: 'tester', started: NOW, entries: 0, brief: usable }],
    ['other history length', { stage: 'implementer', started: NOW, entries: 1, brief: usable }],
    ['missing history length', { stage: 'implementer', started: NOW, brief: usable }],
  ];
  for (const field of ['tokens', 'budget'] as const) {
    for (const value of [undefined, 1.5, 0, -1, '100']) {
      noMeasurement.push([`${field}: ${String(value)}`, { stage: 'implementer', started: NOW, entries: 0, brief: { ...usable, [field]: value } }]);
    }
  }
  for (const [label, startRecord] of noMeasurement) {
    const other = project('brief-measure-unavailable');
    if (startRecord === undefined || label === 'old pin') {
      const preview = await other.spec('', 'next', '--format', 'json');
      expect(preview.code, preview.stderr).toBe(0);
      expect((JSON.parse(preview.stdout) as Delegate[]).map((candidate) => candidate.ticket)).toContain(TASK);
    }
    const direct = await other.spec('', 'ticket', 'start', TASK, 'implementer');
    expect(direct.code, direct.stderr).toBe(0);
    if (startRecord !== undefined) writeFileSync(stageRecordPath(other, TASK), JSON.stringify(startRecord));
    if (startRecord === undefined || label === 'old pin') {
      const standalone = await other.spec('', 'brief', 'implementer', TASK);
      expect(standalone.code, standalone.stderr).toBe(0);
      expect(standalone.stdout).toContain('# Brief · implementer');
    }
    const recorded = await advance(other.repo, TASK, blocked(TASK));
    expect(recorded, label).toHaveLength(1);
    expect(recorded?.[0], label).not.toHaveProperty('brief');
    other.cleanup();
  }
}, TIMEOUT);

async function hookStart(fx: Fx, id: string) {
  const out = await fx.spec(JSON.stringify({
    session_id: 'brief-measure-session', permission_mode: 'acceptEdits',
    transcript_path: join(fx.repo, '.git/session.jsonl'), cwd: fx.repo, hook_event_name: 'PreToolUse',
    tool_name: 'Agent', tool_use_id: 'toolu_agent',
    tool_input: { prompt: `  spec:${id}\n`, subagent_type: 'general-purpose', run_in_background: true, description: 'drive' },
  }), 'hook', 'claude-code', 'before-agent');
  expect(out.code, out.stderr).toBe(0);
  const decision = (JSON.parse(out.stdout) as { hookSpecificOutput: { permissionDecision: string; updatedInput: { prompt: string } } }).hookSpecificOutput;
  expect(decision).toMatchObject({ permissionDecision: 'allow', updatedInput: { model: 'sonnet' } });
  const worktrees = gitOk(fx, 'worktree', 'list', '--porcelain').split('\n');
  const dir = worktrees.find((line) => line.startsWith('worktree ') && line.endsWith(`/${id}`))?.slice('worktree '.length) ?? '';
  expect(dir).not.toBe('');
  removeWorktreeAfterTest(fx, dir);
  expect(liveTicket(dir, id)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  return { dir, brief: warningMeasure(decision.updatedInput.prompt, SMALL) };
}

it('PIP-047/S6 A task delivered through a stage request is measured when it blocks', async () => {
  function projectForHook(id = TASK) {
    return project('brief-measure-hook', id, (dir) => {
      config(dir, (cfg) => { cfg.delegation = { 'claude-code': { implementer: 'sonnet' } }; });
      if (id === BUG) setTicket(dir, BUG, (text) => withHistory(text, [entry('tester')]));
    });
  }
  const ordinary = await hookStart(projectForHook(), TASK);
  const history = await advance(ordinary.dir, TASK, blocked(TASK));
  expect.soft(history?.at(-1)).toMatchObject({ role: 'implementer', result: 'blocked', brief: ordinary.brief });

  const refused = await hookStart(projectForHook(), TASK);
  const wrongRole = report(`role: tester\nticket: ${TASK}\nresult: done\nsummary: Wrong role`);
  for (const attempt of [1, 2, 3]) {
    const out = await from(refused.dir, wrongRole, 'ticket', 'advance', TASK, '--report', '-', '--format', 'json');
    expect(out.code, out.stderr).toBe(1);
    if (attempt < 3) {
      expect(JSON.parse(out.stdout)).toMatchObject({ attempt, status: 'in_progress' });
      expect(liveTicket(refused.dir, TASK)?.history).toHaveLength(0);
    }
  }
  expect.soft(liveTicket(refused.dir, TASK)?.history.at(-1)).toMatchObject({
    role: 'implementer', result: 'blocked', summary: 'invalid report', refusals: 3, brief: refused.brief,
  });

  const handed = await hookStart(projectForHook(BUG), BUG);
  const handoff = await advance(handed.dir, BUG, blocked(BUG, true));
  expect(liveTicket(handed.dir, BUG)).toMatchObject({ status: 'open', questions: [] });
  expect.soft(handoff?.at(-1)).toMatchObject({
    role: 'implementer', result: 'blocked', blockers: [{ tests: true }], brief: handed.brief,
  });
}, TIMEOUT);

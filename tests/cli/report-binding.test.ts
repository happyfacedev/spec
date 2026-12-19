import fs from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { loadReport, loadReportRefusals, saveReport } from '../../src/io/report-store';
import { gitFixture, report, tempDir } from '../helpers';
import { proposal, stageRecord, stageRecordPath } from './model-lists-helpers';
import { commit, delegate, g, invoke, models, ticket, tree } from './next-waits-fixture';
import { passed, turnFixture, waiting } from './ordered-turn-fixture';
import { config, entry, message, quote, selectionFixture, setTicket, withHistory } from './stage-selection-fixture';
import { subject } from './sync-renumber-fixture';

const START = '2026-10-27T12:00:00.000Z';
const NOW = '2026-10-27T12:00:10.000Z';
const FRESH = '2026-10-27T12:00:05.000Z';
const REWRITE = 'Write the report again for the current stage.';
const PREFIX = 'the check could not run: ';
const UNAVAILABLE = /unavailable|unknown|cannot|could not|missing|not (?:found|available)/i;
const TASK = 'TASK-101';
const REPORT = message('implementer', TASK);
const restartLine = (id: string) => `Run spec next ${id} --restart.`;
const timestamp = (path: string) => fs.statSync(path).mtime.toISOString();
function stamp(path: string, time: string) {
  fs.utimesSync(path, new Date(time), new Date(time));
}
const changeTime = (path: string, time: string) => {
  const seconds = Date.parse(time) / 1000;
  const script = `require('node:fs').utimesSync(${JSON.stringify(path)}, ${seconds}, ${seconds})`;
  return `node -e ${quote(script)}`;
};
const start = (cwd: string, now = START) => invoke(cwd, ['ticket', 'start', TASK, 'implementer'], { now });
const advance = (cwd: string, id: string, path: string, format = 'text') =>
  invoke(cwd, ['ticket', 'advance', id, '--report-file', path, '--format', format], { now: NOW });

function file(path: string, text = REPORT, time = FRESH) {
  fs.writeFileSync(path, text);
  stamp(path, time);
  return path;
}

function refusal(out: Awaited<ReturnType<typeof advance>>, remedy: string, label: string) {
  expect.soft(out.code, `${label}\n${out.stdout}${out.stderr}`).toBe(3);
  const lines = out.stderr.trimEnd().split('\n');
  expect.soft(lines.at(-1), label).toBe(remedy);
  const first = lines.findIndex((line) => line.startsWith(PREFIX));
  if (first >= 0) {
    const before = lines.slice(0, first);
    expect.soft(before.every((line) => /^(?:tests: |spec ticket advance: |ran |$)/.test(line)), label).toBe(true);
  }
  const problems = lines.filter((line) => line.startsWith(PREFIX)).map((line) => line.slice(PREFIX.length));
  return problems;
}

function timeProblem(problem: string | undefined, path: string, modified: string | null, started: string, label: string) {
  if (problem === undefined) {
    expect.soft(problem, `${label}: file-time problem`).toBeDefined();
    return;
  }
  expect.soft(problem, label).toContain(path);
  expect.soft(problem, `${label}: stage start time`).toContain(started);
  if (modified === null) expect.soft(problem, label).toMatch(UNAVAILABLE);
  else expect.soft(problem, `${label}: file modification time`).toContain(modified);
}

function state(cwd: string, id: string) {
  const data = ticket(cwd, id);
  return { status: data?.status, stage: data?.stage, history: data?.history, questions: data?.questions,
    tip: g(cwd, 'rev-parse', 'HEAD'), stashes: g(cwd, 'stash', 'list') };
}

it('PIP-053/S1 A report file must be newer than the running stage', async () => {
  const cases = [
    { name: 'relative at the clock', time: NOW, path: 'relative', accepts: true },
    { name: 'absolute before the clock', time: FRESH, path: 'absolute', accepts: true },
    { name: 'symlink at the tolerance boundary', time: '2026-10-27T12:00:12.000Z', path: 'symlink', accepts: true },
    { name: 'before the start', time: '2026-10-27T11:59:59.000Z', path: 'relative' },
    { name: 'equal to the start', time: START, path: 'absolute' },
    { name: 'beyond the tolerance', time: '2026-10-27T12:00:12.500Z', path: 'symlink' },
    { name: 'unavailable modification time', time: FRESH, path: 'absolute', unknownTime: true },
    { name: 'missing start time', time: FRESH, path: 'relative', missingStart: true },
  ] as const;
  for (const test of cases) {
    const f = selectionFixture({ select: false });
    expect(await start(f.fx.repo)).toMatchObject({ code: 0 });
    const target = join(f.fx.repo, '.git', 'report.md');
    if (test.name === 'absolute before the clock') {
      const old = file(join(f.fx.repo, '.git', 'previous.md'), REPORT, '2026-10-27T11:59:59.000Z');
      fs.copyFileSync(old, target);
      stamp(target, test.time);
    } else file(target, REPORT, test.time);
    const link = join(f.fx.repo, '.git', 'linked-report.md');
    if (test.path === 'symlink') {
      fs.symlinkSync(target, link);
      const stale = new Date('2026-10-27T11:59:59.000Z');
      fs.lutimesSync(link, stale, stale);
    }
    const reportPath = test.path === 'relative' ? '.git/report.md' : test.path === 'symlink' ? link : target;
    if ('missingStart' in test) fs.rmSync(stageRecordPath(f.fx, TASK));

    // Let report bytes be read normally while the selected file's metadata is unavailable.
    const stat = fs.statSync;
    const probe = 'unknownTime' in test ? vi.spyOn(fs, 'statSync').mockImplementation((...args) => {
      if (args[0] === target) throw Object.assign(new Error('metadata unavailable'), { code: 'EACCES' });
      return stat(...args);
    }) : undefined;
    const out = await advance(f.fx.repo, TASK, reportPath).finally(() => probe?.mockRestore());

    if ('accepts' in test) {
      expect(out.code, `${test.name}\n${out.stdout}${out.stderr}`).toBe(0);
      expect(f.fx.ticket(TASK)?.history.at(-1)).toMatchObject({ role: 'implementer', result: 'done' });
      continue;
    }
    if ('missingStart' in test) {
      const [problem] = refusal(out, restartLine(TASK), test.name);
      expect.soft(problem ?? '', test.name).toMatch(/start/i);
      expect.soft(problem ?? '', test.name).toMatch(UNAVAILABLE);
    } else {
      const [problem] = refusal(out, REWRITE, test.name);
      // Either the caller's spelling or a resolved pathname identifies a relative path or symlink.
      const path = problem?.includes(reportPath) ? reportPath : target;
      timeProblem(problem, path, 'unknownTime' in test ? null : test.time, START, test.name);
    }
    expect.soft(f.calls(), test.name).toEqual([]);
    expect.soft(f.checkCount(), test.name).toBe(0);
  }
}, 120_000);

type ReviewRole = 'reviewer' | 'spec-review';

async function reviewStage(role: ReviewRole, check?: string) {
  const id = role === 'reviewer' ? TASK : 'PROP-201';
  const checks = join(tempDir('spec-review-binding-'), 'checks');
  const fx = gitFixture('spec-review-binding', {
    setup(dir) {
      config(dir, (cfg) => {
        cfg.delegation = models;
        cfg.reviewRiskGlobs = ['src/app.ts'];
        cfg.testCommand = `printf t >> ${quote(checks)}; exit 1`;
        const suffix = check ? ` && ${check}` : '';
        cfg.checkCommands = [{ stages: 'all', command: `printf c >> ${quote(checks)}${suffix}` }];
      });
      if (role === 'spec-review') fs.writeFileSync(join(dir, 'tickets', `${id}.md`), proposal(id, ['spec-writer']));
      else setTicket(dir, id, (text) => withHistory(text, [entry('implementer', { reviewRequired: true })]));
    },
  });
  const cwd = tree(fx, id);
  fs.appendFileSync(join(cwd, 'src/app.ts'), '\n// Work on the ticket before review.\n');
  const original = commit(cwd, 'Ticket change before review', 'src/app.ts');
  g(fx.repo, 'commit', '--allow-empty', '-qm', 'Base moves before review');
  const out = await invoke(fx.repo, ['next', id, '--format', 'json'], { now: START });
  delegate(out, id, role);
  const admitted = g(cwd, 'rev-parse', 'HEAD');
  expect(admitted).not.toBe(original);
  expect(g(cwd, 'rev-parse', 'HEAD^2')).toBe(g(fx.repo, 'rev-parse', 'main'));
  const text = report(`role: ${role}\nticket: ${id}\nresult: done\nsummary: Finished the review\nverdict: approve`);
  return { fx, cwd, admitted, id, checks, text };
}

it('PIP-053/S3 A review report records against the tip at admission', async () => {
  for (const [role, change] of [
    ['reviewer', 'none'], ['spec-review', 'none'], ['reviewer', 'commit'], ['spec-review', 'sync'],
    ['reviewer', 'renumber'], ['spec-review', 'old start record'], ['reviewer', 'missing live tip'],
    ['reviewer', 'restart'], ['spec-review', 'stale file and moved tip'],
  ] as const) {
    const f = await reviewStage(role);
    const { admitted, cwd, fx, id } = f;
    const label = `${role}, ${change}`;
    const record = stageRecord(fx, id);
    expect.soft(record.ticketTip, label).toBe(admitted);
    if (change === 'commit' || change === 'restart' || change === 'stale file and moved tip') {
      g(cwd, 'commit', '--allow-empty', '-qm', 'Move the ticket tip after review starts');
    }
    if (change === 'sync') {
      g(fx.repo, 'commit', '--allow-empty', '-qm', 'Base moves after review starts');
      g(cwd, 'merge', '--no-ff', '-m', `${id}: sync with main`, '-m', `Spec-Ticket: ${id}`, 'main');
    }
    if (change === 'renumber') {
      g(cwd, 'commit', '--allow-empty', '-qm', subject(id), '-m', `Renumbered: PRV-001/S3 -> PRV-001/S4\nSpec-Ticket: ${id}`);
    }
    if (change === 'old start record') {
      delete record.ticketTip;
      fs.writeFileSync(stageRecordPath(fx, id), JSON.stringify(record));
    }
    const live = g(cwd, 'rev-parse', 'HEAD');
    if (change === 'missing live tip') g(cwd, 'update-ref', '-d', `refs/heads/ticket/${id}`);
    if (change === 'restart') {
      const restarted = await invoke(fx.repo, ['next', id, '--restart', '--format', 'json'], { now: '2026-10-27T12:00:01.000Z' });
      delegate(restarted, id, role);
      expect.soft(stageRecord(fx, id).ticketTip, label).toBe(live);
    }
    const path = file(join(fx.repo, '.git', 'review.md'), f.text, change === 'stale file and moved tip' ? START : FRESH);
    const out = await advance(change === 'missing live tip' ? cwd : fx.repo, id, path);
    if (change === 'none' || change === 'restart') {
      expect(out.code, `${label}\n${out.stdout}${out.stderr}`).toBe(0);
      expect(ticket(cwd, id)?.history.at(-1)).toMatchObject({ role, verdict: 'approve', result: 'done' });
      expect.soft(stageRecord(fx, id).ticketTip, label).toBe(live);
      continue;
    }
    if (change === 'stale file and moved tip') {
      timeProblem(refusal(out, REWRITE, label)[0], path, START, START, label);
      expect.soft(fs.existsSync(f.checks), label).toBe(false);
      continue;
    }
    const [problem] = refusal(out, restartLine(id), label);
    if (change === 'missing live tip') {
      expect.soft(problem ?? '', label).toMatch(/(?:live|current).*(?:tip|revision)|(?:tip|revision).*(?:live|current)/i);
      expect.soft(problem ?? '', label).toMatch(UNAVAILABLE);
    } else if (change === 'old start record') {
      expect.soft(problem ?? '', label).toMatch(/start.*(?:tip|revision)|(?:tip|revision).*start/i);
      expect.soft(problem ?? '', label).toMatch(UNAVAILABLE);
    } else {
      expect(live).not.toBe(admitted);
      expect(g(cwd, 'rev-parse', `${live}^{tree}`)).toBe(g(cwd, 'rev-parse', `${admitted}^{tree}`));
      expect.soft(problem ?? '', label).toContain(admitted.slice(0, 7));
      expect.soft(problem ?? '', label).toContain(live.slice(0, 7));
    }
    expect.soft(fs.existsSync(f.checks), label).toBe(false);
  }
}, 120_000);

it('PIP-053/S4 The file and the review tip are checked again before publication', async () => {
  const reportPath = join(tempDir('spec-publication-time-'), 'report.md');
  const f = selectionFixture({ select: false, configure(cfg) { cfg.checkCommands = [changeTime(reportPath, START)]; } });
  expect(await start(f.fx.repo)).toMatchObject({ code: 0 });
  file(reportPath);
  const before = state(f.fx.repo, TASK);
  const out = await advance(f.fx.repo, TASK, reportPath);
  expect(timestamp(reportPath)).toBe(START);
  timeProblem(refusal(out, REWRITE, 'mtime changed by check')[0], reportPath, START, START, 'mtime changed by check');
  expect.soft(state(f.fx.repo, TASK)).toEqual(before);

  const turn = turnFixture();
  try {
    const cwd = turn.worktree(TASK, TASK);
    // Whole seconds keep Stats.mtime and the CLI's mtimeMs conversion in agreement on Linux.
    const clock = Math.floor(Date.now() / 1_000) * 1_000;
    const restartAt = new Date(clock).toISOString();
    const startedAt = new Date(clock - 20_000).toISOString();
    const oldTime = new Date(clock - 10_000).toISOString();
    expect(await start(cwd, startedAt)).toMatchObject({ code: 0 });
    const oldFile = file(join(turn.scratch, 'report.md'), REPORT, oldTime);
    const holder = turn.start('holder', ['test']);
    await turn.started('holder', holder);
    const queued = turn.start('queued', ['ticket', 'advance', TASK, '--report-file', oldFile], { cwd });
    await waiting(turn, queued, { command: 'spec ticket advance', ticket: TASK });
    expect(queued.closed).toBe(false);

    const restarted = await invoke(turn.repo, ['next', TASK, '--restart', '--format', 'json'], { now: restartAt });
    expect.soft(restarted.code, restarted.stdout + restarted.stderr).toBe(0);
    if (restarted.code === 0) delegate(restarted, TASK, 'implementer');
    const record = JSON.parse(fs.readFileSync(join(turn.repo, '.git/spec/stages', `${TASK}.json`), 'utf8')) as { started: string };
    expect.soft(record.started).toBe(restartAt);
    expect.soft(Date.parse(record.started)).toBeGreaterThan(Date.parse(oldTime));
    const restartedState = state(cwd, TASK);
    turn.finish('holder');
    // If advance incorrectly runs the test after the restart, let it pass so publication can fail the test.
    turn.finish('queued');
    await passed(holder);
    const result = await turn.closed(queued);
    timeProblem(refusal(result, REWRITE, 'restart during turn wait')[0], oldFile, oldTime, restartAt, 'restart during turn wait');
    expect(timestamp(oldFile)).toBe(oldTime);
    expect.soft(state(cwd, TASK)).toEqual(restartedState);
  } finally {
    await turn.clean();
  }

  const r = await reviewStage('reviewer', "git commit --allow-empty -qm 'Move review tip in the check'");
  const reviewFile = file(join(r.fx.repo, '.git', 'review.md'), r.text);
  const reviewedBefore = state(r.cwd, r.id);
  const review = await advance(r.fx.repo, r.id, reviewFile);
  expect(fs.readFileSync(r.checks, 'utf8')).toBe('c');
  const moved = g(r.cwd, 'log', '--format=%H', '--grep=^Move review tip in the check$', '-1');
  expect(moved).not.toBe('');
  const [problem] = refusal(review, restartLine(r.id), 'tip moved by check');
  expect.soft(problem ?? '').toContain(r.admitted.slice(0, 7));
  expect.soft(problem ?? '').toContain(moved.slice(0, 7));
  expect(timestamp(reviewFile)).toBe(FRESH);
  expect.soft(state(r.cwd, r.id)).toEqual({ ...reviewedBefore, tip: moved });
}, 120_000);

it('PIP-053/S5 A binding refusal preserves the running stage and its stored report', async () => {
  for (const mode of ['intake', 'publication', 'base policy'] as const) {
    const path = join(tempDir('spec-binding-stored-'), 'report.md');
    const f = selectionFixture({ select: false, configure(cfg) {
      if (mode === 'publication') cfg.checkCommands = [changeTime(path, START)];
    } });
    const cwd = tree(f.fx, TASK);
    expect(await start(cwd)).toMatchObject({ code: 0 });
    fs.appendFileSync(join(cwd, 'src/app.ts'), '\n// Work to keep through the binding refusal.\n');
    const one = await invoke(cwd, ['ticket', 'advance', TASK, '--report', '-', '--format', 'json'], { stdin: message('tester', TASK), now: START });
    expect(one.code, one.stderr).toBe(1);
    expect(JSON.parse(one.stdout)).toMatchObject({ attempt: 1 });
    const stored = REPORT.replace('Finished the stage', 'Report left by the finish hook');
    saveReport(cwd, TASK, stored);
    file(path, REPORT, mode === 'publication' ? FRESH : START);
    if (mode === 'base policy') {
      fs.writeFileSync(join(f.fx.repo, 'spec/config.json'), '{ broken\n');
      commit(f.fx.repo, 'Break the base policy', 'spec/config.json');
    }
    const before = state(cwd, TASK);
    const assertPreserved = () => {
      expect.soft(state(cwd, TASK), mode).toEqual(before);
      expect.soft(loadReportRefusals(cwd, TASK, 'implementer'), mode).toBe(1);
      expect.soft(loadReport(cwd, TASK), mode).toBe(stored);
    };
    expect(before).toMatchObject({ status: 'in_progress', stage: 'implementer' });
    const out = await advance(cwd, TASK, path);
    const problems = refusal(out, REWRITE, mode);
    timeProblem(problems[0], path, START, START, mode);
    assertPreserved();
    if (mode !== 'base policy') continue;

    expect.soft(problems[1] ?? '', mode).toMatch(/committed config.*main|base.*policy/i);
    const structured = await advance(cwd, TASK, path, 'json');
    expect.soft(structured.code, mode).toBe(3);
    expect.soft(JSON.parse(structured.stdout), mode).toMatchObject({ status: 'in_progress', next: null, problems });
    assertPreserved();
  }
}, 120_000);

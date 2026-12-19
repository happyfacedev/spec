import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, symlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { REPO, tempDir } from '../helpers';
import { testGitEnv } from '../git-environment';
import { APP, LIMIT, branch, g, gitAt, interceptGit, noCandidate, publishing, read, ticketTree,
  until } from './merge-candidate-fixture';
import { appendRecord, audit, baseline, branchTip, checkClosure, checkRecord, coordinatorBranch,
  bundle, bundleBuild, bundleContents, head, historyClean, landingProject, openBypass,
  parents, passedGenerated, save, secondPath, ticketPath, trailers, withReviewedHistory } from './landing-fixture';
import { config, put, quote, setTicket } from './stage-selection-fixture';

type LandingProject = ReturnType<typeof landingProject>;
// The first ticket sorts after the second, so reordering by ID cannot pass.
const FIRST = 'TASK-102';
const SECOND = 'TASK-101';
const output = (out: { stdout: string; stderr: string }) => out.stdout + out.stderr;
const land = (f: LandingProject, ...ids: string[]) => f.spec(['land', ...ids]);
const status = (f: LandingProject) => f.spec(['bypass', '--status']);
const release = (f: LandingProject, ...events: number[]) => {
  for (const event of events) rmSync(join(f.scratch, `hold-${event}`), { force: true });
};

function snapshot(f: LandingProject) {
  return { base: head(f), tickets: [FIRST, SECOND].map((id) => read(f.repo, ticketPath(id))), log: audit(f) };
}

function activeRecord(f: LandingProject) {
  return read(f.repo, '.git/spec-bypass.json');
}

function assertRefused(out: Awaited<ReturnType<typeof land>>, reason: RegExp, label: string) {
  expect.soft(out.code, `${label}: ${output(out)}`).toBe(1);
  expect.soft(output(out), label).toMatch(reason);
}

it('WSP-012/S1 One gate and one publication for the batch', async () => {
  const dependents = ['TASK-701', 'TASK-702', 'TASK-703'];
  const f = landingProject({
    setup(root) {
      put(root, bundle, bundleContents);
      for (const [index, id] of dependents.entries()) {
        const deps = [[FIRST], [FIRST, SECOND], []][index];
        put(root, ticketPath(id), read(root, ticketPath(FIRST))
          .replace(`id: ${FIRST}`, `id: ${id}`).replace('history: []', `depends_on: ${JSON.stringify(deps)}\nhistory: []`));
      }
      setTicket(root, FIRST, withReviewedHistory);
    },
  }, 'release');
  const checks = [f.command('check-status'), f.command('check-branch-content')];
  const build = bundleBuild(f.scratch);
  config(f.repo, (cfg) => {
    cfg.generated = build.generated;
    cfg.checkCommands = [checks[0], { command: 'exit 47', stages: 'intent', protocolGlobs: ['bundle/**'] }, checks[1]];
  });
  save(f, 'Configure the gate on release');
  g(f.repo, 'tag', '-f', baseline);
  const previous = await openBypass(f.repo);
  const previousBase = head(f);
  f.write('src/previous.ts', 'an earlier bypass\n');
  appendRecord(f, previousBase, previous, ['src/previous.ts']);
  const base = save(f, `Earlier change\n\nSpec-Bypass: ${previous}`);
  const existing = audit(f);
  expect((await status(f)).stdout).toBe('no active bypass\n');

  // Create the branches in the reverse of the command's argument order.
  const second = coordinatorBranch(f, SECOND, () => {
    f.write(secondPath, 'second change\n');
    config(f.repo, (cfg) => { cfg.checkCommands = []; cfg.testCommand = 'exit 47'; });
  });
  const first = coordinatorBranch(f, FIRST, () => { f.write(APP, 'first change\n'); });
  const secondTree = ticketTree(f, SECOND);
  const dependentBefore = dependents.map((id) => read(f.repo, ticketPath(id)));
  const bypass = await openBypass(f.repo);
  const entry = ['--import', join(REPO, 'node_modules/tsx/dist/loader.mjs'), join(REPO, 'src/cli/main.ts')];
  const invoke = [process.execPath, ...entry].map(quote).join(' ');
  f.state('action-1.sh', `${invoke} --root spec bypass --status > ${quote(join(f.scratch, 'candidate-status'))}\n`);
  f.state('action-3.sh', `test "$(cat ${APP})" = 'first change' && test "$(cat ${secondPath})" = 'second change'\n`);
  f.state('hold-3');

  let baseStatusBeforePublish: string | undefined;
  const verified = new Set<string>();
  const git = interceptGit(({ args }) => {
    if (args.includes('rev-list') && args.includes('--first-parent') && args.includes('--reverse')) {
      const end = args.at(-1)?.split('..').at(-1);
      if (end) verified.add(end);
    }
    if (publishing(args)) {
      const out = spawnSync(process.execPath, [...entry, '--root', join(f.repo, 'spec'), 'bypass', '--status'],
        { cwd: f.repo, encoding: 'utf8', env: testGitEnv() });
      expect(out.status, out.stderr).toBe(0);
      baseStatusBeforePublish = out.stdout;
    }
    return undefined;
  });
  let progress = '';
  const running = f.spec(['land', FIRST, SECOND], { stderr: (chunk) => { progress += chunk; } });
  let candidate: string;
  let newer: string;
  try {
    const gate = await until(() => f.events()[2], running, 'the candidate reaches the full gate');
    candidate = gate.head;
    expect(gate.filter ?? '').toBe('');
    expect(parents(f, candidate)).toEqual([base, first, second]);
    expect(trailers(f, candidate)).toContain(`Spec-Bypass: ${bypass}`);
    expect(trailers(f, candidate).filter((line) => line.startsWith('Spec-Ticket:'))).toEqual([]);
    checkClosure(f, candidate, FIRST, first);
    checkClosure(f, candidate, SECOND, second);
    checkRecord(f, candidate, base, bypass, existing);
    expect(f.events()).toMatchObject(['check-status', 'check-branch-content', 'tests'].map((label) => ({
      label, head: candidate, cwd: gate.cwd, app: 'first change\n', baseApp: 'base app\n',
    })));
    expect(read(gate.cwd, secondPath)).toBe('second change\n');
    expect(gate.cwd).not.toBe(f.repo);
    const ref = g(f.repo, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/spec/merge');
    const match = new RegExp(`^refs/spec/merge/([^/]+)/${process.pid} ${candidate}$`).exec(ref);
    expect(match, ref).not.toBeNull();
    expect(dirname(gate.cwd)).toBe(f.trees());
    expect(basename(gate.cwd)).toBe(`.spec-merge-${match?.[1]}-${process.pid}`);
    expect(read(f.scratch, 'candidate-status')).toContain(bypass);
    expect((await status(f)).stdout).toContain(`bypass active: ${bypass}`);
    expect(head(f)).toBe(base);
    expect(audit(f)).toBe(existing);
    put(secondTree, 'src/later.ts', 'work added during the gate\n');
    newer = save(f, 'Later coordinator work', secondTree);
  } finally {
    release(f, 3);
    try { await running; } finally { git.mockRestore(); }
  }
  const out = await running;
  expect(out.code, progress + output(out)).toBe(0);
  expect(head(f)).toBe(candidate);
  expect(g(f.repo, 'rev-parse', 'release')).toBe(candidate);
  expect(g(f.repo, 'rev-parse', 'main')).toBe(g(f.repo, 'rev-parse', `${baseline}^1`));
  expect(baseStatusBeforePublish).toContain(`bypass active: ${bypass}`);
  expect(verified.has(candidate)).toBe(true);
  expect((await status(f)).stdout).toBe('no active bypass\n');
  expect(f.events().map((event) => event.head)).toEqual([candidate, candidate, candidate]);
  const lines = (progress + output(out)).split('\n');
  const steps = lines.filter((line) => /^\[\d+s\]/.test(line));
  const gateSteps = lines.flatMap((line) => {
    if (passedGenerated.test(line)) return ['generated'];
    if (!/^\[\d+s\]/.test(line)) return [];
    if (/:\s+lint$/.test(line)) return ['lint'];
    const check = checks.find((command) => line.includes(`check: ${command}`));
    if (check !== undefined) return [check];
    return /:\s+tests$/.test(line) ? ['tests'] : [];
  });
  expect.soft(gateSteps).toEqual(['generated', 'lint', ...checks, 'tests']);
  expect.soft(gitAt(f.repo, 'show', `${candidate}:${bundle}`).stdout).toBe(bundleContents);
  expect.soft(existsSync(build.trace), 'the generated build recorded the commit it checked').toBe(true);
  if (existsSync(build.trace)) {
    const [built, cwd, ...extraRuns] = read(f.scratch, basename(build.trace)).trimEnd().split('\n');
    expect.soft(built).toBe(candidate);
    expect.soft(cwd).not.toBe(f.repo);
    expect.soft(extraRuns).toEqual([]);
  }
  expect(steps.filter((line) => /:\s+lint$/.test(line))).toHaveLength(1);
  for (const check of checks) expect(steps.filter((line) => line.includes(`check: ${check}`))).toHaveLength(1);
  expect(steps.filter((line) => /:\s+tests$/.test(line))).toHaveLength(1);
  const successfulSteps = (progress + output(out)).split('\n').filter((line) => /\b(?:ok|pass(?:ed)?|success|succeeded|0 errors)\b/i.test(line));
  expect(successfulSteps.some((line) => /\blint\b/i.test(line))).toBe(true);
  for (const check of checks) expect(successfulSteps.some((line) => line.includes(check))).toBe(true);
  expect(successfulSteps.some((line) => /\btests?\b/i.test(line))).toBe(true);
  expect(gitAt(f.repo, 'merge-base', '--is-ancestor', newer, candidate).status).toBe(1);
  expect(branchTip(f, SECOND)).toBe(newer);
  expect(branchTip(f, FIRST)).toBe(first);
  const text = output(out);
  for (const id of [FIRST, SECOND, dependents[0], dependents[1]]) expect(text).toContain(id);
  expect(text).not.toContain(dependents[2]);
  expect(text).toMatch(new RegExp(candidate.slice(0, 7)));
  expect(text).toMatch(/(?:update|change)[^\n]*dependenc|dependenc[^\n]*(?:update|change)/i);
  expect(dependents.map((id) => read(f.repo, ticketPath(id)))).toEqual(dependentBefore);
  await historyClean(f);
  noCandidate(f);
}, LIMIT);

it('WSP-012/S2 Reject the whole request before gating', async () => {
  for (const [label, reason] of [
    ['unknown ticket', /unknown|not found|no ticket/i],
    ['missing branch', /branch/i],
    ['already landed', /already.*(?:landed|merged|reachable)/i],
    ['unrelated filing', /common|ancestor|filed|history/i],
    ['duplicate', /duplicate|more than once|repeat/i],
    ['stacked', /ancestor|stack|reachable/i],
    ['live base stage', /stage|running|live|in.progress/i],
    ['no active bypass', /spec bypass/i],
    ['no arguments', /^usage: spec land <TICKET> \[<TICKET>\.\.\.\]/m],
    ['raw ref', /^usage: spec land <TICKET> \[<TICKET>\.\.\.\]/m],
  ] as const) {
    const f = landingProject();
    const originalBase = head(f);
    if (label === 'unrelated filing') {
      g(f.repo, 'rm', ticketPath(SECOND));
      const beforeFiling = save(f, 'Second ticket not yet filed');
      const definition = g(f.repo, 'show', `${originalBase}:${ticketPath(SECOND)}`) + '\n';
      put(f.repo, ticketPath(SECOND), definition);
      save(f, 'File second ticket only on the base');
      coordinatorBranch(f, SECOND, () => {
        f.write(secondPath, 'side change\n');
        f.write(ticketPath(SECOND), definition);
      }, beforeFiling);
    }
    const first = coordinatorBranch(f, FIRST, () => { f.write(APP, 'first change\n'); });
    if (label === 'already landed') {
      coordinatorBranch(f, SECOND, () => { f.write(secondPath, 'side change\n'); });
      g(f.repo, 'merge', '--ff-only', branch(SECOND));
    }
    if (label === 'live base stage' || label === 'stacked' || label === 'no active bypass') {
      coordinatorBranch(f, SECOND, () => {
        f.write(secondPath, 'side change\n');
        if (label === 'no active bypass') {
          appendRecord(f, originalBase, 'BYPASS-00000000000000000000000000000000', [secondPath]);
        }
      }, label === 'stacked' ? first : 'HEAD');
    }
    if (label === 'live base stage') {
      setTicket(f.repo, SECOND, (text) => text.replace('status: open', 'status: in_progress').replace('stage: null', 'stage: implementer'));
      save(f, 'Start live stage in base ticket copy');
    }
    if (label !== 'no active bypass') await openBypass(f.repo);
    const before = snapshot(f);
    const second = label === 'unknown ticket' ? 'TASK-999' : label === 'duplicate' ? FIRST : SECOND;
    const args = label === 'no arguments' ? [] : label === 'raw ref' ? [FIRST, branch(FIRST)] : [FIRST, second];
    let prepared = false;
    const git = interceptGit(({ args }) => {
      if (args.includes('worktree') && args.includes('add')) prepared = true;
      return undefined;
    });
    const out = await land(f, ...args).finally(() => { git.mockRestore(); });
    if (label === 'no arguments' || label === 'raw ref') {
      expect.soft(out.code, output(out)).toBe(2);
      expect.soft(out.stderr, label).toMatch(reason);
    } else {
      assertRefused(out, reason, label);
      if (label !== 'no active bypass') expect.soft(output(out), label).toContain(second);
    }
    expect(f.events(), label).toEqual([]);
    if (label === 'no active bypass') expect(prepared, label).toBe(false);
    expect(snapshot(f), label).toEqual(before);
    noCandidate(f);
  }
}, LIMIT);

it('WSP-012/S3 A failed step never lands a subset', async () => {
  for (const [step, reason, ran] of [
    ['conflict', /conflict/i, []],
    ['test command missing', /testCommand|test command/i, []],
    ['close', /clos(?:e|ure|ing)/i, []],
    ['generated', /generat[^\n]*(?:fail|stale|differ|mismatch)/i, []],
    ['lint', /lint/i, []],
    ['check', /check-first|check refused by fixture/i, ['check-first']],
    ['tests', /tests fail|test.*fail|suite refused by fixture/i, ['check-first', 'check-last', 'tests', 'tests']],
  ] as const) {
    const f = landingProject({ configure(cfg) { if (step === 'test command missing') delete cfg.testCommand; } });
    config(f.repo, (cfg) => {
      cfg.checkCommands = [f.command('check-first'), f.command('check-last')];
      if (step === 'generated') cfg.generated = bundleBuild(f.scratch).generated;
    });
    const base = save(f, 'Configure checks');
    g(f.repo, 'tag', '-f', baseline);
    const first = coordinatorBranch(f, FIRST, () => { f.write(APP, 'left\n'); });
    const second = coordinatorBranch(f, SECOND, () => {
      f.write(step === 'conflict' ? APP : secondPath, 'right\n');
      if (step === 'close') g(f.repo, 'rm', ticketPath(SECOND));
      if (step === 'generated') f.write(bundle, 'stale bundle\n');
      if (step === 'lint' || step === 'generated') f.write('tickets/NOT-A-TICKET.md', 'a ticket with no metadata\n');
    });
    if (step === 'conflict') {
      for (const tip of [first, second]) expect(gitAt(f.repo, 'merge-tree', '--write-tree', base, tip).status).toBe(0);
      expect(gitAt(f.repo, 'merge-tree', '--write-tree', first, second).status).toBe(1);
    }
    if (step === 'check') f.state('action-1.sh', 'echo "check refused by fixture" >&2\nexit 9\n');
    if (step === 'tests') f.state('result-3', 'suite refused by fixture');
    const bypass = await openBypass(f.repo);
    const active = activeRecord(f);
    const before = snapshot(f);
    let published = false;
    const git = interceptGit(({ args }) => {
      if (publishing(args)) published = true;
      return undefined;
    });
    let progress = '';
    const out = await f.spec(['land', FIRST, SECOND], { stderr(chunk) { progress += chunk; } }).finally(() => { git.mockRestore(); });
    assertRefused(out, reason, step);
    const text = output(out) + progress;
    if (step === 'conflict') for (const value of [FIRST, SECOND, APP]) expect.soft(text).toContain(value);
    if (step === 'generated') {
      expect.soft(text).toContain(bundle);
      expect.soft(progress).not.toMatch(/^\[\d+s\].*:\s+lint$/m);
    }
    if (step === 'check') expect.soft(text).toContain('check refused by fixture');
    if (step === 'tests') expect.soft(text).toContain('suite refused by fixture');
    for (const label of ran) if (label !== 'tests') expect.soft(text).toContain(label);
    expect.soft(f.events().map(({ label }) => label), step).toEqual(ran);
    expect(published, step).toBe(false);
    expect(snapshot(f), step).toEqual(before);
    expect(activeRecord(f)).toBe(active);
    expect((await status(f)).stdout).toContain(`bypass active: ${bypass}`);
    expect(g(f.repo, 'status', '--porcelain')).toBe('');
    noCandidate(f);
  }
}, LIMIT);

it('WSP-012/S4 History must actually verify the candidate', async () => {
  for (const kind of ['symlink', 'unavailable', 'disabled', 'cancelled']) {
    const f = landingProject({ setup(root) { put(root, bundle, bundleContents); }, configure(cfg, { scratch }) {
      cfg.generated = bundleBuild(scratch).generated;
      if (kind === 'disabled') cfg.enforce = { history: false };
      if (kind === 'unavailable') cfg.enforceSince = 'missing-history-baseline';
    } });
    coordinatorBranch(f, FIRST, () => {
      f.write(APP, 'first change\n');
      if (kind === 'symlink') {
        const outside = tempDir('spec-landing-outside-');
        put(outside, 'target', 'outside the project\n');
        symlinkSync(join(outside, 'target'), join(f.repo, 'src/governed-link.ts'));
        // The candidate's own config cannot turn its history check off.
        config(f.repo, (cfg) => { cfg.enforce = { history: false }; });
      }
    });
    coordinatorBranch(f, SECOND, () => { f.write(secondPath, 'second change\n'); });
    await openBypass(f.repo);
    const before = snapshot(f);
    if (kind === 'symlink' || kind === 'cancelled') await historyClean(f);
    f.state('hold-1');
    let progress = '';
    const running = f.spec(['land', FIRST, SECOND], { stderr(chunk) { progress += chunk; } });
    try {
      const gate = await until(() => f.events()[0], running, `${kind}: all pre-history gate steps pass`);
      expect(head(f)).toBe(before.base);
      expect(gate.head).not.toBe(before.base);
      expect.soft(progress, `${kind}: generated files pass before the full tests`).toMatch(passedGenerated);
      if (kind === 'cancelled') {
        const checked = await f.spec(['verify-history', '--base', gate.head]);
        expect(checked.code, output(checked)).toBe(0);
        const cancelled = await f.spec(['bypass', '--cancel']);
        expect(cancelled.code, output(cancelled)).toBe(0);
        expect(cancelled.stdout).toMatch(/cancelled/);
      }
    } finally {
      release(f, 1);
      await running;
    }
    const out = await running;
    assertRefused(out, kind === 'cancelled' ? /bypass.*(?:active|cancel|recheck)/i : /history/i, kind);
    if (kind === 'symlink') {
      expect(output(out)).toContain('src/governed-link.ts');
      expect(output(out)).toMatch(/symlink|outside/i);
    }
    if (kind === 'disabled') expect(output(out)).toMatch(/disabl/i);
    if (kind === 'unavailable') expect(output(out)).toMatch(/missing-history-baseline|could not|unavailable/i);
    expect(snapshot(f)).toEqual(before);
    noCandidate(f);
  }
}, LIMIT);

it('WSP-012/S6 A moved base gets a fresh candidate and bypass record', async () => {
  for (const used of [false, true]) {
    const f = landingProject();
    const base = head(f);
    const tip = coordinatorBranch(f, FIRST, () => { f.write(APP, 'initial change\n'); });
    const tree = ticketTree(f, FIRST);
    const bypass = await openBypass(f.repo);
    const ticketBefore = read(f.repo, ticketPath(FIRST));
    f.state('hold-1');
    const verified = new Set<string>();
    const git = interceptGit(({ args }) => {
      if (args.includes('rev-list') && args.includes('--first-parent') && args.includes('--reverse')) {
        const end = args.at(-1)?.split('..').at(-1);
        if (end) verified.add(end);
      }
      return undefined;
    });
    const running = land(f, FIRST);
    let moved: string;
    let freshTip: string;
    let original: string;
    try {
      const gate = await until(() => f.events()[0], running, 'the initial candidate reaches tests');
      original = gate.head;
      expect(parents(f, original)).toEqual([base, tip]);
      checkRecord(f, original, base, bypass);
      f.write(used ? 'src/used-bypass.ts' : 'base-change.md', 'base advanced\n');
      if (used) appendRecord(f, base, bypass, ['src/used-bypass.ts']);
      moved = save(f, used ? `Another use\n\nSpec-Bypass: ${bypass}` : 'Independent base change');
      put(tree, 'src/fresh.ts', 'new ticket tip\n');
      freshTip = save(f, 'New coordinator work', tree);
      if (!used) expect((await status(f)).stdout).toContain(`bypass active: ${bypass}`);
    } finally {
      release(f, 1);
      try { await running; } finally { git.mockRestore(); }
    }
    const out = await running;
    if (used) {
      assertRefused(out, /bypass/i, 'another base commit used the same authorization');
      expect(f.events().map(({ head }) => head)).toEqual([original]);
      expect(head(f)).toBe(moved);
      expect(read(f.repo, ticketPath(FIRST))).toBe(ticketBefore);
      checkRecord(f, moved, base, bypass);
      expect((await status(f)).stdout).toBe('no active bypass\n');
    } else {
      expect(out.code, output(out)).toBe(0);
      const published = head(f);
      expect(published).not.toBe(original);
      expect(f.events().map(({ head }) => head)).toEqual([original, published]);
      expect(f.events()[1]).toMatchObject({ pin: 'base advanced\n', main: moved });
      expect(parents(f, published)).toEqual([moved, freshTip]);
      expect(verified.has(published)).toBe(true);
      checkRecord(f, published, moved, bypass);
      checkClosure(f, published, FIRST, freshTip);
      await historyClean(f);
    }
    noCandidate(f);
  }
}, LIMIT);

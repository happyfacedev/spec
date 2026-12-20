import { createHash } from 'node:crypto';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { parseTicket } from '../../src/core/parse/tickets';
import { trackChild, tempDir } from '../helpers';
import {
  BRANCH, BY, CLOSE_USAGE, HISTORY, ID, commit, decisionPath, decisionText, edits, expectCloseText, expectHistoryClean,
  fixture, get, git, head, hook, inTree, keptStash, put, relativeRoot, snapshot, stashList, ticketPath, ticketText, tip,
} from './ticket-close-fixture';
import { testGitEnv } from '../git-environment';
import { asPerson } from '../person-terminal-helpers';
import { interceptGit } from './merge-candidate-fixture';

const warning = (tree: string) => `a subagent may still be running tester in ${tree}`;
const ADR = 'ADR-042';
const decision = { [decisionPath(ADR)]: decisionText(ADR) };
const SOURCE = 'PROP-212';
const guard = { kind: 'absorbed', id: ADR, text: `${SOURCE} was closed as resolved by ${ADR}` };
const view = (path: string, text: string) => parseTicket(path, text).ticket?.data;
const lateFile = 'delegate-late.txt';

function closeStash(repo: string) {
  const sha = git(repo, 'rev-parse', 'stash@{0}').trim();
  expect(stashList(repo)).toMatch(/^[a-f0-9]+ (?:.*: )?spec: PROP-205 closed$/m);
  return sha;
}

const generatedOutput = 'spec/index.md';
const stagedSource = 'staged source edit\n';
const stagedGenerated = 'staged generated edit\n';
const workingGenerated = 'working generated edit\n';

function filteredCloseFixture() {
  const fx = fixture();
  fx.start();
  put(fx.tree, 'staged.txt', stagedSource);
  put(fx.tree, generatedOutput, stagedGenerated);
  git(fx.tree, 'add', '--', 'staged.txt', generatedOutput);
  put(fx.tree, generatedOutput, workingGenerated);
  const index = git(fx.tree, 'rev-parse', '--path-format=absolute', '--git-path', 'index').trimEnd();
  return { ...fx, index, indexLock: `${index}.lock`, stageRecord: `.git/spec/stages/${ID}.json` };
}

it('WSP-009/S11 A close stash preserves excluded staged edits in a linked worktree', async () => {
  const fx = filteredCloseFixture();
  const headSource = git(fx.tree, 'show', 'HEAD:staged.txt');
  const headGenerated = git(fx.tree, 'show', `HEAD:${generatedOutput}`);

  const out = await fx.supersede();

  expect(out.code, out.stderr).toBe(0);
  const stash = closeStash(fx.repo);
  expect(git(fx.repo, 'show', `${stash}^2:staged.txt`)).toBe(stagedSource);
  expect(git(fx.repo, 'show', `${stash}^2:${generatedOutput}`)).toBe(headGenerated);
  expect(git(fx.tree, 'show', ':staged.txt')).toBe(headSource);
  expect(git(fx.tree, 'show', `:${generatedOutput}`)).toBe(stagedGenerated);
  expect(get(fx.tree, generatedOutput)).toBe(workingGenerated);
  expect(existsSync(fx.indexLock)).toBe(false);
}, 60_000);

it('WSP-009/S12 A concurrent Git index update prevents a filtered close stash', async () => {
  const fx = filteredCloseFixture();
  keptStash(fx.repo, 'keep the prior stash');
  const before = snapshot(fx);
  const stage = get(fx.repo, fx.stageRecord);
  const pendingIndex = 'another Git writer owns the lock\n';
  const writer = openSync(fx.indexLock, 'wx');
  try {
    writeFileSync(writer, pendingIndex);
    const identity = fstatSync(writer);

    const out = await fx.supersede();

    expect(out.code).toBe(1);
    expect(out.stderr.startsWith("git could not stash the stage's changes: ")).toBe(true);
    expect(out.stderr).toContain('EEXIST');
    expect(out.stderr).toContain(fx.indexLock);
    expect(statSync(fx.indexLock).ino).toBe(identity.ino);
    expect(readFileSync(fx.indexLock, 'utf8')).toBe(pendingIndex);
    expect(snapshot(fx)).toEqual(before);
    expect(get(fx.repo, fx.stageRecord)).toBe(stage);
  } finally {
    closeSync(writer);
  }
}, 60_000);

it('WSP-009/S15 A filtered close refuses when Git cannot read or prepare its index', async () => {
  for (const step of ['list staged paths', 'prepare stash copy', 'prepare worktree copy'] as const) {
    const fx = filteredCloseFixture();
    keptStash(fx.repo, 'keep the prior stash');
    const before = snapshot(fx);
    const stage = get(fx.repo, fx.stageRecord);
    const detail = `fixture Git could not ${step}`;
    const stderr = `${detail}\n`;
    let injected = false;
    const intercept = interceptGit(({ args, options }) => {
      if (options.cwd !== fx.tree) return undefined;
      const listing = args.join(' ') === 'diff --cached --name-only --no-renames -z';
      const tempIndex = options.env?.['GIT_INDEX_FILE'];
      const resetting = tempIndex !== undefined && tempIndex !== fx.index && args[0] === 'reset';
      if (
        (step === 'list staged paths' && listing)
        || (step === 'prepare stash copy' && resetting && args.includes(`:(top,literal)${generatedOutput}`))
        || (step === 'prepare worktree copy' && resetting && args.includes(':(top,literal)staged.txt'))
      ) {
        injected = true;
        return { pid: process.pid, status: 1, signal: null, stdout: '', stderr, output: [null, '', stderr] };
      }
      return undefined;
    });
    let out;
    try {
      out = await fx.supersede();
    } finally {
      intercept.mockRestore();
    }

    expect(injected, step).toBe(true);
    const prefix = step === 'list staged paths' ? 'git could not read the stash index' : "git could not stash the stage's changes";
    expect(out.code, step).toBe(1);
    expect(out.stderr, step).toBe(`${prefix}: ${detail}\n`);
    expect(snapshot(fx), step).toEqual(before);
    expect(get(fx.repo, fx.stageRecord), step).toBe(stage);
    expect(existsSync(fx.indexLock), step).toBe(false);
  }
}, 60_000);

it('WSP-009/S16 A filtered close with no new stash leaves the real index in place', async () => {
  const fx = filteredCloseFixture();
  keptStash(fx.repo, `spec: ${ID} closed`);
  const stashes = stashList(fx.repo);
  const ticket = fx.ticket();
  const runningTicket = get(fx.tree, fx.path());
  const stage = get(fx.repo, fx.stageRecord);
  let pushed = false;
  const intercept = interceptGit(({ args, options }) => {
    if (options.cwd !== fx.tree || args[0] !== 'stash' || args[1] !== 'push') return undefined;
    pushed = true;
    return { pid: process.pid, status: 0, signal: null, stdout: '', stderr: '', output: [null, '', ''] };
  });
  let out;
  try {
    out = await fx.supersede();
  } finally {
    intercept.mockRestore();
  }

  expect(pushed).toBe(true);
  expect.soft(out.code).toBe(1);
  expect.soft(out.stderr).toBe("git could not stash the stage's changes: no close stash was created\n");
  expect.soft(git(fx.tree, 'show', ':staged.txt')).toBe(stagedSource);
  expect.soft(git(fx.tree, 'show', `:${generatedOutput}`)).toBe(stagedGenerated);
  expect.soft(existsSync(fx.indexLock)).toBe(false);
  expect.soft(fx.ticket()).toBe(ticket);
  expect.soft(get(fx.tree, fx.path())).toBe(runningTicket);
  expect.soft(get(fx.repo, fx.stageRecord)).toBe(stage);
  expect.soft(stashList(fx.repo)).toBe(stashes);
}, 60_000);

it('TKT-013/S1 Supersede a stage that spec next started', async () => {
  const fx = fixture({ tickets: { [ID]: ticketText(ID, 'open', { history: HISTORY }) } });
  const result = await fx.spec('next', ID, '--harness', 'claude-code', '--format', 'json');
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ action: 'delegate', role: 'tester', worktree: fx.tree });
  const stagePath = `.git/spec/stages/${ID}.json`;
  const started = get(fx.repo, stagePath);
  const old = keptStash(fx.repo, `${ID} spec-review: blocked`);
  const before = fx.ticket();
  const linked = get(fx.tree, fx.path());
  const treeTip = tip(fx);
  const since = head(fx.repo);
  edits(fx.tree);

  const out = await fx.supersede();
  expect(out.code, out.stderr.split('\n')[0]).toBe(0);
  expect(out.stdout).toMatch(/^PROP-205 absorbed into PROP-063 \(closed; nothing was removed\)\n/);
  expect(out.stderr.trimEnd().split('\n')).toContain(warning(fx.tree));
  const sha = closeStash(fx.repo);
  const short = git(fx.repo, 'rev-parse', '--short', sha).trim();
  expect(out.stdout).toContain(`kept stash "spec: ${ID} closed" at stash@{0} (${short}): when git rev-parse --short stash@{0} still prints ${short}, git stash drop stash@{0} discards it\n`);
  expect(git(fx.repo, 'show', `${sha}^2:staged.txt`)).toBe('staged work\n');
  expect(git(fx.repo, 'show', `${sha}:unstaged.txt`)).toBe('unstaged work\n');
  expect(git(fx.repo, 'show', `${sha}^3:new.txt`)).toBe('untracked work\n');
  expect(git(fx.repo, 'rev-parse', 'stash@{1}').trim()).toBe(old);
  expect(git(fx.tree, 'status', '--porcelain', '--untracked-files=all', '--', 'staged.txt', 'unstaged.txt', 'new.txt')).toBe('');
  expect(tip(fx)).toBe(treeTip);
  expect(get(fx.tree, fx.path())).toBe(linked);
  expect(get(fx.repo, stagePath)).toBe(started);
  expectCloseText(before, fx.ticket(), `absorbed_into: ${BY}`, 'status: open');
  expect(git(fx.repo, 'rev-list', '--count', `${since}..HEAD`).trim()).toBe('1');
  for (const tree of [fx.repo, fx.tree]) {
    const gate = await inTree(tree, ['gate', ID, '--format', 'json']);
    expect(JSON.parse(gate.stdout)).toMatchObject({ blockers: [{ kind: 'absorbed', id: BY }] });
    const listed = await inTree(tree, ['worktree', 'list', '--format', 'json']);
    expect(JSON.parse(listed.stdout)).toContainEqual(expect.objectContaining({ ticket: ID, status: 'absorbed' }));
  }
  expect(view(fx.path(), fx.ticket())).toMatchObject({ status: 'absorbed', absorbed_into: BY, stage: null });
  await expectHistoryClean(fx, since);
}, 60_000);

it('TKT-013/S2 Close while the delegate may still be writing', async () => {
  const fx = fixture();
  fx.start();
  const generated = 'spec/index.md';
  const excludedQuestion = get(fx.tree, fx.path()).replace('answer: null', 'answer: text');
  put(fx.tree, fx.path(), excludedQuestion);
  put(fx.tree, generated, 'local generated work\n');
  git(fx.tree, 'add', '--', generated);
  put(fx.tree, 'new.txt', 'delegate work before stash\n');

  // The delegate waits for an explicit handoff. The commit hook also writes an edit after stashing.
  const delegate = trackChild(spawn(process.execPath, ['-e',
    'process.stdin.once("data", () => { require("node:fs").writeFileSync(process.argv[1], "delegate work after stash\\n"); });',
    join(fx.tree, lateFile)], { env: testGitEnv(), stdio: ['pipe', 'ignore', 'ignore'] }));
  const exited = once(delegate, 'exit');
  hook(fx.repo, `printf '%s\\n' 'delegate work during close' > '${join(fx.tree, 'during-close.txt')}'`);
  try {
    const out = await fx.supersede('--format', 'json');
    expect(out.code, out.stderr.split('\n')[0]).toBe(0);
    const result = JSON.parse(out.stdout) as { stashes: { name: string }[] };
    expect(result).toMatchObject({ absorbedInto: BY, warning: warning(fx.tree) });
    expect(result.stashes).toContainEqual(expect.objectContaining({ name: `spec: ${ID} closed` }));
    const sha = closeStash(fx.repo);
    expect(git(fx.repo, 'show', `${sha}^3:new.txt`)).toBe('delegate work before stash\n');
    expect(git(fx.repo, 'diff', '--name-only', `${sha}^1`, sha)).toBe('');
    expect(existsSync(join(fx.tree, 'new.txt'))).toBe(false);
    expect(get(fx.tree, generated)).toBe('local generated work\n');
    expect(git(fx.tree, 'show', `:${generated}`)).toBe('local generated work\n');
    expect(get(fx.tree, fx.path())).toBe(excludedQuestion);
    expect(delegate.exitCode).toBeNull();
    expect(delegate.signalCode).toBeNull();
    expect(get(fx.tree, 'during-close.txt')).toBe('delegate work during close\n');
    delegate.stdin.end('write');
    expect((await exited)[0]).toBe(0);
    expect(get(fx.tree, lateFile)).toBe('delegate work after stash\n');
    expect(git(fx.repo, 'diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').trim()).toBe(fx.path());
  } finally {
    delegate.stdin.end();
  }
}, 60_000);

it('TKT-013/S3 Retire work settled by a committed decision', async () => {
  const fx = fixture({ id: SOURCE, status: 'blocked', hooks: true });
  const since = head(fx.repo);
  // The person opens it from their own terminal (INS-025/S5).
  const opened = await asPerson(() => fx.spec('bypass', 'Use the existing provider'));
  expect(opened.code, opened.stderr).toBe(0);
  const adr = decisionPath(ADR);
  put(fx.repo, adr, decisionText(ADR));
  put(fx.repo, 'src/resolution.ts', 'export const useExistingProvider = true;\n');
  git(fx.repo, 'add', '--', adr, 'src/resolution.ts');
  git(fx.repo, 'commit', '-qm', 'Use the existing provider');
  expect(git(fx.repo, 'log', '-1', '--format=%B')).toMatch(/Spec-Bypass: BYPASS-[0-9a-f]{32}/);
  git(fx.repo, 'checkout', '-qb', 'superseded-copy');
  const staleTip = commit(fx.repo, { [fx.path()]: ticketText(SOURCE, 'in_progress', { stage: 'tester', history: HISTORY }) });
  git(fx.repo, 'checkout', '-q', fx.base);
  const before = fx.ticket();
  const queue = await fx.spec('queue', '--format', 'json');

  const out = await fx.close('--resolved-by', ADR);
  expect(out.code, out.stderr.split('\n')[0]).toBe(0);
  expect(out.stdout).toMatch(/^PROP-212 resolved by ADR-042 \(closed; nothing was removed\)\n/);
  expect(out.stderr).not.toContain('a subagent may still be running');
  expectCloseText(before, fx.ticket(), 'resolved_by: ADR-042', 'status: blocked');
  expect(git(fx.repo, 'log', '-1', '--format=%s').trim()).toBe('PROP-212: close as resolved by ADR-042');
  expect(git(fx.repo, 'log', '-1', '--format=%B').trimEnd().split('\n').at(-1)).toBe('Spec-Close: PROP-212');
  expect(git(fx.repo, 'diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').trim()).toBe(fx.path());
  await expectHistoryClean(fx, since);
  const lint = await fx.spec('lint', '--format', 'json');
  expect((JSON.parse(lint.stdout) as { findings: { file: string }[] }).findings.filter((f) => f.file === fx.path())).toEqual([]);
  // A stale running branch must not take precedence over the absorbed base copy.
  git(fx.repo, 'worktree', 'add', '-qb', fx.branch, fx.tree, staleTip);
  const after = await fx.spec('queue', '--format', 'json');
  expect(after.stdout).not.toContain(SOURCE);
  expect(JSON.parse(after.stdout)).toHaveProperty('done', (JSON.parse(queue.stdout) as { done: number }).done);
  const plan = await fx.spec('plan', SOURCE, '--format', 'json');
  expect(plan.stdout).not.toContain(SOURCE);
}, 60_000);

it('TKT-013/S4 Resolve a clean running stage against a base commit', async () => {
  const running = ticketText(ID, 'in_progress', { stage: 'tester   # current role', history: HISTORY });
  const fx = fixture({ tickets: { [ID]: running } });
  fx.addTree();
  const sha = commit(fx.repo, { 'resolution.txt': 'resolved the work\n' }, 'Resolve the ticket');
  const short = git(fx.repo, 'rev-parse', '--short', sha).trim();
  const out = await fx.close('--resolved-by', short, '--format', 'json');
  expect(out.code, out.stderr.split('\n')[0]).toBe(0);
  expectCloseText(running, fx.ticket(), `resolved_by: ${sha}`, 'status: in_progress', 'stage: tester   # current role');
  const result = JSON.parse(out.stdout) as { stashes: { name: string }[] };
  expect(result).toMatchObject({ ticket: ID, resolvedBy: sha, worktree: fx.tree, branch: BRANCH, warning: warning(fx.tree) });
  expect(result).not.toHaveProperty('absorbedInto');
  expect(result.stashes).not.toContainEqual(expect.objectContaining({ name: `spec: ${ID} closed` }));
  const gate = await fx.spec('gate', ID, '--format', 'json');
  expect(JSON.parse(gate.stdout)).toMatchObject({ blockers: [expect.objectContaining({ kind: 'absorbed', id: sha })] });
  await expectHistoryClean(fx, sha);
}, 60_000);

function collision(prefix: string, algorithm: string): string {
  for (let n = 0; ; n++) {
    const data = `ambiguity fixture ${n}\n`;
    const hash = createHash(algorithm).update(`blob ${Buffer.byteLength(data)}\0${data}`).digest('hex');
    if (hash.startsWith(prefix)) return data;
  }
}

it('TKT-013/S5 Refuse missing, conflicting or unverifiable close reasons', async () => {
  const fx = fixture();
  fx.start();
  const side = commit(fx.tree, { [decisionPath('ADR-043')]: decisionText('ADR-043') });
  put(fx.repo, decisionPath(ADR), decisionText(ADR));
  edits(fx.tree);
  const blob = git(fx.repo, 'rev-parse', 'HEAD:staged.txt').trim();
  const prefix = head(fx.repo).slice(0, 4);
  // Collide a blob with the base commit prefix rather than assuming specific fixture hashes.
  const data = collision(prefix, blob.length === 64 ? 'sha256' : 'sha1');
  put(fx.repo, 'collision.txt', data);
  expect(git(fx.repo, 'hash-object', '-w', 'collision.txt')).toMatch(new RegExp(`^${prefix}`));
  expect(git(fx.repo, 'rev-parse', `--disambiguate=${prefix}`).trim().split('\n').length).toBeGreaterThan(1);
  const initial = snapshot(fx);
  for (const flags of [['--resolved-by', ADR, '--resolved-by=ADR-043'], ['--resolved-by=ADR-042', '--resolved-by', ADR]]) {
    const repeated = await fx.close(...flags);
    expect(repeated).toMatchObject({ code: 2, stdout: '' });
    expect(repeated.stderr.split('\n').slice(0, 2)).toEqual([CLOSE_USAGE, '--resolved-by may only be given once']);
    expect(snapshot(fx)).toEqual(initial);
  }
  for (const flags of [[], ['--superseded-by', BY, '--resolved-by', ADR], ['--superseded-by'], ['--resolved-by'], ['--resolved-by', '--all']]) {
    const out = await fx.close(...flags);
    expect.soft(out.code, flags.join(' ')).toBe(2);
    expect.soft(out.stderr.split('\n').includes(CLOSE_USAGE), flags.join(' ')).toBe(true);
    expect.soft(snapshot(fx)).toEqual(initial);
  }
  for (const value of [ADR, 'ADR-043', 'ADR-099', 'main', 'HEAD', prefix, blob, side, '--all']) {
    const out = await fx.close(...(value === '--all' ? ['--resolved-by=--all'] : ['--resolved-by', value]));
    expect.soft(out.code, value).toBe(1);
    const summary = out.stderr.split('\n')[0];
    expect.soft(summary, value).toContain(value);
    expect.soft(summary, value).toMatch(/decision|commit|object ID|ambiguous/i);
    expect.soft(snapshot(fx)).toEqual(initial);
  }
}, 60_000);

it('TKT-012/S18 An absorber with a live stage cannot be closed', async () => {
  const id = 'PROP-201';
  const children = ['PROP-208', 'PROP-209'];
  const fx = fixture({ id, files: decision, tickets: {
    'PROP-210': ticketText('PROP-210'),
    ...Object.fromEntries(children.map((child) => [child, ticketText(child, 'absorbed', { extra: `absorbed_into: ${id}` })])),
  } });
  fx.start();
  edits(fx.tree);
  keptStash(fx.repo, 'PROP-201 tester: blocked');
  const before = snapshot(fx);
  const ticketFiles = [...children, 'PROP-210', BY].map((ticket) => fx.ticket(ticket));
  for (const args of [['--superseded-by', BY], ['--resolved-by', ADR]]) {
    const out = await fx.close(...args);
    expect.soft(out.code, out.stdout + out.stderr).toBe(1);
    expect.soft(out.stderr.split('\n')).toContainEqual(expect.stringMatching(/^(?=.*\btester\b)(?=.*\b(?:live|running)\b)/i));
    expect.soft(snapshot(fx)).toEqual(before);
    expect.soft([...children, 'PROP-210', BY].map((ticket) => fx.ticket(ticket))).toEqual(ticketFiles);
  }
}, 60_000);

it('TKT-013/S8 Resolved does not reopen the ticket or fulfil an unrelated dependency', async () => {
  const dep = 'TASK-930';
  const fx = fixture({ id: SOURCE, files: decision, tickets: {
    [dep]: ticketText(dep).replace('depends_on: []', `depends_on: [${SOURCE}]`),
  } });
  const closed = await fx.close('--resolved-by', ADR);
  expect(closed.code, closed.stderr).toBe(0);
  const gate = async (id: string) => JSON.parse((await fx.spec('gate', id, '--format', 'json')).stdout) as { blockers: unknown[] };
  expect.soft((await gate(SOURCE)).blockers).toEqual([expect.objectContaining(guard)]);
  const start = await fx.spec('ticket', 'start', SOURCE, 'spec-writer');
  expect(start.code).toBe(1);
  expect((await gate(dep)).blockers).toContainEqual(expect.objectContaining({
    kind: 'unresolved', id: SOURCE, text: `depends_on ${SOURCE}, which was closed as resolved by ADR-042: update depends_on`,
  }));
}, 60_000);

it('TKT-013/S9 Resolved does not replace a done or merged outcome', async () => {
  const done = 'PROP-206';
  const merged = 'PROP-207';
  // This ticket can land independently; the close refuses both outcomes regardless of overlap.
  const independent = (status: 'open' | 'done') => ticketText(merged, status).replace('touches: [SET-001]', 'touches: [SET-002]');
  const fx = fixture({ id: done, status: 'done', files: decision, tickets: { [merged]: independent('open') },
    testCommand: `printf '%s' '{"testResults":[{"assertionResults":[{"title":"fixture check","status":"passed"}]}]}' > "{report}"`,
  });
  fx.addTree();
  commit(fx.tree, { 'unmerged.txt': 'unmerged done work\n' }, `finish ${done} without merging`);
  git(fx.repo, 'checkout', '-qb', `ticket/${merged}`);
  commit(fx.repo, { [ticketPath(merged)]: independent('done') }, `finish ${merged}\n\nSpec-Ticket: ${merged}`);
  git(fx.repo, 'checkout', '-q', fx.base);
  const merge = await fx.spec('merge', merged);
  expect(merge.code, merge.stdout + merge.stderr).toBe(0);
  expect(git(fx.repo, 'rev-parse', 'HEAD^2').trim()).toBe(git(fx.repo, 'rev-parse', `ticket/${merged}`).trim());
  keptStash(fx.repo, `${done} tester: blocked`);
  const before = snapshot(fx);
  const mergedFile = fx.ticket(merged);
  for (const id of [done, merged]) {
    const out = await fx.spec('ticket', 'close', id, '--resolved-by', ADR);
    expect.soft(out.code, id).toBe(1);
    expect.soft(out.stderr, id).toContain(`${id} is done`);
    expect.soft(snapshot(fx)).toEqual(before);
    expect.soft(fx.ticket(merged)).toBe(mergedFile);
  }
}, 60_000);

it('TKT-013/S10 Only absorbed tickets carry a single close reason', async () => {
  const fx = fixture({ tickets: {
    'PROP-210': ticketText('PROP-210', 'absorbed', { extra: 'absorbed_into: PROP-063\nresolved_by: ADR-042' }),
    'PROP-211': ticketText('PROP-211', 'open', { extra: 'resolved_by: ADR-042' }),
    'PROP-212': ticketText('PROP-212', 'absorbed', { extra: 'resolved_by: main' }),
    'PROP-213': ticketText('PROP-213', 'absorbed', { extra: 'resolved_by: ADR-042' }),
  } });
  const lint = await fx.spec('lint', '--format', 'json');
  const findings = (JSON.parse(lint.stdout) as { findings: { id: string | null; rule: string; severity: string; message: string }[] }).findings;
  const errors = (id: string) => findings.filter((row) => row.id === id && row.rule === 'L020' && row.severity === 'error').map((row) => row.message);
  expect.soft(errors('PROP-210').join('\n')).toMatch(/absorbed_into.*resolved_by|resolved_by.*absorbed_into/);
  expect.soft(errors('PROP-211').join('\n')).toMatch(/only an absorbed|not absorbed|non-absorbed/i);
  expect.soft(errors('PROP-212').join('\n')).toMatch(/resolved_by.*(?:decision|object ID|commit)/i);
  expect.soft(findings).not.toContainEqual(expect.objectContaining({ id: 'PROP-213' }));
}, 60_000);

it('TKT-013/S12 An alternate checkout layout does not change which work is kept', () => {
  for (const mode of ['relative', 'absolute', 'symlink']) {
    const fx = fixture({ base: 'release', store: 'work items', launcher: true });
    fx.start();
    edits(fx.tree);
    symlinkSync('spec', join(fx.repo, 'spec-alias'));
    put(fx.repo, 'new.txt', 'base checkout work\n');
    const before = fx.ticket();
    const root = mode === 'relative' ? relativeRoot(fx.repo) : join(fx.repo, mode === 'absolute' ? 'spec' : 'spec-alias');
    const out = fx.pinned('--root', root, 'ticket', 'close', ID, '--superseded-by', BY, '--format', 'json');
    expect.soft(out.status, `${mode}: ${out.stderr}`).toBe(0);
    if (out.status !== 0) continue;
    expect(JSON.parse(out.stdout)).toMatchObject({ worktree: fx.tree });
    expectCloseText(before, fx.ticket(), `absorbed_into: ${BY}`, 'status: open');
    const sha = closeStash(fx.repo);
    expect(git(fx.repo, 'show', `${sha}^3:new.txt`)).toBe('untracked work\n');
    expect(git(fx.repo, 'show', `${sha}^2:staged.txt`)).toBe('staged work\n');
    expect(git(fx.repo, 'show', `${sha}:unstaged.txt`)).toBe('unstaged work\n');
    expect(get(fx.repo, 'new.txt')).toBe('base checkout work\n');
    expect(git(fx.tree, 'status', '--porcelain')).toBe('');
  }
  const fx = fixture({ base: 'release', store: 'work items', launcher: true });
  fx.start();
  edits(fx.tree);
  git(fx.repo, 'checkout', '-qb', 'another-branch');
  const before = snapshot(fx);
  const refused = fx.pinned('--root', 'spec', 'ticket', 'close', ID, '--superseded-by', BY);
  expect(refused.status).toBe(1);
  expect(refused.stderr).toBe('file tickets from release: check out release first; nothing was saved\n');
  expect(snapshot(fx)).toEqual(before);

  git(fx.repo, 'checkout', '-q', 'release');
  const outside = tempDir('spec-outside-close-');
  put(outside, `${ID}.md`, ticketText(ID));
  put(outside, `${BY}.md`, ticketText(BY, 'done'));
  symlinkSync(outside, join(fx.repo, 'external items'));
  const config = JSON.parse(get(fx.repo, 'spec/config.json')) as Record<string, unknown>;
  config.tickets = { adapter: 'files', dir: 'external items' };
  put(fx.repo, 'spec/config.json', JSON.stringify(config));
  const beforeExternal = snapshot(fx);
  const external = fx.pinned('--root', 'spec', 'ticket', 'close', ID, '--superseded-by', BY);
  expect(external.status).toBe(1);
  expect(external.stderr).toMatch(/outside|needs tickets as files/i);
  expect(snapshot(fx)).toEqual(beforeExternal);
  expect(get(outside, `${ID}.md`)).toBe(ticketText(ID));
}, 60_000);

it('TKT-013/S12 A nested project leaves its ticket and generated files out of the close stash', async () => {
  const fx = fixture();
  const sub = 'sub/deep';
  const baseProject = join(fx.repo, sub);
  const linkedProject = join(fx.tree, sub);
  mkdirSync(baseProject, { recursive: true });
  git(fx.repo, 'mv', 'spec', 'tickets', 'staged.txt', 'unstaged.txt', sub);
  git(fx.repo, 'commit', '-qm', 'Place the project below the repository root');
  fx.addTree();

  const ticket = fx.path();
  const running = ticketText(ID, 'in_progress', { stage: 'tester', history: HISTORY });
  commit(linkedProject, { [ticket]: running }, 'Tester running in the nested project');
  const questionEdit = running.replace('answer: null', 'answer: text');
  put(linkedProject, ticket, questionEdit);
  const generated = 'spec/index.md';
  put(linkedProject, generated, 'Local generated edit\n');
  git(linkedProject, 'add', '--', generated);
  edits(linkedProject);
  const started = head(fx.tree);

  const out = await inTree(baseProject, ['ticket', 'close', ID, '--superseded-by', BY, '--format', 'json']);
  expect(out.code, out.stderr).toBe(0);
  expect(JSON.parse(out.stdout)).toMatchObject({ worktree: fx.tree, branch: BRANCH });
  const sha = closeStash(fx.repo);
  expect.soft(git(fx.repo, 'diff', '--name-only', `${sha}^1`, sha).trim().split('\n')).toEqual([
    `${sub}/staged.txt`, `${sub}/unstaged.txt`,
  ]);
  expect.soft(git(fx.repo, 'diff', '--name-only', `${sha}^1`, `${sha}^2`).trim()).toBe(`${sub}/staged.txt`);
  expect(git(fx.repo, 'show', `${sha}^3:${sub}/new.txt`)).toBe('untracked work\n');
  expect.soft(get(linkedProject, ticket)).toBe(questionEdit);
  expect.soft(get(linkedProject, generated)).toBe('Local generated edit\n');
  expect.soft(git(linkedProject, 'show', `:./${generated}`)).toBe('Local generated edit\n');
  expect(git(linkedProject, 'status', '--porcelain', '--untracked-files=all', '--', 'staged.txt', 'unstaged.txt', 'new.txt')).toBe('');
  expect(head(fx.tree)).toBe(started);
}, 60_000);

it('TKT-013/S13 Close a running ticket whose branch is not checked out', async () => {
  for (const json of [false, true]) {
    const fx = fixture();
    fx.start();
    git(fx.repo, 'worktree', 'remove', fx.tree);
    const branchTip = tip(fx);
    const out = await fx.supersede(...(json ? ['--format', 'json'] : []));
    expect.soft(out.code, out.stderr).toBe(0);
    if (out.code !== 0) continue;
    const message = `a subagent may still be running tester on ${BRANCH} (no worktree)`;
    if (json) expect(JSON.parse(out.stdout)).toMatchObject({ worktree: null, warning: message, branch: BRANCH });
    else expect(out.stderr.trimEnd()).toBe(message);
    expect(view(fx.path(), fx.ticket())).toMatchObject({ status: 'absorbed', absorbed_into: BY, stage: null });
    expect(tip(fx)).toBe(branchTip);
    expect(stashList(fx.repo)).toBe('');
  }
}, 60_000);

it('TKT-002/S14 A resolved close clears only the running stage and writes its reason', async () => {
  const before = ticketText(ID, "'in_progress'   # state", { stage: 'tester   # current role', extra: 'owner: Alex', history: HISTORY });
  const fx = fixture({ tickets: { [ID]: before }, files: decision });
  const out = await fx.close('--resolved-by', ADR);
  expect(out.code, out.stderr.split('\n')[0]).toBe(0);
  expectCloseText(before, fx.ticket(), 'resolved_by: ADR-042', "status: 'in_progress'   # state", 'stage: tester   # current role');
  expect(fx.ticket()).not.toContain('absorbed_into:');
}, 60_000);

it('TKT-006/S21 A closed ticket cannot be sent back to an earlier stage', async () => {
  const id = 'PROP-206';
  for (const extra of ['absorbed_into: PROP-063', 'resolved_by: ADR-042']) {
    const before = ticketText(id, 'absorbed', { extra, history: HISTORY });
    const fx = fixture({ id, tickets: { [id]: before }, files: decision });
    const refused = await fx.spec('ticket', 'answer', id, 'Q1', 'yes', '--back', 'spec-writer');
    expect.soft(refused.code, extra).toBe(1);
    expect.soft(refused.stderr, extra).toBe('PROP-206 is closed\n');
    expect.soft(fx.ticket()).toBe(before);
  }
}, 60_000);

it("TKT-012/S16 A resolved close reports a blocked stage's stash", async () => {
  const fx = fixture({ status: 'blocked', files: decision });
  const before = fx.ticket();
  const name = `${ID} tester: blocked`;
  const sha = keptStash(fx.repo, name);
  const short = git(fx.repo, 'rev-parse', '--short', sha).trim();
  const out = await fx.close('--resolved-by', ADR);
  expect(out.code, out.stderr.split('\n')[0]).toBe(0);
  expectCloseText(before, fx.ticket(), 'resolved_by: ADR-042', 'status: blocked');
  expect(out.stdout).toContain(`kept stash "${name}" at stash@{0} (${short}): when git rev-parse --short stash@{0} still prints ${short}, git stash drop stash@{0} discards it\n`);
  expect(out.stderr).not.toContain('a subagent may still be running');
  expect(git(fx.repo, 'rev-parse', 'stash@{0}').trim()).toBe(sha);
  const brief = await fx.spec('brief', 'spec-writer', ID);
  expect(brief.stdout).toMatch(/absorbed|closed/i);
  expect(brief.stdout).not.toMatch(/^# Brief ·/m);
}, 60_000);

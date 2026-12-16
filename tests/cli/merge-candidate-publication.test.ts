import { chmodSync, existsSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { installGitHooks } from '../../src/cli/enforcement';
import { REPO } from '../helpers';
import { put, quote } from './stage-selection-fixture';
import {
  APP, FIRST, GENERATED, LIMIT, PLAN, SECOND, abandonedCandidate, at, branch, checkout, fakeLock, finish, g, gitAt, interceptGit,
  main, merge, noCandidate, otherCommit, project, publishing, read, reject, scratchTree, ticketTree,
} from './merge-candidate-fixture';

const after = 'after-merge';
const deadPid = 2147483647;

it('WSP-011/S13 A caller in a removed worktree gets a way back', async () => {
  for (const mode of ['subdirectory', 'root', 'symlink', 'already merged', 'prefix sibling', 'kept'] as const) {
    const f = project();
    finish(f);
    if (mode === 'already merged') {
      g(f.repo, 'merge', '-q', '--no-ff', '-m', 'already merged', branch());
    }
    const worktree = ticketTree(f);
    const subdir = join(worktree, 'src');
    const alias = join(f.scratch, 'worktree-link');
    symlinkSync(subdir, alias);
    if (mode === 'kept') put(worktree, 'keep.txt', 'local edit\n');
    const sibling = worktree + '-other';
    if (mode === 'prefix sibling') {
      g(f.repo, 'worktree', 'add', '-q', '--detach', sibling, 'main');
    }
    const cwd = { subdirectory: subdir, root: worktree, symlink: alias, 'already merged': subdir,
      'prefix sibling': sibling, kept: subdir }[mode];
    const warning = `your working directory ${realpathSync(cwd)} was removed; cd ${f.root}`;
    const result = await f.spec(['merge', FIRST, '--format', 'json'], { cwd });
    const parsed: unknown = JSON.parse(result.stdout);
    expect(existsSync(worktree)).toBe(mode === 'kept');
    if (mode === 'already merged') {
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(parsed).toEqual([{ ok: false, ticket: FIRST,
        error: `ticket/TASK-101 is already merged into main; removed its worktree ${worktree}` }]);
    } else {
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(parsed).toEqual([{ ok: true, ticket: FIRST, commit: g(f.repo, 'rev-parse', '--short', 'main'), rebuilt: false,
        ...(mode === 'kept' ? { worktreeKept: `${worktree} has uncommitted changes: keep.txt` } : {}) }]);
    }
    if (mode === 'prefix sibling' || mode === 'kept') expect(result.stderr).not.toContain('your working directory');
    else expect(result.stderr.trimEnd().split('\n').at(-1)).toBe(warning);
  }
}, LIMIT);

it('WSP-011/S14 A publication that cannot update the checkout does not move the base', async () => {
  const f = project();
  finish(f, FIRST, () => { f.write(PLAN, 'ticket plan\n'); });
  const b = main(f);
  let publish = 0;
  interceptGit(({ args, options }) => {
    if (publishing(args) && at(options, f.repo)) {
      publish++;
      f.write(PLAN, 'my untracked plan\n');
    }
    return undefined;
  });
  const out = await merge(f);
  reject(f, out, 'main has uncommitted changes: docs/plan.md', b);
  expect(publish).toBe(1);
  expect(f.events()).toMatchObject([{ main: b, plan: 'ticket plan\n' }]);
  expect(read(f.root, PLAN)).toBe('my untracked plan\n');
  expect(g(f.repo, 'status', '--porcelain', '--untracked-files=all', '--', PLAN)).toBe('?? docs/plan.md');
  expect(g(f.repo, 'reflog', 'show', '--format=%gs', 'main')).not.toContain('Merge ticket/');
}, LIMIT);

it('WSP-011/S15 Switching the checkout during tests refuses publication', async () => {
  const f = project();
  g(f.repo, 'branch', 'scratch');
  const s = main(f);
  const b = otherCommit(f, 'main only\n');
  finish(f);
  f.state('action-1.sh', 'git -C "$1" checkout -q scratch\n');
  reject(f, await merge(f), 'the base checkout has scratch checked out, not main; check out main and run spec merge TASK-101 again', b);
  expect(g(f.repo, 'symbolic-ref', '--short', 'HEAD')).toBe('scratch');
  expect(checkout(f)).toBe(s);
  expect(g(f.repo, 'rev-parse', 'scratch')).toBe(s);
  expect(f.events()).toMatchObject([{ label: 'tests', main: b }]);
}, LIMIT);

it('WSP-011/S16 A later merge cleans abandoned scratch without touching other worktrees', async () => {
  const path = process.env.PATH ?? '/usr/bin:/bin';
  const gitExecutable = path.split(':').map((folder) => join(folder, 'git')).find(existsSync);
  expect(gitExecutable).toBeDefined();
  for (const mode of ['unused', 'busy', 'unavailable', 'inspection error', 'name collision'] as const) {
    const f = project();
    const t = finish(f);
    finish(f, SECOND, () => { f.write('second.md', 'second ticket\n'); });
    const b = main(f);
    const ownTree = ticketTree(f);
    const unrelated = join(f.trees(), 'unrelated');
    const unrelatedRef = 'refs/spec/other/not-a-merge';
    g(f.repo, 'worktree', 'add', '-q', '--detach', unrelated, 'main');
    g(f.repo, 'update-ref', unrelatedRef, b);
    const pid = mode === 'name collision' ? process.pid : deadPid;
    const { tree: temp, ref, tip } = abandonedCandidate(f, FIRST, pid, b);
    // Force is required here: a killed gate can leave untracked output.
    put(temp, 'local-file', 'gate left this behind\n');
    if (mode !== 'name collision') fakeLock(f, deadPid);
    let removals = 0;
    const spy = interceptGit(({ args }) => {
      if (args.includes('worktree') && args.includes('remove') && args.includes(temp)) {
        expect(args).toContain('--force');
        removals++;
      }
      return undefined;
    });
    const bin = join(f.scratch, 'bin');
    const installLsof = (status: string) => {
      f.state('bin/lsof', `#!/bin/sh\nprintf '%s\\n' "$@" >> ${quote(join(f.scratch, 'lsof.args'))}\n${status}\n`);
      chmodSync(join(bin, 'lsof'), 0o755);
    };
    const initLsof = mode === 'busy' || mode === 'name collision' ? 'printf "orphan test\n"; exit 0'
      : mode === 'inspection error' ? 'printf "inspection failed\n" >&2; exit 1' : 'exit 1';
    if (mode === 'unavailable') {
      // Git itself must be on PATH; no lsof binary is provided.
      f.state('bin/.keep');
      symlinkSync(gitExecutable ?? '/usr/bin/git', join(bin, 'git'));
      vi.stubEnv('PATH', bin);
    } else {
      installLsof(initLsof);
      vi.stubEnv('PATH', bin + ':' + path);
    }
    f.state('lsof.args');
    try {
      const out = await merge(f, mode === 'name collision' ? FIRST : SECOND);
      if (mode === 'name collision') {
        expect(out.code, out.stdout + out.stderr).toBe(1);
        expect(out.stdout).toBe(`TASK-101: not merged, could not publish the merge: temporary worktree already exists at ${temp}\n`);
        expect(main(f)).toBe(b);
        expect(f.events()).toEqual([]);
        expect(g(f.repo, 'rev-parse', ref)).toBe(tip);
        expect(read(temp, 'local-file')).toBe('gate left this behind\n');
        expect(removals).toBe(0);
      } else {
        expect(out.code, out.stdout + out.stderr).toBe(0);
        expect(existsSync(f.lock)).toBe(false);
        if (mode !== 'unavailable') expect(read(f.scratch, 'lsof.args')).toBe(`+D\n${temp}\n`);
        if (mode !== 'unused') {
          expect(removals).toBe(0);
          expect(existsSync(temp)).toBe(true);
          expect(g(f.repo, 'rev-parse', ref)).toBe(tip);
          installLsof('exit 1');
          vi.stubEnv('PATH', bin + ':' + path);
          const again = await merge(f, SECOND);
          expect(again.stdout).toContain('already merged');
          expect(read(f.scratch, 'lsof.args')).toMatch(new RegExp('^\\+D\\n'));
          expect(read(f.scratch, 'lsof.args').trimEnd().split('\n').slice(-2)).toEqual(['+D', temp]);
        }
        expect(removals).toBe(1);
        expect(existsSync(temp)).toBe(false);
        expect(gitAt(f.repo, 'show-ref', '--verify', '--quiet', ref).status).toBe(1);
      }
    } finally {
      spy.mockRestore();
      vi.unstubAllEnvs();
    }
    expect(existsSync(ownTree)).toBe(true);
    expect(g(f.repo, 'rev-parse', branch())).toBe(t);
    expect(existsSync(unrelated)).toBe(true);
    expect(g(f.repo, 'rev-parse', unrelatedRef)).toBe(b);
  }
}, LIMIT);

it('WSP-011/S19 The gate and publication use the rebuilt generated file', async () => {
  const f = project({ configure(cfg) {
    cfg.generated = { globs: ['src/generated/**'], command: `cat source-base.txt source-ticket.txt > ${GENERATED}` };
  }, setup(root) {
    // All three versions differ; the generated file is the only conflict.
    put(root, GENERATED, 'ancestor copy\n');
  } });
  // The installed hooks invoke this checkout's implementation rather than a stale bundled CLI.
  const launcher = '.spec/bin/spec';
  f.write(launcher, `#!/bin/sh\nexec ${quote(process.execPath)} --import ${quote(join(REPO, 'node_modules/tsx/dist/loader.mjs'))} ${quote(join(REPO, 'src/cli/main.ts'))} "$@"\n`);
  chmodSync(join(f.repo, launcher), 0o755);
  f.write('.spec/bin/spec.cjs', '// launcher uses source in this fixture\n');
  g(f.repo, 'add', '-f', launcher, '.spec/bin/spec.cjs');
  g(f.repo, 'commit', '-qm', 'Pin fixture enforcement launcher');
  const t = finish(f, FIRST, () => {
    f.write(GENERATED, 'ticket copy\n');
    f.write('source-ticket.txt', 'ticket source\n');
  });
  f.write(GENERATED, 'base copy\n');
  f.write('source-base.txt', 'base source\n');
  g(f.repo, 'add', '-A');
  g(f.repo, 'commit', '-qm', 'Base sources');
  const b = main(f);
  expect(installGitHooks(f.repo).written.length).toBeGreaterThan(0);
  const tokenPath = join(f.repo, '.git/spec/commit-token');
  const tokens: unknown[] = [];
  let atLint: { cwd: string; contents: string; head: string } | undefined;
  interceptGit(({ args }) => {
    if (args.includes('commit') && existsSync(tokenPath)) tokens.push(JSON.parse(readFileSync(tokenPath, 'utf8')));
    return undefined;
  });
  let stderr = '';
  const out = await f.spec(['merge', FIRST], { stderr(s) {
    stderr += s;
    if (!atLint && stderr.includes('TASK-101: lint')) {
      const cwd = scratchTree(f, FIRST, process.pid);
      if (existsSync(cwd)) atLint = { cwd, contents: read(cwd, GENERATED), head: g(cwd, 'rev-parse', 'HEAD') };
    }
  } });
  expect(out.code, out.stdout + out.stderr).toBe(0);
  const expected = 'base source\nticket source\n';
  expect(atLint).toMatchObject({ cwd: scratchTree(f, FIRST, process.pid), contents: expected, head: main(f) });
  expect(tokens).toHaveLength(1);
  expect(tokens[0]).toMatchObject({ purpose: { kind: 'merge', ticket: FIRST } });
  expect(tokens[0]).toHaveProperty('paths');
  expect((tokens[0] as { paths: string[] }).paths).toContain(GENERATED);
  expect(existsSync(tokenPath)).toBe(false);
  expect(f.events()).toMatchObject([{ label: 'tests', cwd: atLint?.cwd, head: main(f), parents: `${b} ${t}`, generated: expected, main: b }]);
  expect(g(f.repo, 'show', '-s', '--format=%P', 'main')).toBe(`${b} ${t}`);
  expect(g(f.repo, 'show', `main:${GENERATED}`)).toBe(expected.trimEnd());
  expect(read(f.root, GENERATED)).toBe(expected);
  noCandidate(f);
}, LIMIT);

it('WSP-011/S20 A successful Git command is not enough to verify publication', async () => {
  for (const observed of ['candidate on main', 'candidate on scratch', 'unexpected main'] as const) {
    const f = project({ configure(cfg, state) { cfg.afterMerge = `touch ${quote(join(state.scratch, after))}`; } });
    const b = main(f);
    finish(f);
    g(f.repo, 'checkout', '-qb', 'scratch');
    if (observed !== 'candidate on scratch') g(f.repo, 'commit', '--allow-empty', '-qm', 'Scratch work');
    const s = checkout(f);
    g(f.repo, 'checkout', '-q', 'main');
    let candidate = '';
    let publishes = 0;
    const spy = interceptGit(({ args, options, invoke }) => {
      if (!publishing(args) || !at(options, f.repo)) return;
      publishes++;
      candidate = f.events()[0]?.head ?? '';
      if (observed === 'candidate on main') {
        const result = invoke();
        expect(result.status, result.stderr).toBe(0);
        g(f.repo, 'checkout', '-q', 'scratch');
        return result;
      }
      if (observed === 'candidate on scratch') {
        // Set the observed classification state directly, without timing a checkout switch.
        g(f.repo, 'update-ref', 'refs/heads/scratch', candidate, s);
        return gitAt(f.repo, 'checkout', '-q', 'scratch');
      }
      return gitAt(f.repo, 'reset', '-q', '--keep', s);
    });
    const out = await merge(f).finally(() => { spy.mockRestore(); });
    expect(out.code, out.stdout + out.stderr).toBe(1);
    expect(publishes).toBe(1);
    const onMain = observed === 'unexpected main';
    const checkedOut = onMain ? 'main' : 'scratch';
    const head = observed === 'candidate on scratch' ? candidate : s;
    const base = observed === 'candidate on main' ? candidate : onMain ? s : b;
    expect(out.stdout).toContain(`could not verify publication: found ${checkedOut} at ${head}, expected main at ${candidate}; found base tip ${base}`);
    const output = out.stdout + out.stderr;
    if (observed === 'candidate on main') {
      expect(output).toContain(`git -C ${quote(f.repo)} checkout 'main'`);
      expect(output).toContain(`git -C ${quote(f.repo)} reset --keep ${quote(b)}`);
    } else {
      expect(output).toContain(`git -C ${quote(f.repo)} log --oneline ${quote(`${b}..${base}`)}`);
      expect(output).not.toContain('reset --keep');
    }
    expect(g(f.repo, 'symbolic-ref', '--short', 'HEAD')).toBe(checkedOut);
    expect(checkout(f)).toBe(head);
    expect(main(f)).toBe(base);
    expect(f.events()).toHaveLength(1);
    expect(existsSync(join(f.scratch, after))).toBe(false);
    noCandidate(f);
  }
}, LIMIT);

it('WSP-011/S21 Another Git refusal to fast-forward is reported', async () => {
  const f = project({ configure(cfg, state) { cfg.afterMerge = `touch ${quote(join(state.scratch, after))}`; } });
  finish(f);
  const b = main(f);
  vi.stubEnv('LC_ALL', 'fr_FR.UTF-8');
  let publishes = 0;
  interceptGit(({ args, options }) => {
    if (!publishing(args) || !at(options, f.repo)) return;
    publishes++;
    const locale = options.env?.LC_ALL ?? process.env.LC_ALL;
    return {
      pid: process.pid, status: 1, signal: null, stdout: '',
      stderr: locale === 'C' ? 'hint: publication failed\nfatal: could not write HEAD\n\n' : 'fatal : impossible de modifier HEAD\n',
      output: [],
    };
  });
  reject(f, await merge(f), 'could not publish the merge: fatal: could not write HEAD', b);
  expect(publishes).toBe(1);
  expect(f.events()).toMatchObject([{ label: 'tests', main: b }]);
  expect(existsSync(join(f.scratch, after))).toBe(false);
}, LIMIT);

it('WSP-011/S22 Preflight classifies checkout state left by an interrupted publication', async () => {
  const f = project();
  finish(f);
  const b = main(f);
  f.write(APP, 'unpublished checkout contents\n');
  g(f.repo, 'add', '--', APP);
  const status = await f.spec(['merge', '--status']);
  expect.soft(status).toEqual({ stdout: 'no merge running\n', stderr: '', code: 0 });
  reject(f, await merge(f), 'main has uncommitted changes: ' + APP, b);
  expect(g(f.repo, 'show', ':' + APP)).toBe('unpublished checkout contents');
  const gitLock = join(f.repo, '.git/index.lock');
  f.write('.git/index.lock', 'leftover lock\n');
  reject(f, await merge(f), `could not publish the merge: Git index is locked at ${gitLock}; remove it once no Git process runs`, b);
  expect(read(f.repo, APP)).toBe('unpublished checkout contents\n');
  expect(read(f.repo, '.git/index.lock')).toBe('leftover lock\n');
  expect(f.events()).toEqual([]);
}, LIMIT);

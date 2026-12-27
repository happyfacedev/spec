import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { git } from '../../src/io/git';
import * as locks from '../../src/io/lock';
import { testGitEnv } from '../git-environment';
import { REPO, trackChild } from '../helpers';
import { asPerson } from '../person-terminal-helpers';
import {
  afterMergeScript, clean, editingTests, EXPORT, failedMark, finish, type Fx, head, holdTicketLock,
  lockProbe, mergeJson, mergeLock, nextRunNumber, onMain, project, read, recordFile, replaceIn, runs, scratch, short, text,
  ticketLock, waitClock, withWorktree, write,
} from './merge-scenarios-fixture';

describe('WSP-006: merge a done ticket when the merged result passes', () => {
  it('WSP-006/S2 Tests fail on the merged result', async () => {
    const fx = project({ tests: 'fail', tickets: [['TASK-105', 'Break the export']] });
    finish(fx, 'TASK-105', () => { replaceIn(fx, EXPORT, "join('\\n\\n')", "join('\\n')"); });
    const before = head(fx);
    const out = await fx.spec('', 'merge', 'TASK-105');
    expect(out.stdout.startsWith('TASK-105: not merged, after merging ticket/TASK-105 tests fail (CNV-003/S1')).toBe(true);
    expect(out.stdout).toContain('); ticket/TASK-105 stays unmerged');
    expect(out.stdout.endsWith('; next: implementer\n')).toBe(true);
    expect(head(fx)).toBe(before);
    expect(clean(fx)).toBe('');
    expect(out.code).toBe(1);
  }, 120_000);

  it('WSP-006/S3 The test detail when no test is named', async () => {
    const fx = project({ tests: 'exit1', tickets: [['TASK-105', 'Break the export']] });
    finish(fx, 'TASK-105');
    const out = await fx.spec('', 'merge', 'TASK-105');
    expect(out.stdout.startsWith('TASK-105: not merged, after merging ticket/TASK-105 tests fail (exit 1); ticket/TASK-105 stays unmerged')).toBe(true);
    expect(out.code).toBe(1);
  }, 120_000);

  it('WSP-006/S7 Any other conflict refuses the merge and points to spec next', async () => {
    const fx = project();
    finish(fx, 'TASK-103', () => {
      replaceIn(fx, EXPORT, "join('\\n\\n')", "join('\\n---\\n')");
      write(fx, 'spec/index.md', `${read(fx, 'spec/index.md')}\nbranch line\n`);
    });
    onMain(fx, () => {
      replaceIn(fx, EXPORT, "join('\\n\\n')", "join('\\n\\n\\n')");
      write(fx, 'spec/index.md', `${read(fx, 'spec/index.md')}\nmain line\n`);
    });
    const before = head(fx);
    const branch = () => fx.git('rev-parse', 'ticket/TASK-103').stdout;
    const ticketFile = () => fx.git('show', 'ticket/TASK-103:tickets/TASK-103.md').stdout;
    const [tip, ticket] = [branch(), ticketFile()];
    const out = await fx.spec('', 'merge', 'TASK-103');
    expect(out.stdout).toBe(`TASK-103: not merged, merging ticket/TASK-103 conflicts in ${EXPORT}; run spec next TASK-103\n`);
    expect([branch(), ticketFile()]).toEqual([tip, ticket]);
    expect(head(fx)).toBe(before);
    expect(existsSync(join(fx.repo, '.git/MERGE_HEAD'))).toBe(false);
    expect(clean(fx)).toBe('');

    // But when the only conflict is in a feature file that merges by unit, the ticket merges.
    const units = project();
    const FEATURE = 'spec/modules/conversation/features/CNV-003-export-to-markdown.md';
    const add = (n: number) => () => {
      replaceIn(units, FEATURE, '## Rules', `### S${String(n)}: Export case ${String(n)}\nGiven a conversation\nWhen it is exported\nThen case ${String(n)} holds\n\n## Rules`);
    };
    finish(units, 'TASK-103', add(8));
    onMain(units, add(9));
    const merged = await units.spec('', 'merge', 'TASK-103');
    expect(merged.stdout.startsWith('TASK-103: merged ('), merged.stdout).toBe(true);
    expect(merged.code).toBe(0);
    const text = units.git('show', `HEAD:${FEATURE}`).stdout;
    expect(text.indexOf('### S8: Export case 8')).toBeGreaterThan(0);
    expect(text.indexOf('### S9: Export case 9')).toBeGreaterThan(text.indexOf('### S8: Export case 8'));
  }, 120_000);

  it('WSP-006/S9 A worktree with uncommitted changes stays', async () => {
    const { fx, tree } = await withWorktree((t) => { writeFileSync(join(t, 'notes.txt'), 'mine\n'); });
    const kept = `${tree} has uncommitted changes: notes.txt`;
    const out = await fx.spec('', 'merge', 'TASK-101');
    expect(existsSync(join(tree, 'notes.txt'))).toBe(true);
    expect(out.stdout).toBe(`TASK-101: merged (${short(fx)}), but its worktree was kept: ${kept}\n`);
    expect(out.code).toBe(0);
  }, 120_000);

  it('WSP-006/S9 The JSON form reports worktreeKept', async () => {
    const { fx, tree } = await withWorktree((t) => { writeFileSync(join(t, 'notes.txt'), 'mine\n'); });
    const out = await mergeJson(fx, 'TASK-101');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ ok: true, ticket: 'TASK-101', worktreeKept: `${tree} has uncommitted changes: notes.txt` });
  }, 120_000);

  const roleLine = (fx: Fx, role: string, mark: string) => { write(fx, `spec/roles/${role}.md`, `${read(fx, `spec/roles/${role}.md`).trimEnd()}\n\n${mark}\n`); };

  const rolesDiverge = (fx: Fx) => {
    finish(fx, 'TASK-107', () => { roleLine(fx, 'reviewer', 'REVIEWER-MARK'); });
    onMain(fx, () => { roleLine(fx, 'tester', 'TESTER-MARK'); });
  };

  it('WSP-006/S1 A done ticket merges (role prompt changes without compiling agents)', async () => {
    const fx = project({ tickets: [['TASK-107', 'Reword two roles']] });
    rolesDiverge(fx);
    const out = await asPerson(() => fx.spec('', 'merge', 'TASK-107'));
    expect(out.stdout).toBe(`TASK-107: merged (${short(fx)})\n`);
    expect(clean(fx)).toBe('');
    expect(fx.git('ls-tree', '-r', '--name-only', 'HEAD').stdout).not.toContain('.claude/agents/');
    const json = project({ tickets: [['TASK-107', 'Reword two roles']] });
    rolesDiverge(json);
    const result = (await asPerson(() => mergeJson(json, 'TASK-107')))[0];
    expect(result).toMatchObject({ ok: true, rebuilt: false });
    expect(result).not.toHaveProperty('agentsCompiled');
  }, 240_000);

  const SOURCE = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n';

  const BUNDLE = '.claude/skills/chat-spec/scripts/spec.cjs';

  /** A skill folder with a bundled CLI that the project's build (npm run build) writes from src/bundle-source.txt. */
  const withBundle = (dir: string) => {
    const pkg = join(dir, 'package.json');
    const cfg = JSON.parse(readFileSync(pkg, 'utf8')) as { scripts: Record<string, string> };
    cfg.scripts.build = 'node build-bundle.js';
    writeFileSync(pkg, `${JSON.stringify(cfg, null, 2)}\n`);
    writeFileSync(join(dir, '.gitignore'), 'node_modules\n');
    writeFileSync(
      join(dir, 'build-bundle.js'),
      `import { readFileSync, writeFileSync } from 'node:fs';\nconst src = readFileSync('src/bundle-source.txt', 'utf8');\nif (src.includes('BREAK')) {\n  console.error('src/app.ts:3 type error');\n  console.error('build failed');\n  process.exit(1);\n}\nwriteFileSync('${BUNDLE}', '// bundle of: ' + src);\n`,
    );
    writeFileSync(join(dir, 'src/bundle-source.txt'), SOURCE);
    mkdirSync(join(dir, '.claude/skills/chat-spec/scripts'), { recursive: true });
    writeFileSync(join(dir, '.claude/skills/chat-spec/scripts/spec'), '#!/bin/sh\nexec node "$(dirname "$0")/spec.cjs" "$@"\n');
    writeFileSync(join(dir, BUNDLE), `// bundle of: ${SOURCE}`);
  };

  const sourceDiverges = (fx: Fx, id: string) => {
    finish(fx, id, () => { replaceIn(fx, 'src/bundle-source.txt', 'one', 'ONE'); });
    onMain(fx, () => { replaceIn(fx, 'src/bundle-source.txt', 'seven', 'SEVEN'); });
  };

  const MERGED = '// bundle of: ONE\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n';

  it('WSP-006/S24 The bundled CLI is the afterMerge command\'s to rebuild', async () => {
    // Merge itself never runs the project's build: the bundle stays as the merge left it.
    const fx = project({ setup: withBundle, tickets: [['TASK-108', 'Change the source']] });
    sourceDiverges(fx, 'TASK-108');
    const out = await fx.spec('', 'merge', 'TASK-108');
    expect(out.stdout).toBe(`TASK-108: merged (${short(fx)})\n`);
    expect(read(fx, BUNDLE)).toBe(`// bundle of: ${SOURCE}`);
    expect(clean(fx)).toBe('');
    // With afterMerge running the build, the merged source's bundle is placed and committed.
    const after = project({ setup: withBundle, tickets: [['TASK-108', 'Change the source']], afterMerge: 'npm run build --silent' });
    sourceDiverges(after, 'TASK-108');
    const built = await after.spec('', 'merge', 'TASK-108');
    expect(built.stdout).toBe(`TASK-108: merged (${short(after)})\n`);
    expect(read(after, BUNDLE)).toBe(MERGED);
    expect(after.git('log', '-1', '--format=%s').stdout.trim()).toBe('TASK-108: after merge');
    expect(after.git('show', `HEAD:${BUNDLE}`).stdout).toBe(MERGED);
    expect(clean(after)).toBe('');
  }, 240_000);

  const bothChangeGenerated = (fx: Fx) => {
    finish(fx, 'TASK-109', () => {
      write(fx, '.claude/agents/reviewer.md', 'branch line\n');
      write(fx, BUNDLE, '// bundle of: branch\n');
    });
    onMain(fx, () => {
      write(fx, '.claude/agents/reviewer.md', 'main line\n');
      write(fx, BUNDLE, '// bundle of: main\n');
    });
  };

  it('WSP-006/S34 A legacy agent file is no longer treated as generated', async () => {
    const fx = project({ setup: withBundle, tickets: [['TASK-109', 'Refresh the generated files']] });
    bothChangeGenerated(fx);
    const before = head(fx);
    const out = await asPerson(() => fx.spec('', 'merge', 'TASK-109'));
    expect(out.stdout).toBe('TASK-109: not merged, merging ticket/TASK-109 conflicts in .claude/agents/reviewer.md; run spec next TASK-109\n');
    expect(head(fx)).toBe(before);
    expect(clean(fx)).toBe('');
    const json = project({ setup: withBundle, tickets: [['TASK-109', 'Refresh the generated files']] });
    bothChangeGenerated(json);
    const result = (await asPerson(() => mergeJson(json, 'TASK-109')))[0];
    expect(result?.ok).toBe(false);
    expect(String(result?.error)).toContain('.claude/agents/reviewer.md');
  }, 240_000);

  it('WSP-006/S19 afterMerge that changes nothing makes no commit', async () => {
    const after = afterMergeScript([]);
    const fx = project({ afterMerge: after.command, tickets: [['TASK-112', 'Ship the CLI']] });
    finish(fx, 'TASK-112');
    const out = await fx.spec('', 'merge', 'TASK-112');
    expect(runs(after.log)).toHaveLength(1);
    expect(fx.git('log', '-1', '--format=%s').stdout.trim()).toBe('Merge ticket/TASK-112: Ship the CLI');
    expect(out.stdout).toBe(`TASK-112: merged (${short(fx)})\n`);
  }, 120_000);

  it('WSP-006/S21 The text form of a failing afterMerge', async () => {
    const after = afterMergeScript(['echo build failed', 'exit 1']);
    const fx = project({ afterMerge: after.command, tickets: [['TASK-112', 'Ship the CLI']] });
    finish(fx, 'TASK-112');
    const out = await fx.spec('', 'merge', 'TASK-112');
    expect(out.stdout).toBe(`TASK-112: merged (${short(fx)}), but afterMerge failed: build failed\n`);
    expect(out.code).toBe(1);
  }, 120_000);

  it('WSP-006/S23 afterMerge does not run for a refused merge', async () => {
    const after = afterMergeScript(['echo ran']);
    const fx = project({ tests: 'fail', afterMerge: after.command, tickets: [['TASK-105', 'Break the export']] });
    finish(fx, 'TASK-105', () => { replaceIn(fx, EXPORT, "join('\\n\\n')", "join('\\n')"); });
    const out = await fx.spec('', 'merge', 'TASK-105');
    expect(out.stdout).toContain('TASK-105: not merged, after merging ticket/TASK-105 tests fail');
    expect(runs(after.log)).toEqual([]);
  }, 120_000);

  it('WSP-006/S27 A refused merge keeps what was changed in the checkout meanwhile', async () => {
    // Someone edits a file the merge does not touch while the merged result is tested.
    const fx = editingTests('TASK-204', 'Fail while a file is edited', 'src/state.ts');
    finish(fx, 'TASK-204', () => { write(fx, 'fail.mark', 'x\n'); });
    const before = head(fx);
    const out = await fx.spec('', 'merge', 'TASK-204');
    expect(out.stdout.startsWith('TASK-204: not merged, after merging ticket/TASK-204 tests fail (CNV-003/S1 Copy a message); ticket/TASK-204 stays unmerged')).toBe(true);
    expect(out.stdout.endsWith('; next: implementer\n')).toBe(true);
    expect(head(fx)).toBe(before);
    expect(fx.git('reflog', 'show', '--format=%gs', 'main').stdout).not.toContain('Merge ticket/');
    expect(read(fx, 'src/state.ts')).toContain('// edited while the tests ran');
    expect(clean(fx)).toBe(' M src/state.ts\n');
  }, 240_000);

  it('WSP-006/S33 A conflict in the pinned CLI is generated', async () => {
    const fx = project();
    const bundle = '.spec/bin/spec.cjs';
    fx.git('add', '-f', bundle);
    fx.git('commit', '-q', '-m', 'pin the CLI');
    finish(fx, 'TASK-103', () => { write(fx, bundle, 'ticket bundle\n'); });
    onMain(fx, () => { write(fx, bundle, 'main bundle\n'); });
    const out = await asPerson(() => fx.spec('', 'merge', 'TASK-103'));
    expect(out.code, out.stdout + out.stderr).toBe(0);
    expect(out.stdout).toContain('TASK-103: merged (');
    expect(out.stdout).toContain('generated files rebuilt');
    expect(read(fx, bundle)).toBe('ticket bundle\n');
    expect(clean(fx)).toBe('');
  }, 120_000);

  /** Runs the CLI as its own process; resolves when it ends. */
  const proc = (fx: Fx, ...args: string[]) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
      const child = trackChild(spawn(process.execPath, [join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'src/cli/main.ts'), ...args, '--root', join(fx.repo, 'spec')], { env: testGitEnv(), cwd: fx.repo, stdio: ['ignore', 'pipe', 'pipe'] }));
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c: Buffer) => (stdout += c.toString()));
      child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
      child.on('close', (code) => {
        done({ code, stdout, stderr });
      });
    });

  const until = async (ok: () => boolean, ms: number): Promise<boolean> => {
    const end = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > end) return false;
      await new Promise((r) => setTimeout(r, 25));
    }
    return true;
  };

  it('WSP-006/S29 A merge waits for an add of the same ticket before it removes the worktree', async () => {
    const barrier = join(scratch, String(nextRunNumber()));
    mkdirSync(barrier);
    const fx = project({ setup: (dir) => {
      const config = join(dir, 'spec/config.json');
      const cfg = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
      // The ticket add retries its failed setup; the separate merge candidate can set up.
      cfg.worktreeSetup = [
        'if [ "$(git branch --show-current)" != ticket/TASK-101 ]; then exit 0; fi',
        `if [ -e '${barrier}/hold' ]; then touch '${barrier}/in'; while [ ! -e '${barrier}/release' ]; do sleep 0.05; done; fi`,
        'echo "npm ERR! setup"',
        'exit 1',
      ].join('\n');
      writeFileSync(config, `${JSON.stringify(cfg, null, 2)}\n`);
    } });
    const tree = `${realpathSync(fx.repo)}.worktrees/TASK-101`;
    // The earlier add whose setup failed: the worktree exists and is marked; the ticket is done there.
    expect((await proc(fx, 'worktree', 'add', 'TASK-101')).code).toBe(1);
    expect(existsSync(failedMark(fx))).toBe(true);
    const file = join(tree, 'tickets/TASK-101.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^status: .*$/m, 'status: done'));
    git(tree, ['add', '-A']);
    git(tree, ['commit', '-q', '-m', 'TASK-101: done']);

    writeFileSync(join(barrier, 'hold'), '');
    const add = proc(fx, 'worktree', 'add', 'TASK-101');
    const lockWait = vi.spyOn(locks, 'waitForLock');
    let running: ReturnType<Fx['spec']> | undefined;
    try {
      expect(await until(() => existsSync(join(barrier, 'in')), 60_000)).toBe(true);
      expect(existsSync(ticketLock(fx))).toBe(true);

      let ended = false;
      running = fx.spec('', 'merge', 'TASK-101').then((out) => {
        ended = true;
        return out;
      });
      const attemptedCleanup = () => lockWait.mock.calls.some(([path]) => path === ticketLock(fx));
      expect(await until(() => ended || attemptedCleanup(), 60_000)).toBe(true);
      expect(attemptedCleanup()).toBe(true);
      expect(ended).toBe(false);
      expect(existsSync(tree)).toBe(true);
      expect(existsSync(failedMark(fx))).toBe(true);
      expect(existsSync(ticketLock(fx))).toBe(true);
      expect(existsSync(mergeLock(fx))).toBe(true);
    } finally {
      writeFileSync(join(barrier, 'release'), '');
      await Promise.all([add, running]);
      lockWait.mockRestore();
    }

    const a = await add;
    const m = await running;
    expect(a.code).toBe(1);
    expect(a.stderr).toMatch(/^worktreeSetup failed in /);
    expect(m.code, m.stderr).toBe(0);
    expect(m.stdout).toBe(`TASK-101: merged (${short(fx)})\n`);
    expect(existsSync(tree)).toBe(false);
    expect(existsSync(failedMark(fx))).toBe(false);
    expect(existsSync(ticketLock(fx))).toBe(false);
    expect(existsSync(mergeLock(fx))).toBe(false);
  }, 240_000);

  it("WSP-006/S8 afterMerge runs with merge.lock held and this merge's ticket lock already released", async () => {
    const probe = lockProbe();
    const { fx, tree } = await withWorktree(undefined, { afterMerge: probe.command });
    const out = await fx.spec('', 'merge', 'TASK-101');
    expect(out.stdout).toBe(`TASK-101: merged (${short(fx)})\n`);
    expect(out.code).toBe(0);
    expect(existsSync(tree)).toBe(false);
    expect(probe.seen()).toEqual([`${String(process.pid)} absent ${String(process.pid)}`]);
    expect(existsSync(ticketLock(fx))).toBe(false);
    expect(existsSync(mergeLock(fx))).toBe(false);
  }, 120_000);

  it("WSP-006/S2 A refused merge undoes without waiting on or changing another process's ticket lock", async () => {
    const { fx, tree } = await withWorktree(undefined, { tests: 'fail' });
    const holder = holdTicketLock(fx);
    const before = fx.git('rev-parse', 'HEAD').stdout;
    const treeHead = git(tree, ['rev-parse', 'HEAD']).stdout;
    const clock = waitClock(() => undefined);
    try {
      const out = await fx.spec('', 'merge', 'TASK-101');
      expect(out.stdout.startsWith('TASK-101: not merged, after merging ticket/TASK-101 tests fail (CNV-003/S1')).toBe(true);
      expect(out.code).toBe(1);
      // The merge-lock wait is the only reading of the clock: nothing waited for the ticket's lock.
      expect(clock.readings()).toBe(1);
    } finally {
      clock.stop();
      holder.kill();
    }
    expect(fx.git('rev-parse', 'HEAD').stdout).toBe(before);
    expect(clean(fx)).toBe('');
    expect(readFileSync(ticketLock(fx), 'utf8')).toBe(`${String(holder.pid)} held\n`);
    expect(readFileSync(failedMark(fx), 'utf8')).toBe('earlier-token\n');
    expect(readFileSync(recordFile(fx), 'utf8')).toBe('vendor-modules\n');
    expect(existsSync(tree)).toBe(true);
    expect(git(tree, ['rev-parse', 'HEAD']).stdout).toBe(treeHead);
    expect(existsSync(mergeLock(fx))).toBe(false);
  }, 120_000);

  it('WSP-006/S9 A dirty worktree whose setup failed keeps its edits and setup state', async () => {
    const fx = project({ setup: (dir) => {
      const config = join(dir, 'spec/config.json');
      const cfg = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
      cfg.worktreeSetup = 'if [ "$(git branch --show-current)" = ticket/TASK-101 ]; then echo "npm ERR! setup"; exit 1; fi';
      writeFileSync(config, `${JSON.stringify(cfg, null, 2)}\n`);
    } });
    const tree = `${realpathSync(fx.repo)}.worktrees/TASK-101`;
    expect((await fx.spec('', 'worktree', 'add', 'TASK-101')).code).toBe(1);
    const file = join(tree, 'tickets/TASK-101.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^status: .*$/m, 'status: done'));
    git(tree, ['add', '-A']);
    git(tree, ['commit', '-q', '-m', 'TASK-101: done']);
    writeFileSync(join(tree, 'src/state.ts'), `${readFileSync(join(tree, 'src/state.ts'), 'utf8')}// my edit\n`);
    writeFileSync(join(tree, 'notes.txt'), 'mine\n');
    // A setup record an earlier setup left (a failed setup writes none of its own).
    writeFileSync(recordFile(fx), 'vendor-modules\n');
    const failed = text(failedMark(fx));
    expect(failed).not.toBeNull();
    const status = git(tree, ['status', '--porcelain']).stdout;
    const edited = readFileSync(join(tree, 'src/state.ts'), 'utf8');

    const out = await fx.spec('', 'merge', 'TASK-101');
    expect(out.stdout).toBe(`TASK-101: merged (${short(fx)}), but its worktree was kept: ${tree} has uncommitted changes: notes.txt, src/state.ts\n`);
    expect(out.code).toBe(0);
    expect(fx.git('merge-base', '--is-ancestor', 'ticket/TASK-101', 'main').code).toBe(0);
    expect(existsSync(tree)).toBe(true);
    expect(readFileSync(join(tree, 'src/state.ts'), 'utf8')).toBe(edited);
    expect(readFileSync(join(tree, 'notes.txt'), 'utf8')).toBe('mine\n');
    expect(git(tree, ['status', '--porcelain']).stdout).toBe(status);
    expect(text(failedMark(fx))).toBe(failed);
    expect(text(recordFile(fx))).toBe('vendor-modules\n');
    expect(existsSync(ticketLock(fx))).toBe(false);
    expect(existsSync(mergeLock(fx))).toBe(false);
  }, 120_000);
});

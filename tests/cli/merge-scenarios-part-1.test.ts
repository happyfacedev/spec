import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { testGitEnv } from '../git-environment';
import {
  afterMergeScript, clean, common, counter, editingTests, EXPORT, finish, type Fx, head, markedTests,
  mergeJson, onMain, project, read, replaceIn, runs, scratch, setMergeTests, short, ticketLock, TITLE,
  withWorktree, write,
} from './merge-scenarios-fixture';
import { config, gitOk } from './stage-selection-fixture';

describe('WSP-006: merge a done ticket when the merged result passes', () => {
  it('WSP-006/S4 Lint errors on the merged result', async () => {
    const fx = project({ tickets: [['TASK-106', 'Spoil the spec']] });
    finish(fx, 'TASK-106', () => { replaceIn(fx, 'spec/modules/conversation/features/CNV-001-send-a-message.md', /\n---\n/, '\nrequires: [BET-001]\n---\n'); });
    const before = head(fx);
    const out = await fx.spec('', 'merge', 'TASK-106');
    expect(out.stdout).toBe('TASK-106: not merged, after merging ticket/TASK-106 the spec has lint errors; ticket/TASK-106 stays unmerged\n');
    expect(head(fx)).toBe(before);
    expect(clean(fx)).toBe('');
  }, 120_000);

  const bothChangeGeneratedAndIndex = (fx: Fx, generatedPath: string) => {
    finish(fx, 'TASK-103', () => {
      write(fx, 'spec/index.md', `${read(fx, 'spec/index.md')}\nbranch line\n`);
      write(fx, generatedPath, `branch generated: ${generatedPath}\n`);
    });
    onMain(fx, () => {
      write(fx, 'spec/index.md', `${read(fx, 'spec/index.md')}\nmain line\n`);
      write(fx, generatedPath, `main generated: ${generatedPath}\n`);
    });
  };

  it('WSP-006/S5 Only generated files conflict', async () => {
    const ordinary = project();
    finish(ordinary, 'TASK-103', () => { write(ordinary, 'plugin/notes.md', 'branch note\n'); });
    onMain(ordinary, () => { write(ordinary, 'plugin/notes.md', 'main note\n'); });
    const blocked = await ordinary.spec('', 'merge', 'TASK-103');
    expect(blocked.stdout).toBe('TASK-103: not merged, merging ticket/TASK-103 conflicts in plugin/notes.md; run spec next TASK-103\n');
    expect(clean(ordinary)).toBe('');

    const fx = project({ generatedGlobs: ['plugin/generated/**'] });
    bothChangeGeneratedAndIndex(fx, 'plugin/generated/app.js');
    const out = await fx.spec('', 'merge', 'TASK-103');
    expect(out.stdout).toBe(`TASK-103: merged (${short(fx)}, generated files rebuilt)\n`);
    expect(read(fx, 'spec/index.md')).not.toMatch(/^(branch|main) line$/m);
    expect(read(fx, 'plugin/generated/app.js')).toBe('branch generated: plugin/generated/app.js\n');
    expect(clean(fx)).toBe('');
    // spec/index.md is what spec build writes.
    expect((await fx.spec('', 'build')).code).toBe(0);
    expect(clean(fx)).toBe('');
    const json = project({ generatedGlobs: ['plugin/generated/**'] });
    bothChangeGeneratedAndIndex(json, 'plugin/generated/app.js');
    expect((await mergeJson(json, 'TASK-103'))[0]).toMatchObject({ ok: true, ticket: 'TASK-103', rebuilt: true });

    // FMT-002/R8: `generated` with globs and no command gives the same result as the old key.
    const noCommand = project({ generated: { globs: ['plugin/generated/**'] } });
    bothChangeGeneratedAndIndex(noCommand, 'plugin/generated/app.js');
    const taken = await noCommand.spec('', 'merge', 'TASK-103');
    expect(taken.stdout).toBe(`TASK-103: merged (${short(noCommand)}, generated files rebuilt)\n`);
    expect(taken.code).toBe(0);
    expect(read(noCommand, 'spec/index.md')).not.toMatch(/^(branch|main) line$/m);
    expect(read(noCommand, 'plugin/generated/app.js')).toBe('branch generated: plugin/generated/app.js\n');
    expect(clean(noCommand)).toBe('');
    expect((await noCommand.spec('', 'build')).code).toBe(0);
    expect(clean(noCommand)).toBe('');
    const noCommandJson = project({ generated: { globs: ['plugin/generated/**'] } });
    bothChangeGeneratedAndIndex(noCommandJson, 'plugin/generated/app.js');
    expect((await mergeJson(noCommandJson, 'TASK-103'))[0]).toMatchObject({ ok: true, ticket: 'TASK-103', rebuilt: true });

    // With a command, the file it names is rebuilt as WSP-009 says, and stdout is the same.
    const withCommand = project({ generated: { globs: ['src/generated/**'], command: "mkdir -p src/generated && printf 'rebuilt\\n' > src/generated/assets.ts" } });
    bothChangeGeneratedAndIndex(withCommand, 'src/generated/assets.ts');
    const rebuilt = await withCommand.spec('', 'merge', 'TASK-103');
    expect(rebuilt.stdout).toBe(`TASK-103: merged (${short(withCommand)}, generated files rebuilt)\n`);
    expect(read(withCommand, 'src/generated/assets.ts')).toBe('rebuilt\n');
    expect(read(withCommand, 'spec/index.md')).not.toMatch(/^(branch|main) line$/m);
    expect(clean(withCommand)).toBe('');

    // A project without `generated` still needs a person for the same file.
    const none = project();
    bothChangeGeneratedAndIndex(none, 'plugin/generated/app.js');
    const refused = await none.spec('', 'merge', 'TASK-103');
    expect(refused.stdout).toContain('conflicts in plugin/generated/app.js');
    expect(refused.code).toBe(1);
  }, 240_000);

  it('WSP-006/S6 The merged spec cannot be built', async () => {
    const fx = project();
    finish(fx, 'TASK-103', () => {
      write(fx, 'spec/index.md', `${read(fx, 'spec/index.md')}\nbranch line\n`);
      write(fx, 'spec/stray.md', '# Stray\n');
    });
    onMain(fx, () => { write(fx, 'spec/index.md', `${read(fx, 'spec/index.md')}\nmain line\n`); });
    const before = head(fx);
    const out = await fx.spec('', 'merge', 'TASK-103');
    expect(out.stdout.startsWith('TASK-103: not merged, the merged spec does not build: ')).toBe(true);
    expect(head(fx)).toBe(before);
    expect(clean(fx)).toBe('');
  }, 120_000);

  it("WSP-006/S8 The merged ticket's worktree is removed", async () => {
    const { fx, tree } = await withWorktree();
    const out = await fx.spec('', 'merge', 'TASK-101');
    expect(out.code).toBe(0);
    expect(existsSync(tree)).toBe(false);
    expect(fx.git('rev-parse', '--verify', 'refs/heads/ticket/TASK-101').code).toBe(0);
  }, 120_000);

  const blocked = (fx: Fx) => { onMain(fx, () => { write(
        fx,
        'tickets/TASK-102.md',
        read(fx, 'tickets/TASK-102.md')
          .replace(/^status: .*$/m, 'status: blocked')
          .replace(/^stage: .*$/m, 'stage: implementer')
          .replace(/^questions: \[\]$/m, 'questions:\n  - id: Q1\n    kind: blocker\n    text: meta has no key for it\n    default: null\n    cites: [conversation.Message.meta]\n    answer: null\n    raised_by: implementer'),
      ); },
    ); };

  it('WSP-006/S10 Several tickets, in order', async () => {
    const gate = join(scratch, 'several-tickets-gate');
    const fx = project({ setup(dir) { setMergeTests(dir, markedTests(`git rev-parse HEAD >> '${gate}'`)); } });
    finish(fx, 'TASK-101');
    finish(fx, 'TASK-103');
    blocked(fx);
    const out = await fx.spec('', 'merge', 'TASK-101', 'TASK-102', 'TASK-103');
    expect(out.stdout.split('\n')).toEqual([
      expect.stringMatching(/^TASK-101: merged \(.+\)$/) as string,
      'TASK-102: not merged, TASK-102 is blocked, not done',
      expect.stringMatching(/^TASK-103: merged \(.+\)$/) as string,
      '',
    ]);
    expect(fx.git('log', '--first-parent', '--format=%s', '-2').stdout.trim().split('\n')).toEqual(['Merge ticket/TASK-103: Simplify the fallback code', 'Merge ticket/TASK-101: Extract provider selection into its own module']);
    expect(out.code).toBe(1);
    expect(runs(gate), 'the two done tickets share the gate on their combined result').toEqual([head(fx)]);
  }, 240_000);

  it('WSP-006/S11 The JSON form', async () => {
    const fx = project();
    finish(fx, 'TASK-101');
    blocked(fx);
    const out = await mergeJson(fx, 'TASK-101', 'TASK-102');
    expect(out).toEqual([
      { ok: true, ticket: 'TASK-101', commit: short(fx), rebuilt: false },
      { ok: false, ticket: 'TASK-102', error: 'TASK-102 is blocked, not done' },
    ]);
  }, 240_000);

  it('WSP-006/S16 Verified flaky tests do not refuse a merge', async () => {
    for (const [testTitle, jsonMode] of [[TITLE, false], [TITLE + '\r\x1b\x7f\x9b', false], [TITLE + '\r\x1b\x7f\x9b', true]] as const) {
      const selected = join(scratch, 'flaky-stage-command-ran');
      const fx = project({ tests: 'flaky', testTitle, tickets: [['TASK-111', 'Copy things']], setup(dir) {
        config(dir, (cfg) => { cfg.stageTestCommand = `touch '${selected}'; printf x > {report}`; });
      } });
      const gate = join(scratch, String(counter));
      finish(fx, 'TASK-111');
      const before = head(fx);
      const ticket = gitOk(fx, 'show', 'ticket/TASK-111:tickets/TASK-111.md');
      const out = await fx.spec('', 'merge', 'TASK-111', ...(jsonMode ? ['--format', 'json'] : []));
      expect(out.code, out.stdout + out.stderr).toBe(0);
      if (jsonMode) expect(JSON.parse(out.stdout)).toMatchObject([{ ticket: 'TASK-111', ok: true }]);
      else expect(out.stdout).toBe(`TASK-111: merged (${gitOk(fx, 'rev-parse', '--short', 'HEAD')})\n`);
      const notices = out.stderr.split('\n').filter((line) => line.startsWith('flaky: '));
      expect(notices).toEqual([testTitle === TITLE
        ? `flaky: ${TITLE} failed, then passed on the rerun`
        : expect.stringMatching(/^flaky: CNV-003\/S1 Copy a message(?:\\r|\\x0d|\\u000d|\\u\{d\})(?:\\x1b|\\u001b|\\u\{1b\})(?:\\x7f|\\u007f|\\u\{7f\})(?:\\x9b|\\u009b|\\u\{9b\}) failed, then passed on the rerun$/i)]);
      expect(existsSync(selected)).toBe(false);
      expect(head(fx)).not.toBe(before);
      expect(readFileSync(join(gate, 'checked'), 'utf8').trim().split('\n')).toEqual([head(fx), head(fx)]);
      expect(gitOk(fx, 'show', 'main:tickets/TASK-111.md')).toBe(ticket);
      expect(existsSync(join(fx.repo, '.git/spec/test-runs/TASK-111.json'))).toBe(false);
      expect(gitOk(fx, 'for-each-ref', '--format=%(refname)', 'refs/spec/merge')).toBe('');
      expect(clean(fx)).toBe('');
    }
    const mismatched = project({ tests: 'mismatch', tickets: [['TASK-111', 'Copy things']] });
    finish(mismatched, 'TASK-111');
    const before = head(mismatched);
    const out = await mismatched.spec('', 'merge', 'TASK-111');
    expect(out.code).toBe(1);
    expect(out.stdout).toContain(`after merging ticket/TASK-111 tests fail (${TITLE}); ticket/TASK-111 stays unmerged`);
    expect(out.stderr).not.toContain('flaky:');
    expect(head(mismatched)).toBe(before);
  }, 120_000);

  it('WSP-006/S18 afterMerge runs after a merge and its changes are committed', async () => {
    const gate = join(scratch, 'after-merge-gate-commit');
    const gateCwd = join(scratch, 'after-merge-gate-cwd');
    const builtFrom = join(scratch, 'after-merge-build-commit');
    const after = afterMergeScript([`git rev-parse HEAD > '${builtFrom}'`, 'mkdir -p dist tools', 'echo built > dist/spec.cjs']);
    const fx = project({
      afterMerge: 'npm run build && cp dist/spec.cjs tools/spec.cjs',
      generatedGlobs: ['tools/spec.cjs'], tickets: [['TASK-112', 'Ship the CLI']],
      setup(dir) {
        const manifest = join(dir, 'package.json');
        const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as { scripts: Record<string, string> };
        pkg.scripts.build = after.command;
        writeFileSync(manifest, JSON.stringify(pkg) + '\n');
        const ignore = join(dir, '.gitignore');
        writeFileSync(ignore, readFileSync(ignore, 'utf8').trimEnd() + '\ndist/\n');
        setMergeTests(dir, markedTests(`git rev-parse HEAD >> '${gate}'; pwd -P >> '${gateCwd}'`));
      },
    });
    finish(fx, 'TASK-112');
    const out = await fx.spec('', 'merge', 'TASK-112');
    const candidate = fx.git('rev-parse', 'HEAD^1').stdout.trim();
    expect(runs(gate)).toEqual([candidate]);
    expect(runs(builtFrom)).toEqual([candidate]);
    expect(runs(gateCwd)).toEqual([`${realpathSync(fx.repo)}.worktrees/.spec-merge-TASK-112-${process.pid}`]);
    expect(runs(after.log)).toEqual([`${realpathSync(fx.repo)} main`]);
    expect(fx.git('log', '-1', '--format=%s').stdout.trim()).toBe('TASK-112: after merge');
    expect(fx.git('log', '-1', '--format=%B').stdout).toContain('Spec-Ticket: TASK-112');
    expect(fx.git('log', '-2', '--format=%s').stdout.split('\n')[1]).toBe('Merge ticket/TASK-112: Ship the CLI');
    expect(fx.git('show', 'HEAD:tools/spec.cjs').stdout).toBe('built\n');
    expect(out.stdout).toBe(`TASK-112: merged (${short(fx)})\n`);
    expect(out.code).toBe(0);
  }, 120_000);

  it('WSP-006/S20 A failing afterMerge leaves the merge in place', async () => {
    const after = afterMergeScript(['echo build a', 'echo build b', 'echo build c', 'echo build d', 'exit 1']);
    const fx = project({ afterMerge: after.command, tickets: [['TASK-112', 'Ship the CLI'], ['TASK-113', 'Ship more']] });
    finish(fx, 'TASK-112');
    finish(fx, 'TASK-113');
    const out = await fx.spec('', 'merge', 'TASK-112', 'TASK-113', '--format', 'json');
    const list = JSON.parse(out.stdout) as Record<string, unknown>[];
    expect(fx.git('merge-base', '--is-ancestor', 'ticket/TASK-112', 'main').code).toBe(0);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ ok: true, ticket: 'TASK-112', rebuilt: false, afterMergeError: 'afterMerge failed: build b | build c | build d' });
    expect(list[0]?.commit).toEqual(expect.any(String));
    expect(list[1]).toMatchObject({ ok: true, ticket: 'TASK-113' });
    expect(out.code).toBe(1);
  }, 240_000);

  it('WSP-006/S28 A refused merge preserves an edit to a path the candidate changes', async () => {
    const fx = editingTests('TASK-205', 'Fail while the export is edited', EXPORT, false);
    const original = read(fx, EXPORT);
    finish(fx, 'TASK-205', () => {
      write(fx, 'fail.mark', 'x\n');
      replaceIn(fx, EXPORT, "join('\\n\\n')", "join('\\n\\n\\n')");
    });
    const before = head(fx);
    const out = await fx.spec('', 'merge', 'TASK-205');
    expect(out.stdout.startsWith('TASK-205: not merged, after merging ticket/TASK-205 tests fail (')).toBe(true);
    expect(out.stdout).toContain('; ticket/TASK-205 stays unmerged');
    expect(head(fx)).toBe(before);
    expect(read(fx, EXPORT)).toBe(original + '// edited while the tests ran\n');
    expect(clean(fx)).toBe(` M ${EXPORT}\n`);
    expect(out.code).toBe(1);
  }, 240_000);

  it('WSP-006/S32 A ticket lock left by a process that has ended', async () => {
    const { fx, tree } = await withWorktree();
    const gone = spawn('true', [], { env: testGitEnv(), stdio: 'ignore' });
    await new Promise((done) => gone.on('close', done));
    mkdirSync(common(fx), { recursive: true });
    writeFileSync(ticketLock(fx), `${String(gone.pid)} left\n`);
    const out = await fx.spec('', 'merge', 'TASK-101');
    expect(out.code, out.stderr).toBe(0);
    expect(out.stdout).toBe(`TASK-101: merged (${short(fx)})\n`);
    expect(existsSync(tree)).toBe(false);
    expect(existsSync(ticketLock(fx))).toBe(false);
  }, 120_000);
});

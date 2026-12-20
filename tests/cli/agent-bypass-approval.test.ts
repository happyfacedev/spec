// INS-025 and INS-015/S13: an agent opens a bypass only by consuming a person's one-use approval.
// Every repository is a temp copy; the CLI runs in-process with a simulated terminal
// (tests/person-terminal-helpers.ts), or as the pinned CLI where two requests must really race.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli/run';
import { BYPASS_LOG } from '../../src/io/bypass-log';
import { gitFixture, tempDir, trackChild } from '../helpers';
import { testGitEnv } from '../git-environment';
import { personEnv, withTerminal } from '../person-terminal-helpers';

const APPROVED = 'bypass approval available for one use within one hour\n';
const NEEDS_APPROVAL = 'ask the person to run `.spec/bin/spec bypass --approve` from their own terminal in the primary checkout\n';
const AGENT_CANNOT_APPROVE = 'spec bypass --approve requires a person-controlled terminal outside the agent session\n';
const PERSON_ONLY = 'project policy is person-only; agents cannot open a bypass\n';
const ALREADY_ACTIVE = 'a bypass is already active; use spec bypass --status or --cancel first\n';
const STATE = '.git/spec-bypass.json';
const SOME_ID: unknown = expect.any(String);
const T0 = '2026-12-20T10:00:00.000Z';
const at = (base: string, ms: number) => new Date(Date.parse(base) + ms).toISOString();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

type Terminal = { stdin: boolean; stderr: boolean };
const TERMINAL: Terminal = { stdin: true, stderr: true };
const CLAUDE = { CLAUDECODE: '1' };

interface CallOptions { cwd?: string; root?: string; now?: string; terminal?: Terminal; env?: NodeJS.ProcessEnv }

/** One in-process CLI call from `cwd` (default the repository), with its stderr channel captured. */
async function cli(repo: string, argv: string[], options: CallOptions = {}) {
  const cwd = options.cwd ?? repo;
  let stderr = '';
  const now = options.now;
  const out = await withTerminal(options.terminal ?? TERMINAL, () => run({
    argv: [...argv, '--root', options.root ?? join(cwd, 'spec')],
    env: options.env ?? personEnv(),
    cwd,
    scriptPath: join(repo, '.spec/bin/spec'),
    stdin: () => Promise.resolve(''),
    stderr: (text) => { stderr += text; },
    ...(now === undefined ? {} : { now: () => now }),
  }));
  return { code: out.code, stdout: out.stdout, stderr: stderr + out.stderr };
}

/** The person at their own interactive terminal, with no agent marker. */
const person = (repo: string, argv: string[], options: Omit<CallOptions, 'env' | 'terminal'> = {}) => cli(repo, argv, options);
/** An agent: an agent marker set, even when its streams look like a terminal (INS-025/R4). */
const agent = (repo: string, argv: string[], options: Omit<CallOptions, 'env'> = {}, marker: Record<string, string> = CLAUDE) =>
  cli(repo, argv, { ...options, env: { ...personEnv(), ...marker } });

const approve = async (repo: string, options: Omit<CallOptions, 'env' | 'terminal'> = {}) => {
  const out = await person(repo, ['bypass', '--approve'], options);
  expect(out, 'person approval').toEqual({ code: 0, stdout: APPROVED, stderr: '' });
};

const g = (cwd: string, ...args: string[]) => {
  const out = spawnSync('git', args, { cwd, env: testGitEnv(), encoding: 'utf8' });
  expect(out.status, `git ${args.join(' ')}: ${out.stderr}`).toBe(0);
  return out.stdout.trim();
};

interface Who { user: string; agent: string | null; approvedByPerson: boolean; approvalId?: string }
const state = (repo: string) => JSON.parse(readFileSync(join(repo, STATE), 'utf8')) as { id: string; reason: string; who: Who };

/** A copied fixture repository; `hooks` runs `spec init` so commits go through the Git hooks. */
async function project(name: string, options: { hooks?: boolean; policy?: 'person' } = {}) {
  const fx = gitFixture(`spec-ins025-${name}`, options.policy === undefined ? {} : {
    setup: (dir) => {
      const file = join(dir, 'spec/config.json');
      const config = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      config.enforce = { ...(config.enforce as object | undefined), bypass: options.policy };
      writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
    },
  });
  if (options.hooks === true) {
    const installed = await person(fx.repo, ['init', '.', '--name', 'chat']);
    expect(installed.code, installed.stdout + installed.stderr).toBe(0);
    expect(readFileSync(join(fx.repo, '.git/hooks/pre-commit'), 'utf8')).toContain('# spec-managed-hook v1');
    // Commit the setup so later governed commits stage only the change under test.
    g(fx.repo, 'add', '-A');
    g(fx.repo, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '--no-verify', '-m', 'spec setup');
  }
  return fx;
}

/** Text files under the repository's Git directory, other than objects, logs, hooks and the index. */
function gitDirFiles(repo: string): Map<string, string> {
  const root = join(repo, '.git');
  const files = new Map<string, string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const rel = relative(root, path);
      if (['objects', 'logs', 'hooks', 'index'].includes(rel)) continue;
      const info = statSync(path);
      if (info.isDirectory()) walk(path);
      else if (info.size < 256 * 1024) files.set(rel, readFileSync(path, 'utf8'));
    }
  };
  walk(root);
  return files;
}
const changedFiles = (before: Map<string, string>, after: Map<string, string>) =>
  [...after.keys()].filter((path) => before.get(path) !== after.get(path)).sort();

/** Asserts a refusal that opened no bypass and appended nothing to the audit log. */
function expectNeedsApproval(repo: string, out: { code: number; stdout: string; stderr: string }) {
  expect(out).toEqual({ code: 1, stdout: '', stderr: NEEDS_APPROVAL });
  expect(existsSync(join(repo, STATE))).toBe(false);
  expect(existsSync(join(repo, BYPASS_LOG))).toBe(false);
}

/** Commits a new governed source file through the installed hooks and returns the bypass trailer. */
function commitGoverned(repo: string, name: string) {
  const path = `src/${name}.ts`;
  writeFileSync(join(repo, path), `export const ${name.replaceAll('-', '_')} = true;\n`);
  g(repo, 'add', '--', path);
  const committed = spawnSync('git', ['commit', '-q', '-m', `governed ${name}`], { cwd: repo, env: testGitEnv(), encoding: 'utf8' });
  expect(committed.status, committed.stdout + committed.stderr).toBe(0);
  return g(repo, 'log', '-1', '--format=%(trailers:key=Spec-Bypass,valueonly)');
}

const lastAuditRecord = (repo: string) => {
  const lines = g(repo, 'show', `HEAD:${BYPASS_LOG}`).split('\n').filter(Boolean);
  return JSON.parse(lines.at(-1) ?? '{}') as { id: string; who: Who };
};

describe('INS-025 approve an agent\'s bypass from a person\'s terminal', () => {
  it('INS-025/S1 A person issues one approval from the primary checkout', async () => {
    const fx = await project('s1');
    const commonDir = g(fx.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir');
    const approvalDir = join(commonDir, 'spec', 'bypass-approvals');
    await approve(fx.repo);
    const files = readdirSync(approvalDir);
    expect(files).toHaveLength(1);
    const [filename = ''] = files;
    expect(filename).toMatch(/^.+\.json$/);
    const approvalPath = join(approvalDir, filename);
    const readApprovalId = () => (JSON.parse(readFileSync(approvalPath, 'utf8')) as { id: string }).id;
    expect(existsSync(join(fx.repo, STATE)), 'no bypass opens').toBe(false);
    expect(existsSync(join(fx.repo, BYPASS_LOG)), 'nothing is appended to the audit log').toBe(false);
    expect((await person(fx.repo, ['bypass', '--status'])).stdout).toBe('no active bypass\n');

    // Each way of selecting the same checkout replaces the pending approval instead of adding one.
    const link = join(tempDir('spec-ins025-s1-link-'), 'link');
    symlinkSync(fx.repo, link);
    const aliases: [string, CallOptions][] = [
      ['absolute --root', { root: join(fx.repo, 'spec') }],
      ['relative --root', { root: 'spec' }],
      ['symlink', { cwd: link, root: join(link, 'spec') }],
    ];
    const caseAlias = join(dirname(fx.repo), basename(fx.repo).toUpperCase());
    if (caseAlias !== fx.repo && existsSync(caseAlias)) aliases.push(['case alias', { cwd: caseAlias, root: join(caseAlias, 'spec') }]);
    for (const [index, [label, options]] of aliases.entries()) {
      if (index > 0) await approve(fx.repo);
      const firstId = readApprovalId();
      await approve(fx.repo, options);
      expect(readdirSync(approvalDir), label).toEqual([filename]);
      const replacementId = readApprovalId();
      expect(replacementId, label).not.toBe(firstId);
      const opened = await agent(fx.repo, ['bypass', `opened after ${label}`]);
      expect(opened.code, `${label}: ${opened.stderr}`).toBe(0);
      const approvalId = state(fx.repo).who.approvalId ?? '';
      expect(approvalId, label).not.toBe('');
      expect(approvalId, label).toBe(replacementId);
      expect((await person(fx.repo, ['bypass', '--cancel'])).code).toBe(0);
      expectNeedsApproval(fx.repo, await agent(fx.repo, ['bypass', `second use after ${label}`]));
    }
  });

  it('INS-025/S2 One approval opens at most one bypass', async () => {
    const fx = await project('s2', { hooks: true });
    await approve(fx.repo);
    const race = (reason: string) => new Promise<{ code: number | null; stdout: string; stderr: string; reason: string }>((done) => {
      const child = trackChild(spawn(join(fx.repo, '.spec/bin/spec'), ['bypass', reason], {
        cwd: fx.repo, env: testGitEnv({ ...personEnv(), ...CLAUDE }), stdio: ['ignore', 'pipe', 'pipe'],
      }));
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
      child.once('close', (code) => { done({ code, stdout, stderr, reason }); });
    });
    const results = await Promise.all([race('first racing agent'), race('second racing agent')]);
    expect(results.map((r) => r.code).sort()).toEqual([0, 1]);
    const winner = results.find((r) => r.code === 0);
    const opened = state(fx.repo);
    expect(opened.reason).toBe(winner?.reason);
    expect(opened.who.approvalId).toEqual(expect.any(String));
    expect(existsSync(join(fx.repo, BYPASS_LOG))).toBe(false);

    // Used: the bypass's one commit does not give its approval back.
    expect(commitGoverned(fx.repo, 'ins025-used')).toBe(opened.id);
    expect(await agent(fx.repo, ['bypass', 'after use'])).toEqual({ code: 1, stdout: '', stderr: NEEDS_APPROVAL });

    // Cancelled: neither does cancelling it.
    await approve(fx.repo);
    expect((await agent(fx.repo, ['bypass', 'to be cancelled'])).code).toBe(0);
    expect((await person(fx.repo, ['bypass', '--cancel'])).code).toBe(0);
    expect(await agent(fx.repo, ['bypass', 'after cancel'])).toEqual({ code: 1, stdout: '', stderr: NEEDS_APPROVAL });

    // Expired: nor does its expiry.
    await approve(fx.repo, { now: T0 });
    expect((await agent(fx.repo, ['bypass', 'to expire'], { now: at(T0, MINUTE) })).code).toBe(0);
    expect(await agent(fx.repo, ['bypass', 'after expiry'], { now: at(T0, MINUTE + HOUR + MINUTE) }))
      .toEqual({ code: 1, stdout: '', stderr: NEEDS_APPROVAL });

    // Until the person issues a new approval.
    await approve(fx.repo, { now: at(T0, 2 * HOUR) });
    expect((await agent(fx.repo, ['bypass', 'after new approval'], { now: at(T0, 2 * HOUR + MINUTE) })).code).toBe(0);
  });

  it('INS-025/S3 Missing, expired or unverifiable approval gives the person the command to run', async () => {
    // No approval, with and without the legacy flag.
    const missing = await project('s3-missing');
    expectNeedsApproval(missing.repo, await agent(missing.repo, ['bypass', 'no approval']));
    expectNeedsApproval(missing.repo, await agent(missing.repo, ['bypass', '--approved-by-person', 'no approval']));

    // An approval at least one hour old; one just younger still opens.
    const aged = await project('s3-expired');
    await approve(aged.repo, { now: T0 });
    expect((await agent(aged.repo, ['bypass', 'young approval'], { now: at(T0, HOUR - 1) })).code).toBe(0);
    expect((await person(aged.repo, ['bypass', '--cancel'])).code).toBe(0);
    await approve(aged.repo, { now: at(T0, 2 * HOUR) });
    expectNeedsApproval(aged.repo, await agent(aged.repo, ['bypass', 'old approval'], { now: at(T0, 3 * HOUR) }));
    expectNeedsApproval(aged.repo, await agent(aged.repo, ['bypass', '--approved-by-person', 'old approval'], { now: at(T0, 3 * HOUR) }));

    // A malformed approval.
    const malformed = await project('s3-malformed');
    const before = gitDirFiles(malformed.repo);
    await approve(malformed.repo);
    const recorded = changedFiles(before, gitDirFiles(malformed.repo));
    expect(recorded.length).toBeGreaterThan(0);
    for (const path of recorded) writeFileSync(join(malformed.repo, '.git', path), 'not an approval\n');
    expectNeedsApproval(malformed.repo, await agent(malformed.repo, ['bypass', 'malformed approval']));
    expectNeedsApproval(malformed.repo, await agent(malformed.repo, ['bypass', '--approved-by-person', 'malformed approval']));

    // An approval copied from another repository's project.
    const source = await project('s3-source');
    const target = await project('s3-target');
    const sourceBefore = gitDirFiles(source.repo);
    await approve(source.repo);
    for (const path of changedFiles(sourceBefore, gitDirFiles(source.repo))) {
      mkdirSync(dirname(join(target.repo, '.git', path)), { recursive: true });
      cpSync(join(source.repo, '.git', path), join(target.repo, '.git', path));
    }
    expectNeedsApproval(target.repo, await agent(target.repo, ['bypass', 'copied approval']));
    expectNeedsApproval(target.repo, await agent(target.repo, ['bypass', '--approved-by-person', 'copied approval']));

    // An approval for another project in the same repository.
    const shared = gitFixture('spec-ins025-s3-shared');
    const parent = tempDir('spec-ins025-s3-parent-');
    g(parent, 'init', '-q', '-b', 'main');
    g(parent, 'config', 'user.name', 'test');
    g(parent, 'config', 'user.email', 'test@example.com');
    for (const name of ['first', 'second']) {
      cpSync(shared.repo, join(parent, 'packages', name), { recursive: true, filter: (path) => !path.includes('/.git') });
    }
    g(parent, 'add', '-A');
    g(parent, 'commit', '-q', '-m', 'two projects');
    const first = join(parent, 'packages/first');
    const second = join(parent, 'packages/second');
    await approve(parent, { cwd: first });
    expectNeedsApproval(parent, await agent(parent, ['bypass', 'other project'], { cwd: second }));
    expectNeedsApproval(parent, await agent(parent, ['bypass', '--approved-by-person', 'other project'], { cwd: second }));
    // The refusals left the first project's approval for its own agent.
    expect((await agent(parent, ['bypass', 'own project'], { cwd: first })).code).toBe(0);
  });

  it('INS-025/S4 An agent cannot issue approval', async () => {
    const fx = await project('s4');
    await approve(fx.repo, { now: T0 });
    const pending = gitDirFiles(fx.repo);
    const markers: Record<string, string>[] = [
      { ASTRO_HOOK: 'PreToolUse' }, { ASTRO_RUN_ID: 'run-1' }, { CLAUDECODE: '1' }, { CLAUDE_CODE_ENTRYPOINT: 'cli' },
    ];
    for (const marker of markers) {
      expect(await agent(fx.repo, ['bypass', '--approve'], { now: at(T0, MINUTE) }, marker), JSON.stringify(marker))
        .toEqual({ code: 1, stdout: '', stderr: AGENT_CANNOT_APPROVE });
    }
    // No agent marker, but standard input or standard error is not a terminal.
    for (const terminal of [{ stdin: false, stderr: true }, { stdin: true, stderr: false }, { stdin: false, stderr: false }]) {
      expect(await cli(fx.repo, ['bypass', '--approve'], { terminal, now: at(T0, MINUTE) }), JSON.stringify(terminal))
        .toEqual({ code: 1, stdout: '', stderr: AGENT_CANNOT_APPROVE });
    }
    expect(gitDirFiles(fx.repo), 'approval and bypass state are as they were').toEqual(pending);
    // The person's earlier approval is still the live one.
    const opened = await agent(fx.repo, ['bypass', 'uses the person approval'], { now: at(T0, 2 * MINUTE) });
    expect(opened.code, opened.stderr).toBe(0);
    expect(state(fx.repo).who).toMatchObject({ agent: 'Claude Code', approvalId: SOME_ID });

    // A non-interactive opening is an agent request with "non-interactive" as its harness.
    const quiet = await project('s4-non-interactive');
    const nonInteractive = { stdin: false, stderr: true };
    expectNeedsApproval(quiet.repo, await cli(quiet.repo, ['bypass', 'no terminal'], { terminal: nonInteractive }));
    await approve(quiet.repo);
    const viaApproval = await cli(quiet.repo, ['bypass', 'no terminal'], { terminal: { stdin: true, stderr: false } });
    expect(viaApproval.code, viaApproval.stderr).toBe(0);
    expect(state(quiet.repo).who).toMatchObject({ agent: 'non-interactive', approvedByPerson: true, approvalId: SOME_ID });

    const strict = await project('s4-person-policy', { policy: 'person' });
    await approve(strict.repo);
    const refused = await cli(strict.repo, ['bypass', 'no terminal'], { terminal: nonInteractive });
    expect(refused).toEqual({ code: 1, stdout: '', stderr: PERSON_ONLY });
    expect(existsSync(join(strict.repo, STATE))).toBe(false);

    // A person in a ticket worktree is sent to the primary checkout.
    const tree = join(tempDir('spec-ins025-s4-tree-'), 'tree');
    g(quiet.repo, 'worktree', 'add', '-q', '-b', 'ticket/TASK-025', tree, 'HEAD');
    expect((await person(quiet.repo, ['bypass', '--cancel'])).code).toBe(0);
    const beforeTree = gitDirFiles(quiet.repo);
    const fromTree = await person(quiet.repo, ['bypass', '--approve'], { cwd: tree });
    expect(fromTree.code).toBe(1);
    expect(fromTree.stderr).toMatch(/primary checkout/);
    expect(fromTree.stdout).not.toContain('bypass approval available');
    expect(changedFiles(beforeTree, gitDirFiles(quiet.repo)).filter((path) => !path.startsWith('worktrees/'))).toEqual([]);
    expectNeedsApproval(quiet.repo, await agent(quiet.repo, ['bypass', 'nothing was issued']));
  });

  for (const policy of ['default', 'person'] as const) {
    it(`INS-025/S5 A person still opens a bypass directly (${policy} policy)`, async () => {
      const fx = await project(`s5-${policy}`, { hooks: true, ...(policy === 'person' ? { policy } : {}) });
      await approve(fx.repo);
      const opened = await person(fx.repo, ['bypass', 'person opens directly']);
      expect(opened.code, opened.stderr).toBe(0);
      const direct = state(fx.repo);
      expect(direct.who).toMatchObject({ user: 'test', agent: null, approvedByPerson: true });
      expect(direct.who).not.toHaveProperty('approvalId');

      const busy = gitDirFiles(fx.repo);
      expect(await agent(fx.repo, ['bypass', 'agent while active'])).toEqual({ code: 1, stdout: '', stderr: ALREADY_ACTIVE });
      expect(gitDirFiles(fx.repo), 'the pending approval stays available').toEqual(busy);

      expect(commitGoverned(fx.repo, `ins025-direct-${policy}`)).toBe(direct.id);
      const record = lastAuditRecord(fx.repo);
      expect(record.id).toBe(direct.id);
      expect(record.who).toMatchObject({ user: 'test', agent: null, approvedByPerson: true });
      expect(record.who).not.toHaveProperty('approvalId');

      if (policy === 'default') {
        // The approval issued before the direct opening is still there for one agent.
        const later = await agent(fx.repo, ['bypass', 'agent after the person']);
        expect(later.code, later.stderr).toBe(0);
        expect(state(fx.repo).who.approvalId).toEqual(expect.any(String));
      }
    });
  }

  it('INS-025/S6 Upgrade keeps historical audit evidence', async () => {
    const write = (repo: string, who: Who, reason: string) => {
      const now = Date.now();
      const id = `BYPASS-${'0123456789abcdef'.repeat(2)}`;
      writeFileSync(join(repo, STATE), `${JSON.stringify({
        id, reason, createdAt: new Date(now - MINUTE).toISOString(), expiresAt: new Date(now - MINUTE + HOUR).toISOString(),
        who, openedByPerson: who.agent === null,
      }, null, 2)}\n`);
      return id;
    };
    // A legacy agent bypass opened by the flag alone authorizes nothing.
    const legacy = await project('s6-legacy-agent', { hooks: true });
    write(legacy.repo, { user: 'test', agent: 'Claude Code', approvedByPerson: true }, 'legacy agent flag');
    expect((await person(legacy.repo, ['bypass', '--status'])).stdout).toBe('no active bypass\n');
    writeFileSync(join(legacy.repo, 'src/legacy.ts'), 'export const legacy = true;\n');
    g(legacy.repo, 'add', '--', 'src/legacy.ts');
    const refused = spawnSync('git', ['commit', '-q', '-m', 'legacy agent bypass'], { cwd: legacy.repo, env: testGitEnv(), encoding: 'utf8' });
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain('spec refused this base-branch commit');

    // A person-opened legacy bypass keeps its window, and its record without an approval ID verifies.
    const kept = await project('s6-legacy-person', { hooks: true });
    const since = g(kept.repo, 'rev-parse', 'HEAD');
    const id = write(kept.repo, { user: 'test', agent: null, approvedByPerson: true }, 'legacy person bypass');
    expect((await person(kept.repo, ['bypass', '--status'])).stdout).toContain(`bypass active: ${id}`);
    expect(commitGoverned(kept.repo, 'ins025-legacy-person')).toBe(id);
    expect(lastAuditRecord(kept.repo).who).not.toHaveProperty('approvalId');
    const history = await person(kept.repo, ['verify-history', '--since', since]);
    expect(history.code, history.stdout + history.stderr).toBe(0);
    expect(history.stdout).toMatch(/^history clean/);

    // A fresh agent request needs new approval, even with no previous bypass state.
    const fresh = await project('s6-fresh');
    expectNeedsApproval(fresh.repo, await agent(fresh.repo, ['bypass', 'first ever bypass']));
    expectNeedsApproval(fresh.repo, await agent(fresh.repo, ['bypass', '--approved-by-person', 'first ever bypass']));
  });
});

describe('INS-015/S13 with INS-025 approval', () => {
  it('INS-015/S13 Agent bypasses require a person\'s approval', async () => {
    const fx = await project('ins015-s13', { hooks: true });
    await approve(fx.repo);
    const astro = { ASTRO_HOOK: 'PreToolUse', ASTRO_RUN_ID: 'agent-approval-test' };
    const opened = await agent(fx.repo, ['bypass', 'agent request'], {}, astro);
    expect(opened.code, opened.stderr).toBe(0);
    const active = state(fx.repo);
    expect(active.who).toMatchObject({ user: 'test', agent: 'Astro', approvedByPerson: true, approvalId: SOME_ID });
    // The approval was consumed by that opening.
    expect((await person(fx.repo, ['bypass', '--cancel'])).code).toBe(0);
    expectNeedsApproval(fx.repo, await agent(fx.repo, ['bypass', 'agent request'], {}, astro));

    await approve(fx.repo);
    const reopened = await agent(fx.repo, ['bypass', 'agent commit'], {}, astro);
    expect(reopened.code, reopened.stderr).toBe(0);
    const used = state(fx.repo);
    expect(commitGoverned(fx.repo, 'ins015-s13-agent')).toBe(used.id);
    const record = lastAuditRecord(fx.repo);
    expect(record.id).toBe(used.id);
    expect(record.who).toEqual(used.who);

    const strict = await project('ins015-s13-person', { policy: 'person' });
    await approve(strict.repo);
    expect(await agent(strict.repo, ['bypass', 'agent request'], {}, astro)).toEqual({ code: 1, stdout: '', stderr: PERSON_ONLY });
    expect(existsSync(join(strict.repo, STATE))).toBe(false);
  });
});

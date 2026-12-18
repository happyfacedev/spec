import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { run } from '../../src/cli/run';
import { gitFixture } from '../helpers';

// Use a stable pinned version while running the real CLI and session-start hook.
vi.mock('../../src/cli/version', () => ({ VERSION: '1.2.3' }));

function sessionStartFixture() {
  const { repo } = gitFixture('spec-session-start-version');
  const scriptPath = join(repo, '.spec/bin/spec');
  const invoke = (version?: string) => run({
    argv: ['hook', 'claude-code', 'session-start'],
    cwd: repo,
    scriptPath,
    env: version === undefined ? {} : { SPEC_PLUGIN_VERSION: version },
    stdin: () => Promise.resolve(JSON.stringify({ cwd: repo, agent: 'main' })),
  });
  return { invoke, pinnedVersion: () => run({ argv: ['--version'], cwd: repo, scriptPath, env: {} }) };
}

function sessionContext(stdout: string): string {
  return (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
}

async function expectUnchanged(versions: readonly string[], fixture = sessionStartFixture()) {
  const baseline = await fixture.invoke();
  expect(baseline.code, baseline.stderr).toBe(0);
  expect(sessionContext(baseline.stdout).trim()).not.toBe('');
  for (const version of versions) {
    expect.soft(await fixture.invoke(version), `caller version ${JSON.stringify(version)}`).toEqual(baseline);
  }
}

it('CLI-010/S1 A line break in a caller version leaves session-start output unchanged', async () => {
  const breaks = ['\n', '\r', '\u2028', '\u2029'];
  await expectUnchanged(breaks.flatMap((lineBreak) => [`2.0.0${lineBreak}`, `2.0.0${lineBreak}x`]));
});

it('CLI-010/S2 Trailing text after a caller version leaves session-start output unchanged', async () => {
  await expectUnchanged(['2.0.0abc', '2.0.0-rc.1!']);
});

it('CLI-010/S3 Whitespace in a caller version leaves session-start output unchanged', async () => {
  await expectUnchanged([' 2.0.0', '2.0.0 ', '2.0.0-rc.\t1']);
});

it('CLI-010/S4 A newer prerelease version adds a single upgrade hint', async () => {
  const { invoke } = sessionStartFixture();
  const baseline = await invoke();
  expect(baseline.code, baseline.stderr).toBe(0);
  const context = sessionContext(baseline.stdout);
  expect(context.trim()).not.toBe('');
  expect(context).not.toContain('spec plugin ');

  const result = await invoke('1.2.4-rc.1');
  expect(result.code, result.stderr).toBe(0);
  const hint = "spec plugin 1.2.4-rc.1 is newer than this project's 1.2.3: edit/commit/history enforcement needs upgrade; run .spec/bin/spec upgrade";
  expect(sessionContext(result.stdout).split('\n')).toEqual([...context.split('\n'), hint]);
});

it('CLI-010/S5 Overlong or prose-like caller versions leave session-start output unchanged', async () => {
  const fixture = sessionStartFixture();
  expect(await fixture.pinnedVersion()).toMatchObject({ code: 0, stdout: 'spec 1.2.3\n' });
  await expectUnchanged(['10000.0.0', '9999.9999.9999-alpha.10000', '9.9.9-early-preview'], fixture);
});

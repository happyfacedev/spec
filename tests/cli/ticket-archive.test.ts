import { chmodSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { config } from './next-waits-fixture';
import {
  DEFINITION, EVENT_LOG, NEXT_STAGE, STAGE, eventLog, expectRefusal, expectUsageError, holdLock, lockOwner,
  storageProject, ticketDefinition,
} from './ticket-storage-command-fixture';

const finishedFiles = {
  [DEFINITION]: ticketDefinition('TASK-101', 'done'),
  [EVENT_LOG]: eventLog(STAGE),
};

it('TKT-014/S1 Invalid archive arguments', async () => {
  const project = storageProject();
  for (const args of [['extra'], ['--all-done', '--before', '2026-12-17'], ['--before', '2026-02-29']]) {
    expectUsageError(await project.spec('ticket', 'archive', ...args),
      'usage: spec ticket archive [--before YYYY-MM-DD|--all-done]');
  }
  expectUsageError(await project.spec('ticket', 'archive', '--before'), '--before needs a value');
});

it('TKT-014/S2 Archive requires a file store', async () => {
  const project = storageProject({ store: { adapter: 'command', command: 'true' } });
  expectRefusal(await project.spec('ticket', 'archive'), 'ticket archive requires a file ticket store');
});

it('TKT-014/S3 Archive runs from the base branch', async () => {
  const project = storageProject({ git: true, files: finishedFiles });
  project.git('switch', '-qc', 'other');
  const before = project.snapshot();
  expectRefusal(await project.spec('ticket', 'archive', '--format', 'json'), 'run spec ticket archive from main');
  expect(project.snapshot()).toEqual(before);

  const remote = storageProject({ git: true, files: {
    'tickets/TASK-101.md': ticketDefinition('TASK-101', 'absorbed', 'absorbed_into: TASK-102\n'),
    'tickets/TASK-102.md': ticketDefinition('TASK-102'),
  } });
  config(remote.repo, { baseBranch: 'origin/main' });
  remote.git('add', '--', 'spec/config.json');
  remote.git('commit', '-qm', 'Configure the remote-tracking base');
  remote.git('update-ref', 'refs/remotes/origin/main', 'refs/heads/main');
  const initial = remote.snapshot();
  const tips = remote.git('for-each-ref', '--format=%(refname) %(objectname)');
  const index = remote.git('ls-files', '--stage');
  const refused = await remote.spec('ticket', 'archive', '--format', 'json');
  expect.soft(refused).toEqual({
    code: 1, stdout: '',
    stderr: 'base ref origin/main is outside the local branch namespace. Configure a local branch and check it out\n',
  });
  expect.soft(remote.snapshot()).toEqual(initial);
  expect.soft(remote.git('for-each-ref', '--format=%(refname) %(objectname)')).toBe(tips);
  expect.soft(remote.git('ls-files', '--stage')).toBe(index);
});

it('TKT-014/S4 The merge lock is already held', async () => {
  const project = storageProject({ git: true, files: finishedFiles });
  const before = project.snapshot();
  const head = project.head();
  const owner = lockOwner(project.repo);
  holdLock(project.repo, 'merge.lock', owner.pid);

  expectRefusal(await project.spec('ticket', 'archive', '--all-done'), 'another merge or ticket archive is running');
  expect(owner.exitCode).toBeNull();
  expect(project.snapshot()).toEqual(before);
  expect(project.head()).toBe(head);
}, 5_000);

it('TKT-014/S5 No first commit', async () => {
  const project = storageProject({ git: true, commit: false, files: finishedFiles });
  const before = project.snapshot();
  expectRefusal(await project.spec('ticket', 'archive'), 'archive requires committed tickets');
  expect(project.snapshot()).toEqual(before);
});

it('TKT-014/S6 A ticket to be archived has uncommitted changes', async () => {
  const project = storageProject({ git: true, files: finishedFiles });
  project.write(EVENT_LOG, eventLog(STAGE, NEXT_STAGE));
  const before = project.snapshot();
  const head = project.head();
  expectRefusal(await project.spec('ticket', 'archive'), 'commit changes to the tickets being archived first');
  expect(project.snapshot()).toEqual(before);
  expect(project.head()).toBe(head);
});

it('TKT-014/S7 A failed archive commit is rolled back', async () => {
  for (const [hook, message] of [
    ["printf '%s\\n' 'archive denied' >&2\nexit 1", 'archive denied'],
    ['exit 1', 'git could not commit the archive'],
  ] as const) {
    const project = storageProject({ git: true, files: finishedFiles });
    const hookPath = '.git/hooks/pre-commit';
    project.write(hookPath, `#!/bin/sh\n${hook}\n`);
    // Keep the rejection local to this fixture.
    project.git('config', 'core.hooksPath', '.git/hooks');
    chmodSync(join(project.repo, hookPath), 0o755);
    const before = project.snapshot();
    const head = project.head();
    const index = project.git('write-tree');

    expectRefusal(await project.spec('ticket', 'archive'), message);
    expect(project.snapshot()).toEqual(before);
    expect(project.git('write-tree')).toBe(index);
    expect(project.head()).toBe(head);
  }
});

it('TKT-014/S8 The result names the archived tickets', async () => {
  const files = {
    'tickets/alpha-old/TASK-101.md': ticketDefinition('TASK-101', 'done'),
    'tickets/alpha-old/TASK-101.events.jsonl': eventLog(STAGE),
    'tickets/alpha/TASK-102.md': ticketDefinition('TASK-102', 'done'),
    'tickets/alpha/TASK-102.events.jsonl': eventLog(STAGE),
    'tickets/TASK-103.md': ticketDefinition('TASK-103'),
  };
  for (const json of [false, true]) {
    const project = storageProject({ git: true, files });
    const head = project.head();
    const args = json ? ['--format', 'json'] : ['--all-done'];
    const out = await project.spec('ticket', 'archive', ...args);
    expect(out.code, out.stderr).toBe(0);
    expect(out.stderr).toBe('');
    if (json) expect(JSON.parse(out.stdout)).toEqual({ archived: ['TASK-102', 'TASK-101'] });
    else expect(out.stdout).toBe('Archived 2 ticket(s): TASK-102, TASK-101\n');

    expect(project.head()).not.toBe(head);
    expect(project.git('log', '-1', '--format=%(trailers:key=Spec-Archive)')).toBe('Spec-Archive: tickets');
    expect(project.git('status', '--porcelain')).toBe('');
    for (const id of ['TASK-101', 'TASK-102']) {
      expect(project.git('show', `HEAD:tickets/archive/2026/${id}.md`)).toBe(ticketDefinition(id, 'done').trimEnd());
    }

    expect(await project.spec('ticket', 'archive')).toEqual({ code: 0, stdout: 'Archived 0 ticket(s)\n', stderr: '' });
    const empty = await project.spec('ticket', 'archive', '--format', 'json');
    expect(empty.code, empty.stderr).toBe(0);
    expect(empty.stderr).toBe('');
    expect(JSON.parse(empty.stdout)).toEqual({ archived: [] });
  }
});

it('INS-026/S5 Only the renumber commit can carry mapping trailers (archive commit)', async () => {
  const project = storageProject({ git: true, files: finishedFiles });
  const since = project.head();
  const archived = await project.spec('ticket', 'archive', '--all-done');
  expect(archived.code, archived.stderr).toBe(0);
  const clean = await project.spec('verify-history', '--since', since);
  expect(clean.code, clean.stdout + clean.stderr).toBe(0);
  expect(clean.stdout).toMatch(/^history clean \(1 first-parent commit/);
  const message = project.git('log', '-1', '--format=%B');
  expect(message.split('\n')).toContain('Spec-Archive: tickets');

  const mapping = 'Renumbered: ALP-001/S2 -> ALP-001/S5';
  project.git('-c', 'core.hooksPath=/dev/null', 'commit', '--amend', '-qm', `${message}\n${mapping}`);
  const offender = `- ${project.head().slice(0, 12)} ${project.git('log', '-1', '--format=%s')}: `;
  const out = await project.spec('verify-history', '--since', since);
  const row = out.stdout.split('\n').find((line) => line.startsWith(offender)) ?? '';
  expect.soft(out.code, out.stdout + out.stderr).toBe(1);
  expect.soft(row, out.stdout).toContain(mapping);
  expect.soft(row, out.stdout).toContain('unknown trailer');
});

it('TKT-014/S9 An invalid active ticket file stops the archive', async () => {
  for (const [path, content, message] of [
    [DEFINITION, 'junk', 'tickets/TASK-101.md: ticket has no YAML frontmatter'],
    [EVENT_LOG, eventLog(STAGE), 'tickets/TASK-101.events.jsonl has no ticket definition'],
  ] as const) {
    for (const args of [[], ['--format', 'json']]) {
      const project = storageProject({ git: true, files: {
        'tickets/TASK-102.md': ticketDefinition('TASK-102', 'done'),
        [path]: content,
      } });
      const before = project.snapshot();
      const head = project.head();
      expectRefusal(await project.spec('ticket', 'archive', ...args), message);
      expect(project.snapshot()).toEqual(before);
      expect(project.head()).toBe(head);
    }
  }
});

it('TKT-014/S10 A ticket already has an archive destination', async () => {
  const project = storageProject({ git: true, files: {
    ...finishedFiles,
    'tickets/archive/2025/TASK-101.md': ticketDefinition('TASK-101', 'done'),
  } });
  const before = project.snapshot();
  expectRefusal(await project.spec('ticket', 'archive'), 'TASK-101 already has an archive destination');
  expect(project.snapshot()).toEqual(before);
});

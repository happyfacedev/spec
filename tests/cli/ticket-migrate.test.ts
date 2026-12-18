import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  ATTRIBUTES, CONFIG, DEFINITION, EVENT_LOG, NEXT_STAGE, STAGE, eventLog, expectRefusal, expectUsageError, holdLock, lockOwner,
  storageProject, ticketDefinition,
} from './ticket-storage-command-fixture';

const modes = [[], ['--write']];
const withHistory = (status: string, ...records: (typeof STAGE)[]) =>
  ticketDefinition('TASK-101', status, `history: ${JSON.stringify(records)}\n`);

it('TKT-015/S1 Invalid migration arguments', async () => {
  const project = storageProject();
  for (const args of [[], ['history'], ['tickets', 'extra']]) {
    expectUsageError(await project.spec('migrate', ...args), 'usage: spec migrate tickets [--write]');
  }
});

it('TKT-015/S2 Migration requires a file store', async () => {
  for (const args of modes) {
    const project = storageProject({ store: { adapter: 'command', command: 'true' } });
    expectRefusal(await project.spec('migrate', 'tickets', ...args), 'ticket migration requires a file ticket store');
  }
});

it('TKT-015/S3 Migration requires a supported config', async () => {
  for (const format of [null, 4]) {
    for (const args of modes) {
      const project = storageProject({ format, files: { [DEFINITION]: ticketDefinition() } });
      expectRefusal(await project.spec('migrate', 'tickets', ...args), 'ticket migration requires a supported spec config');
    }
  }
});

it('TKT-015/S4 A held merge lock blocks writes', async () => {
  const project = storageProject({ git: true, format: 2, files: { [DEFINITION]: withHistory('open', STAGE) } });
  const before = project.snapshot();
  const owner = lockOwner(project.repo);
  holdLock(project.repo, 'merge.lock', owner.pid);
  expect(await project.spec('migrate', 'tickets')).toEqual({
    code: 0, stderr: '',
    stdout: 'Dry run: 1 ticket definitions, 1 stage events, 0 archived; format 3, union merge attribute (use --write to apply)\n',
  });
  expectRefusal(await project.spec('migrate', 'tickets', '--write', '--format', 'json'),
    'another merge or ticket archive is running');
  expect(owner.exitCode).toBeNull();
  expect(project.snapshot()).toEqual(before);
}, 5_000);

function expectMigrationRefusal(title: string, files: Record<string, string>, message: string): void {
  it(title, async () => {
    for (const args of modes) {
      const project = storageProject({ format: 2, files });
      const before = project.snapshot();
      expectRefusal(await project.spec('migrate', 'tickets', ...args), message);
      expect(project.snapshot()).toEqual(before);
    }
  });
}

expectMigrationRefusal('TKT-015/S5 An event log conflicts with inline history', {
  [DEFINITION]: withHistory('open', STAGE),
  [EVENT_LOG]: eventLog(NEXT_STAGE),
}, 'tickets/TASK-101.md has both inline history and a different event log');

expectMigrationRefusal('TKT-015/S7 The same ticket has two definitions', {
  [DEFINITION]: ticketDefinition(),
  'tickets/archive/2026/TASK-101.md': ticketDefinition('TASK-101', 'done'),
}, 'TASK-101 has more than one definition');

expectMigrationRefusal('TKT-015/S8 An event log has no definition', {
  [EVENT_LOG]: eventLog(STAGE),
}, 'tickets/TASK-101.events.jsonl has no ticket definition');

it('TKT-015/S9 A retry after writing the log finishes the migration', async () => {
  const log = eventLog(STAGE, NEXT_STAGE);
  const project = storageProject({ format: 2, files: {
    [DEFINITION]: withHistory('open', STAGE, NEXT_STAGE), [EVENT_LOG]: log,
  } });
  const migrated = await project.spec('migrate', 'tickets', '--write');
  expect(migrated.code, migrated.stderr).toBe(0);
  expect(readFileSync(join(project.repo, EVENT_LOG))).toEqual(Buffer.from(log));
  const definition = readFileSync(join(project.repo, DEFINITION), 'utf8');
  const frontmatter = parse(/^---\n([\s\S]*?)\n---/u.exec(definition)?.[1] ?? '') as unknown;
  expect(frontmatter).toMatchObject({ id: 'TASK-101' });
  expect(frontmatter).not.toHaveProperty('history');

  const shown = await project.spec('show', 'TASK-101', '--format', 'json');
  expect(shown.code, shown.stderr).toBe(0);
  expect(JSON.parse(shown.stdout)).toHaveProperty('history', [
    { role: 'implementer', result: 'done', verdict: null, summary: 'First stage' },
    { role: 'implementer', result: 'done', verdict: null, summary: 'Second stage' },
  ]);
});

it('TKT-015/S10 The summary reports planned or applied work', async () => {
  const expected = { definitions: 1, events: 1, archived: 1, configChanged: true, attributesChanged: true };
  const cases = [
    { write: false, json: false, text: 'Dry run: 1 ticket definitions, 1 stage events, 1 archived; format 3, union merge attribute (use --write to apply)\n' },
    { write: true, json: false, text: 'Migrated: 1 ticket definitions, 1 stage events, 1 archived; format 3, union merge attribute\n' },
    { write: false, json: true },
    { write: true, json: true },
  ];
  for (const { write, json, text } of cases) {
    const project = storageProject({ git: true, format: 2, files: { [DEFINITION]: withHistory('done', STAGE) } });
    const before = project.snapshot();
    const head = project.head();
    const result = await project.spec('migrate', 'tickets', ...(write ? ['--write'] : []), ...(json ? ['--format', 'json'] : []));
    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe('');
    if (json) expect(JSON.parse(result.stdout)).toEqual({ dryRun: !write, ...expected });
    else expect(result.stdout).toBe(text);

    expect(project.head()).toBe(head);
    if (!write) {
      expect(project.snapshot()).toEqual(before);
      expect(project.git('status', '--porcelain')).toBe('');
      continue;
    }
    expect(project.git('status', '--porcelain')).not.toBe('');
    const changed = project.snapshot();
    expect(changed[DEFINITION]).toBeUndefined();
    expect(changed['tickets/archive/2026/TASK-101.md']).toBeDefined();
    const archivedLog = changed['tickets/archive/2026/TASK-101.events.jsonl']?.toString() ?? '';
    expect(archivedLog.trimEnd().split('\n').map((line) => JSON.parse(line) as unknown)).toEqual([{ ...STAGE, kind: 'stage' }]);
    expect(JSON.parse(changed[CONFIG]?.toString() ?? 'null')).toMatchObject({ formatVersion: 3 });
    expect(changed[ATTRIBUTES]?.toString()).toContain('*.events.jsonl merge=union');
    expect(await project.spec('migrate', 'tickets')).toEqual({
      code: 0, stderr: '',
      stdout: 'Dry run: 0 ticket definitions, 0 stage events, 0 archived; format 3 (use --write to apply)\n',
    });
    const empty = await project.spec('migrate', 'tickets', '--format', 'json');
    expect(empty.code, empty.stderr).toBe(0);
    expect(empty.stderr).toBe('');
    expect(JSON.parse(empty.stdout)).toEqual({
      dryRun: true, definitions: 0, events: 0, archived: 0, configChanged: false, attributesChanged: false,
    });
  }
});

it('TKT-015/S11 An invalid definition or unsplittable history stops migration', async () => {
  for (const [definition, message] of [
    ['junk', 'tickets/TASK-101.md: ticket has no YAML frontmatter'],
    [ticketDefinition('TASK-101', 'open', 'history: oops\n'), 'history must be a list'],
    [ticketDefinition('TASK-101', 'open', 'history: [null]\n'), 'history cannot be represented faithfully as stage events'],
  ] as const) {
    for (const args of modes) {
      const project = storageProject({ format: 2, files: { [DEFINITION]: definition } });
      const before = project.snapshot();
      expectRefusal(await project.spec('migrate', 'tickets', ...args), message);
      expect(project.snapshot()).toEqual(before);
    }
  }
});

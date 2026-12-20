import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { run } from '../../src/cli/run';
import type { HistoryEntry } from '../../src/core/schemas';
import { eventPath, hasInlineHistory, readStageLines, stageLines } from '../../src/core/ticket-events';
import { installGitHooks } from '../../src/cli/enforcement';
import { BYPASS_LOG } from '../../src/io/bypass-log';
import { FileTicketStore } from '../../src/io/ticket-store';
import { loadWorkspace } from '../../src/io/workspace';
import { REPO, gitFixture, report, tempDir } from '../helpers';
import { asPerson } from '../person-terminal-helpers';
import { start } from './overlap-fixture';
import { ALP2, RIGHT, collision } from './sync-renumber-fixture';

const definition = (id: string, status = 'open', extra = '') =>
  `---\nid: ${id}\ntype: task\ntitle: Audit ${id}\nstatus: ${status}\nstage: null\ntouches: [PRV-002]\n${extra}---\nTicket body for ${id}.\n`;
const record: HistoryEntry = {
  at: '2026-12-16T08:30:00Z', role: 'implementer', result: 'done', summary: 'First stage\nUnicode: café',
  assumed: [], verdict: null,
};
const md = (id: string) => `tickets/${id}.md`;
const load = (repo: string) => loadWorkspace(join(repo, 'spec'), null, repo);
const writeConfig = (repo: string, edit: Record<string, unknown>) => {
  const path = join(repo, 'spec/config.json');
  const config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  writeFileSync(path, JSON.stringify({ ...config, ...edit }) + '\n');
};
const cmd = (repo: string, args: string[]) => run({
  argv: args, cwd: repo, env: {}, scriptPath: undefined, now: () => '2026-12-17T00:00:00Z',
});
function passed(out: { code: number; stderr: string; stdout: string }): void {
  expect(out.code, out.stderr + out.stdout).toBe(0);
}

interface QueueResult {
  ready: { id: string }[];
  waiting: { id: string }[];
  blocked: { id: string }[];
  inProgress: { id: string }[];
  done: number;
}

it('TKT-003/S1 The default folder', async () => {
  const fx = gitFixture('spec-tickets-default', { setup(repo) {
    const path = join(repo, 'spec/config.json');
    const config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    delete config.tickets;
    writeFileSync(path, JSON.stringify(config) + '\n');
  } });
  const out = await fx.spec('', 'queue', '--format', 'json');
  const queue = JSON.parse(out.stdout) as QueueResult;
  expect(queue.ready).toContainEqual(expect.objectContaining({ id: 'TASK-101' }));
});

it('TKT-003/S2 A folder named in the config', async () => {
  const fx = gitFixture('spec-tickets-configured', { setup(repo) {
    writeConfig(repo, { tickets: { adapter: 'files', dir: 'work/tickets' } });
    mkdirSync(join(repo, 'work'));
    renameSync(join(repo, 'tickets'), join(repo, 'work/tickets'));
  } });
  const out = await fx.spec('', 'gate', 'TASK-101');
  expect(out.code, out.stderr).toBe(0);
});

it('TKT-003/S3 The --tickets option wins over the config', async () => {
  const fx = gitFixture('spec-tickets-option', { setup(repo) {
    writeConfig(repo, { tickets: { adapter: 'command', command: 'node tracker.mjs' } });
    writeFileSync(join(repo, 'tracker.mjs'), [
      "import { writeFileSync } from 'node:fs';",
      "writeFileSync(new URL('./tracker-called', import.meta.url), 'called');",
      "process.stdout.write('{\"tickets\":[]}');",
    ].join('\n'));
    mkdirSync(join(repo, 'runner/other'), { recursive: true });
    writeFileSync(join(repo, 'runner/other/TASK-900.md'), definition('TASK-900'));
  } });
  const out = await run({
    argv: ['queue', '--tickets', 'other', '--format', 'json', '--root', join(fx.repo, 'spec')],
    cwd: join(fx.repo, 'runner'),
    env: {},
    scriptPath: undefined,
  });
  const queue = JSON.parse(out.stdout) as QueueResult;
  expect(queue).toMatchObject({
    ready: [{ id: 'TASK-900' }],
    waiting: [],
    blocked: [],
    inProgress: [],
    done: 0,
  });
  expect(existsSync(join(fx.repo, 'tracker-called'))).toBe(false);
});

it('TKT-003/S4 Only Markdown files are tickets', async () => {
  const fx = gitFixture('spec-tickets-markdown', { setup(repo) {
    rmSync(join(repo, 'tickets'), { recursive: true });
    mkdirSync(join(repo, 'tickets/notes'), { recursive: true });
    writeFileSync(join(repo, 'tickets/TASK-101.md'), definition('TASK-101'));
    writeFileSync(join(repo, 'tickets/README.txt'), definition('TASK-103'));
    writeFileSync(join(repo, 'tickets/notes/TASK-102.md'), definition('TASK-102'));
  } });
  const out = await fx.spec('', 'queue', '--format', 'json');
  const { ready, waiting, blocked, inProgress, done } = JSON.parse(out.stdout) as QueueResult;
  expect([...ready, ...waiting, ...blocked, ...inProgress].map((ticket) => ticket.id).sort()).toEqual(['TASK-101', 'TASK-102']);
  expect(done).toBe(0);
});

it('TKT-003/S9 A ticket ID that is taken is never written over', async () => {
  const fx = gitFixture('spec-tickets-id-taken', { setup(repo) {
    rmSync(join(repo, 'tickets'), { recursive: true });
    mkdirSync(join(repo, 'tickets'));
    writeFileSync(join(repo, 'tickets/TASK-100.md'), definition('TASK-100'));
  } });
  const existing = definition('TASK-101');
  const path = join(fx.repo, 'tickets/TASK-101.md');
  // eslint-disable-next-line @typescript-eslint/unbound-method -- The spy calls it with the live store as its receiver.
  const create = FileTicketStore.prototype.create;
  // Another writer files TASK-101 between allocation and the actual save.
  const collision = vi.spyOn(FileTicketStore.prototype, 'create').mockImplementationOnce(function (this: FileTicketStore, id, text) {
    writeFileSync(path, existing, { flag: 'wx' });
    return create.call(this, id, text);
  });
  try {
    const input = { type: 'task', title: 'A different task', touches: ['PRV-002'], body: 'A separate task.' };
    const out = await fx.spec(JSON.stringify(input), 'ticket', 'new');
    expect(out.code).toBe(1);
    expect(out.stderr).toBe('TASK-101 already exists\n');
    expect(readFileSync(path, 'utf8')).toBe(existing);
  } finally {
    collision.mockRestore();
  }
});

it('TKT-003/S10 A stage appends to the event log', async () => {
  const id = 'TASK-101';
  const log = 'tickets/TASK-101.events.jsonl';
  const fx = gitFixture('spec-events-advance', { setup(repo) {
    writeConfig(repo, { formatVersion: 3, tickets: undefined });
    writeFileSync(join(repo, md(id)), definition(id));
  } });
  // An old, blocked implementer record keeps the implementer as the next stage.
  const prior = stageLines([{ ...record, result: 'blocked', summary: 'Previously blocked', futureKey: { a: 2 } }]);
  passed(fx.git('checkout', '-b', `ticket/${id}`));
  writeFileSync(join(fx.repo, log), prior);
  passed(fx.git('add', 'tickets'));
  passed(fx.git('commit', '-m', 'Earlier stage'));
  passed(await fx.spec('', 'ticket', 'start', id, 'implementer'));
  const advanced = await fx.spec(report(`role: implementer\nticket: ${id}\nresult: done\nsummary: No change needed`), 'ticket', 'advance', id);
  passed(advanced);
  const bytes = readFileSync(join(fx.repo, log), 'utf8');
  const lines = bytes.split('\n');
  expect(lines).toHaveLength(3);
  expect(bytes.slice(0, prior.length)).toBe(prior);
  expect(lines[2]).toBe('');
  expect(JSON.parse(lines[1] ?? '')).toMatchObject({ kind: 'stage', role: 'implementer', result: 'done', summary: 'No change needed' });
  expect(readFileSync(join(fx.repo, 'tickets/TASK-101.md'), 'utf8')).not.toContain('history:');
  expect(fx.git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').stdout).toContain(log);
  passed(fx.git('checkout', 'main'));
  const fromBranch = await (await load(fx.repo)).store.get(id);
  expect(fromBranch?.data.history.map((entry) => entry.summary)).toEqual(['Previously blocked', 'No change needed']);
  expect(fromBranch?.data.history[0]?.futureKey).toEqual({ a: 2 });
  const findings = (await load(fx.repo)).tickets.findings;
  const unknown = findings.find((finding) => finding.file === log);
  expect(unknown).toMatchObject({ rule: 'L020', line: 1, severity: 'warning' });
  expect(unknown?.message).toContain('history[0].futureKey');
  const result = await (await load(fx.repo)).store.update(id, { history: [] });
  expect(result.ok).toBe(false);
  expect(result.ok ? '' : result.error).toContain('rewrite');
});

it('TKT-003/S10 a renumber event maps only the earlier records', () => {
  const prior = stageLines([{ ...record, documents: ['PRV-002/S3'] }]);
  const renumber = '{"kind":"renumber","ids":{"PRV-002":"PRV-003"}}\n';
  const after = stageLines([{ ...record, documents: ['PRV-002/S3'] }]);
  const parsed = readStageLines(prior + renumber + after);
  expect(parsed.issues).toEqual([]);
  expect(parsed.values).toMatchObject([{ documents: ['PRV-003/S3'] }, { documents: ['PRV-002/S3'] }]);
});

it('TKT-003/S10 Automatic renumbering appends a mapping for existing stage records', async () => {
  const definitionPath = `tickets/${RIGHT}.md`;
  const log = `tickets/${RIGHT}.events.jsonl`;
  let prior = '';
  const fixture = collision('spec-event-renumber', {
    baseSetup(repo) { writeConfig(repo, { formatVersion: 3 }); },
    ticket(dir) {
      const path = join(dir, definitionPath);
      const text = readFileSync(path, 'utf8');
      const history = /^history: (.+)$/m.exec(text)?.[1];
      expect(history).toBeDefined();
      prior = stageLines(JSON.parse(history ?? '[]') as HistoryEntry[]);
      writeFileSync(path, text.replace(/^history: .+\n/m, ''));
      writeFileSync(join(dir, log), prior);
    },
  });
  const started = await start(fixture.wt, RIGHT, 'reviewer');
  expect(started.code, started.stderr + started.stdout).toBe(0);
  const after = readFileSync(join(fixture.wt, log), 'utf8');
  expect(after.slice(0, prior.length)).toBe(prior);
  expect(JSON.parse(after.slice(prior.length))).toMatchObject({ kind: 'renumber', ids: { [ALP2]: 'ALP-001/S6' } });
  const updated = await (await load(fixture.wt)).store.get(RIGHT);
  expect(updated?.data.history[0]?.documents).toEqual(['ALP-001/S6']);
});

it('TKT-003/S11 An archive move preserves the closed ticket', async () => {
  const closed = 'TASK-101';
  const absorbed = 'TASK-899';
  const open = 'TASK-901';
  const fx = gitFixture('spec-events-archive', { setup(repo) {
    writeConfig(repo, { formatVersion: 3, tickets: undefined });
    writeFileSync(join(repo, md(closed)), definition(closed, 'done'));
    writeFileSync(join(repo, eventPath(md(closed))), stageLines([record]));
    writeFileSync(join(repo, md(absorbed)), definition(absorbed, 'absorbed', `absorbed_into: ${closed}\n`));
    writeFileSync(join(repo, eventPath(md(absorbed))), stageLines([record]));
    writeFileSync(join(repo, md(open)), definition(open, 'open', `depends_on: [${closed}]\n`));
  } });
  installGitHooks(fx.repo);
  const since = fx.git('rev-parse', 'HEAD').stdout.trim();
  passed(await cmd(fx.repo, ['ticket', 'archive', '--before', '2026-12-16']));
  expect(existsSync(join(fx.repo, md(closed)))).toBe(true);
  const archived = await cmd(fx.repo, ['ticket', 'archive', '--before', '2026-12-17', '--format', 'json']);
  passed(archived);
  expect(JSON.parse(archived.stdout)).toEqual({ archived: [closed, absorbed] });
  expect(existsSync(join(fx.repo, 'tickets/TASK-101.md'))).toBe(false);
  expect(existsSync(join(fx.repo, 'tickets/TASK-101.events.jsonl'))).toBe(false);
  expect(readFileSync(join(fx.repo, 'tickets/archive/2026/TASK-101.md'), 'utf8')).toBe(definition(closed, 'done'));
  expect(readFileSync(join(fx.repo, 'tickets/archive/2026/TASK-101.events.jsonl'), 'utf8')).toBe(stageLines([record]));
  const queue = await fx.spec('', 'queue', '--format', 'json');
  passed(queue);
  expect((JSON.parse(queue.stdout) as QueueResult).ready).toContainEqual(expect.objectContaining({ id: open }));
  expect((await load(fx.repo)).tickets.tickets.map((ticket) => ticket.id)).not.toContain(closed);
  passed(await fx.spec('', 'gate', open));
  writeFileSync(join(fx.repo, md(open)), definition(open, 'open', `depends_on: [${absorbed}]\n`));
  const oldDependency = await fx.spec('', 'gate', open);
  expect(oldDependency.code).toBe(1);
  expect(oldDependency.stdout).toContain(`was absorbed into ${closed}: depend on ${closed} instead`);
  writeFileSync(join(fx.repo, md(open)), definition(open, 'open', `depends_on: [${closed}]\n`));
  passed(await fx.spec('', 'gate', open));
  expect((await fx.spec('', 'gate', closed)).code).not.toBe(0);
  const shown = await fx.spec('', 'show', closed, '--format', 'json');
  passed(shown);
  expect(JSON.parse(shown.stdout)).toMatchObject({ id: closed });
  const found = await fx.spec('', 'find', closed, '--format', 'json');
  passed(found);
  expect(JSON.parse(found.stdout)).toHaveProperty('hits', expect.arrayContaining([expect.objectContaining({ id: closed })]));
  const stats = await fx.spec('', 'stats', closed, '--format', 'json');
  passed(stats);
  expect(JSON.parse(stats.stdout)).toHaveProperty('tickets', expect.arrayContaining([expect.objectContaining({ id: closed })]));
  const ws = await load(fx.repo);
  expect(ws.store.taken(ws.tickets, ws.ticketGit)).toContain(closed);
  expect(await ws.store.create(closed, definition(closed))).toMatchObject({ ok: false });
  passed(await fx.spec('', 'verify-history', '--since', since));
});

it.each([undefined, false])('TKT-003/S12 Merge archives the ticket it completed (archiveOnMerge=%s)', async (archiveOnMerge) => {
  const id = 'TASK-900';
  const fx = gitFixture('spec-events-merge', { setup(repo) {
    writeConfig(repo, { formatVersion: 3, tickets: { adapter: 'files', dir: 'tickets', archiveOnMerge },
      testCommand: [
        'common=$(git rev-parse --path-format=absolute --git-common-dir)',
        "awk '{print $1; exit}' \"$common/spec/merge.lock\" > \"$common/spec/owner-during-test\"",
        `printf '%s' '{"testResults":[]}' > "{report}"`,
      ].join(' && '),
    });
    writeFileSync(join(repo, md(id)), definition(id));
    writeFileSync(join(repo, md('TASK-899')), definition('TASK-899', 'absorbed', `absorbed_into: ${id}\n`));
  } });
  installGitHooks(fx.repo);
  const since = fx.git('rev-parse', 'HEAD').stdout.trim();
  passed(fx.git('checkout', '-b', `ticket/${id}`));
  writeFileSync(join(fx.repo, md(id)), definition(id, 'done'));
  writeFileSync(join(fx.repo, eventPath(md(id))), stageLines([record]));
  passed(fx.git('add', 'tickets'));
  passed(fx.git('commit', '-m', 'complete ticket'));
  const completed = fx.git('rev-parse', 'HEAD').stdout.trim();
  passed(fx.git('checkout', 'main'));
  const observingHook = [
    '#!/bin/sh',
    'if git diff --cached --quiet -- tickets/archive; then exit 0; fi',
    'common=$(git rev-parse --path-format=absolute --git-common-dir) || exit 1',
    "awk '{print $1; exit}' \"$common/spec/merge.lock\" > \"$common/spec/owner-during-archive\" || exit 1",
    'git rev-parse HEAD > "$common/spec/head-during-archive"',
  ].join('\n') + '\n';
  if (archiveOnMerge === undefined) {
    writeFileSync(join(fx.repo, '.git/hooks/prepare-commit-msg'), observingHook, { mode: 0o755 });
  }
  passed(await fx.spec('', 'merge', id));
  expect(existsSync(join(fx.repo, md(id)))).toBe(archiveOnMerge === false);
  expect(existsSync(join(fx.repo, md('TASK-899')))).toBe(archiveOnMerge === false);
  expect(existsSync(join(fx.repo, 'tickets/archive/2026', `${id}.events.jsonl`))).toBe(archiveOnMerge !== false);
  if (archiveOnMerge === undefined) {
    const published = fx.git('rev-parse', 'HEAD^').stdout.trim();
    const owner = readFileSync(join(fx.repo, '.git/spec/owner-during-test'), 'utf8').trim();
    expect(owner).toBe(String(process.pid));
    expect(readFileSync(join(fx.repo, '.git/spec/owner-during-archive'), 'utf8').trim()).toBe(owner);
    expect(readFileSync(join(fx.repo, '.git/spec/head-during-archive'), 'utf8').trim()).toBe(published);
    passed(fx.git('merge-base', '--is-ancestor', completed, published));
    expect(fx.git('log', '-1', '--format=%(trailers:key=Spec-Archive)').stdout.trim()).toBe('Spec-Archive: tickets');
    expect(existsSync(join(fx.repo, 'tickets/archive/2026', `${id}.md`))).toBe(true);
    expect(existsSync(join(fx.repo, 'tickets/archive/2026/TASK-899.md'))).toBe(true);
  }
  passed(await fx.spec('', 'verify-history', '--since', since));
}, 120_000);

it('TKT-003/S12 verifies a completion merge that unions independent stage appends', async () => {
  const id = 'TASK-900';
  const fx = gitFixture('spec-events-union', { setup(repo) {
    writeConfig(repo, { formatVersion: 3, testCommand: `printf '%s' '{"testResults":[]}' > "{report}"` });
    writeFileSync(join(repo, '.gitattributes'), '*.events.jsonl merge=union\n');
    writeFileSync(join(repo, md(id)), definition(id));
    writeFileSync(join(repo, eventPath(md(id))), stageLines([record]));
  } });
  installGitHooks(fx.repo);
  const since = fx.git('rev-parse', 'HEAD').stdout.trim();
  passed(fx.git('checkout', '-b', `ticket/${id}`));
  writeFileSync(join(fx.repo, md(id)), definition(id, 'done'));
  appendFileSync(join(fx.repo, eventPath(md(id))), stageLines([{ ...record, summary: 'Ticket branch stage' }]));
  passed(fx.git('add', 'tickets'));
  passed(fx.git('commit', '-m', 'complete ticket'));
  passed(fx.git('checkout', 'main'));
  // The person opens it from their own terminal (INS-025/S5).
  // At the real time, since the commit's hooks check the bypass against it.
  const opened = await asPerson(() => run({
    argv: ['bypass', 'Record the base stage', '--root', join(fx.repo, 'spec')],
    env: {}, cwd: fx.repo, scriptPath: undefined, stdin: () => Promise.resolve(''),
  }));
  expect(opened.code, opened.stderr).toBe(0);
  appendFileSync(join(fx.repo, eventPath(md(id))), stageLines([{ ...record, summary: 'Base branch stage' }]));
  passed(fx.git('add', 'tickets'));
  passed(fx.git('commit', '-m', 'record the base stage'));

  passed(await fx.spec('', 'merge', id));
  const merged = await (await load(fx.repo)).store.get(id);
  expect(merged?.data.history.map((entry) => entry.summary)).toEqual([record.summary, 'Base branch stage', 'Ticket branch stage']);
  passed(await fx.spec('', 'verify-history', '--since', since));
}, 120_000);

it('TKT-003/S13 round-trips the repository’s real ticket data and keeps migration idempotent', async () => {
  let repo = tempDir('ticket-migration-real-');
  mkdirSync(join(repo, 'spec'));
  cpSync(join(REPO, 'spec/config.json'), join(repo, 'spec/config.json'));
  cpSync(join(REPO, 'tickets'), join(repo, 'tickets'), { recursive: true });
  const real = (await load(repo)).allTickets().tickets;
  const inline = real.filter((ticket) => hasInlineHistory(ticket.text)).length;
  if (inline === 0) {
    // Once this repository migrates, exercise the converter against the same real values in
    // a legacy checkout assembled from its definitions and stage records.
    const legacy = tempDir('ticket-migration-legacy-');
    mkdirSync(join(legacy, 'spec'));
    mkdirSync(join(legacy, 'tickets'));
    cpSync(join(repo, 'spec/config.json'), join(legacy, 'spec/config.json'));
    writeConfig(legacy, { formatVersion: 2 });
    for (const ticket of real) {
      const legacyText = ticket.text.replace(/^(---\r?\n[\s\S]*?)^---(?=\r?$)/m,
        (_line, definition: string) => definition + `history: ${JSON.stringify(ticket.data.history)}\n---`);
      writeFileSync(join(legacy, md(ticket.id)), legacyText);
    }
    repo = legacy;
  }
  const expectedEdits = inline || real.length;
  const values = async () => {
    const ws = await load(repo);
    return ws.allTickets().tickets.map(({ id, data, body, questions }) =>
      ({ id, data, body, questions: questions.map((owned) => ({ ...owned, file: undefined, line: undefined })) }));
  };
  const initial = await values();
  expect(initial.length).toBeGreaterThan(200);
  expect(initial.some((ticket) => ticket.data.history.length > 10)).toBe(true);
  expect((await cmd(repo, ['lint', '--format', 'json'])).stdout).toContain('L039');
  const dryRun = await cmd(repo, ['migrate', 'tickets', '--format', 'json']);
  passed(dryRun);
  expect(JSON.parse(dryRun.stdout)).toMatchObject({ dryRun: true, definitions: expectedEdits });
  expect(existsSync(join(repo, '.gitattributes'))).toBe(false);
  const applied = await cmd(repo, ['migrate', 'tickets', '--write', '--format', 'json']);
  passed(applied);
  expect(JSON.parse(applied.stdout)).toMatchObject({ dryRun: false, definitions: expectedEdits });
  expect(await values()).toEqual(initial);
  passed(await cmd(repo, ['migrate', 'tickets', '--write']));
  expect(JSON.parse((await cmd(repo, ['migrate', 'tickets', '--format', 'json'])).stdout)).toEqual({
    dryRun: true, definitions: 0, events: 0, archived: 0, configChanged: false, attributesChanged: false,
  });
}, 90_000);

it('TKT-003/S14 reports malformed events at their line and refuses the ticket gate', async () => {
  const id = 'TASK-900';
  const fx = gitFixture('spec-events-invalid', { setup(repo) {
    writeFileSync(join(repo, md(id)), definition(id));
    writeFileSync(join(repo, eventPath(md(id))), stageLines([record]));
    appendFileSync(join(repo, eventPath(md(id))), '{broken}\n');
  } });
  const lint = await fx.spec('', 'lint', '--format', 'json');
  expect(lint.code).toBe(1);
  const { findings } = JSON.parse(lint.stdout) as { findings: { file: string; line: number; severity: string }[] };
  expect(findings.find((finding) => finding.file === eventPath(md(id)))).toMatchObject({ line: 2, severity: 'error' });
  const gate = await fx.spec('', 'gate', id);
  expect(gate.code).toBe(1);
  expect(gate.stdout).toContain('expected one JSON object per event line');
});

it('INS-015/S12 verifies the audit record against the actual commit scope', async () => {
  const fx = gitFixture('spec-bypass-scope');
  const since = fx.git('rev-parse', 'HEAD').stdout.trim();
  const id = 'BYPASS-0123456789abcdef0123456789abcdef';
  mkdirSync(join(fx.repo, '.spec'), { recursive: true });
  writeFileSync(join(fx.repo, BYPASS_LOG), JSON.stringify({
    id, who: { user: 'test', agent: null, approvedByPerson: true }, when: record.at, reason: 'emergency',
    scope: { parent: since, paths: ['src/other.ts'] },
  }) + '\n');
  writeFileSync(join(fx.repo, 'src/actual.ts'), 'export const actual = true;\n');
  passed(fx.git('add', BYPASS_LOG, 'src/actual.ts'));
  passed(fx.git('commit', '-m', 'mismatched bypass record', '-m', `Spec-Bypass: ${id}`));
  const checked = await fx.spec('', 'verify-history', '--since', since);
  expect(checked.code).toBe(1);
  expect(checked.stdout).toContain("does not match the commit's parent and paths");
});

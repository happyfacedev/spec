import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { asPerson } from '../person-terminal-helpers';
import {
  APP, FIRST, LIMIT, SECOND, finish, g, gitAt, interceptGit, main, merge, noCandidate,
  otherCommit, project, read, reject, type Project,
} from './merge-candidate-fixture';
import { config, quote } from './stage-selection-fixture';

const archiveDir = 'tickets/archive/2026';
const archivedIds = ['TASK-102', 'TASK-103'];
const addClosedRecords = (root: string) => {
  const record = read(root, `tickets/${SECOND}.md`).replace('status: open', 'status: done');
  return Object.fromEntries(archivedIds.map((id) => [`tickets/${id}.md`, record.replace(`id: ${SECOND}`, `id: ${id}`)]));
};

const archiveRevision = (id: string) => `archived-${id}`;

function archive(f: Project, id: string, extra = '') {
  return 'set -e\n'
    + `mkdir -p "$1/${archiveDir}"\n`
    + `git -C "$1" mv tickets/${id}.md ${archiveDir}/${id}.md\n`
    + extra
    + `git -C "$1" commit -qm "Archive ${id}"\n`
    + `git -C "$1" rev-parse HEAD > ${quote(join(f.scratch, archiveRevision(id)))}\n`;
}

function expectArchived(f: Project, records: Record<string, string>, ids: readonly string[]) {
  for (const id of ids) {
    const active = `tickets/${id}.md`;
    expect(existsSync(join(f.root, active))).toBe(false);
    expect(read(f.root, `${archiveDir}/${id}.md`)).toBe(records[active]);
  }
}

it('WSP-011/S25 Ticket archive commits made during tests land without another test run', async () => {
  for (const mode of ['once', 'again', 'after-fresh-gate', 'dirty'] as const) {
    const f = project({ configure(cfg) {
      delete cfg.tickets;
      cfg.checkCommands = ['sh verify.sh'];
    } });
    const records = addClosedRecords(f.root);
    for (const [file, contents] of Object.entries(records)) f.write(file, contents);
    f.write('verify.sh', `test "$(cat ${APP})" = "ticket app" && ${f.command('check')}\n`);
    g(f.repo, 'add', '-A');
    g(f.repo, 'commit', '-qm', 'Add closed records and a merge check');
    const tip = finish(f);

    if (mode === 'after-fresh-gate') {
      f.state('action-2.sh', 'set -e\nprintf "new base content\n" > "$1/base-change.md"\n'
        + 'git -C "$1" add base-change.md\ngit -C "$1" commit -qm "Change outside tickets"\n');
      f.state('action-4.sh', archive(f, SECOND));
    } else {
      const dirty = mode === 'dirty'
        ? `printf "staged edit\n" > "$1/${APP}"\ngit -C "$1" add ${APP}\n` : '';
      f.state('action-2.sh', archive(f, SECOND) + dirty);
      if (mode === 'again') f.state('action-3.sh', archive(f, 'TASK-103'));
    }

    const out = await merge(f);
    const events = f.events();
    if (mode === 'dirty') {
      const archiveTip = read(f.scratch, archiveRevision(SECOND)).trim();
      reject(f, out, `main has uncommitted changes: ${APP}`, archiveTip);
      expect(g(f.repo, 'status', '--porcelain', '--', APP)).toBe(`M  ${APP}`);
      expect(g(f.repo, 'show', ':' + APP)).toBe('staged edit');
      expectArchived(f, records, [SECOND]);
      continue;
    }

    expect.soft(out.code, `${mode}: ${out.stdout + out.stderr}`).toBe(0);
    const expectedSteps = {
      once: ['check', 'tests', 'check'],
      again: ['check', 'tests', 'check', 'check'],
      'after-fresh-gate': ['check', 'tests', 'check', 'tests', 'check'],
    }[mode];
    expect.soft(events.map(({ label }) => label), mode).toEqual(expectedSteps);
    expect.soft(out.stderr.match(/^\[\d+s\] TASK-101: lint$/gm), mode).toHaveLength(expectedSteps.filter((step) => step === 'check').length);
    if (out.code === 0) {
      const ids = mode === 'again' ? archivedIds : [SECOND];
      expect(g(f.repo, 'log', '--first-parent', '-n', String(ids.length), '--format=%H', 'main^1'))
        .toBe([...ids].reverse().map((id) => read(f.scratch, archiveRevision(id)).trim()).join('\n'));
      expect(main(f)).toBe(events.filter(({ label }) => label === 'check').at(-1)?.head);
      expect(g(f.repo, 'rev-parse', 'main^2')).toBe(tip);
      const tested = events.filter(({ label }) => label === 'tests').at(-1)?.head ?? '';
      expect(g(f.repo, 'diff', '--name-only', tested, 'main', '--', '.', ':(exclude)tickets/**')).toBe('');
      expect(read(f.root, APP)).toBe('ticket app\n');
      expectArchived(f, records, ids);
    }
    noCandidate(f);
  }
}, LIMIT);

it('WSP-011/S26 Unverified ticket-only changes require a fresh gate', async () => {
  for (const mode of ['sibling path', 'config', 'diverged', 'unreadable paths', 'strict', 'ineligible directory']) {
    const f = project({ configure(cfg) {
      if (mode === 'strict') cfg.checkCache = 'strict';
      if (mode === 'ineligible directory') cfg.tickets = { adapter: 'command', command: 'node tracker.cjs' };
    } });
    if (mode === 'ineligible directory') {
      const text = read(f.root, `tickets/${FIRST}.md`).replace('status: open', 'status: done');
      const data = JSON.stringify({ tickets: [{ id: FIRST, text }] });
      f.write('tracker.cjs', `if (process.argv[2] !== 'list') process.exit(1);\nprocess.stdout.write(${JSON.stringify(data)});\n`);
    }
    const records = addClosedRecords(f.root);
    for (const [file, contents] of Object.entries(records)) f.write(file, contents);
    g(f.repo, 'add', '-A');
    g(f.repo, 'commit', '-qm', 'Add closed records');
    const originalBase = otherCommit(f, 'tested base\n', 'Advance the original base');
    const tip = finish(f, FIRST, () => {
      f.write(APP, 'ticket app\n');
      // The ticket cannot make a strict tested base eligible for reuse.
      if (mode === 'strict') config(f.root, (cfg) => { cfg.checkCache = 'tickets-excluded'; });
    });

    let extra = '';
    if (mode === 'sibling path') {
      extra = 'mkdir -p "$1/tickets-old"\nprintf "setup\n" > "$1/tickets-old/setup.ts"\ngit -C "$1" add tickets-old/setup.ts\n';
    } else if (mode === 'config') {
      f.state('new-config.json', read(f.root, 'spec/config.json') + '\n');
      extra = `cp ${quote(join(f.scratch, 'new-config.json'))} "$1/spec/config.json"\ngit -C "$1" add spec/config.json\n`;
    }
    const newBaseFile = join(f.scratch, archiveRevision(SECOND));
    const diverge = mode === 'diverged' ? 'set -e\ngit -C "$1" reset --hard HEAD^\n' : '';
    f.state('action-1.sh', diverge + archive(f, SECOND, extra));

    const git = mode === 'unreadable paths' ? interceptGit(({ args, invoke }) => {
      if (!existsSync(newBaseFile) || !args.some((arg) => ['diff', 'diff-tree'].includes(arg))) return;
      const newBase = read(f.scratch, archiveRevision(SECOND)).trim();
      if (args.some((arg) => arg.includes(originalBase)) && args.some((arg) => arg.includes(newBase))) {
        return { ...invoke(), status: 128, stdout: '', stderr: 'fatal: changed paths are unavailable\n' };
      }
    }) : undefined;

    const request = () => merge(f);
    const out = await (mode === 'strict' ? asPerson(request) : request()).finally(() => git?.mockRestore());
    expect(out.code, `${mode}: ${out.stdout + out.stderr}`).toBe(0);
    const newBase = read(f.scratch, archiveRevision(SECOND)).trim();
    if (mode === 'diverged') expect(gitAt(f.repo, 'merge-base', '--is-ancestor', originalBase, newBase).status).toBe(1);
    const [first, fresh] = f.events();
    expect(f.events(), mode).toMatchObject([
      { label: 'tests', parents: `${originalBase} ${tip}` },
      { label: 'tests', parents: `${newBase} ${tip}` },
    ]);
    expect(main(f)).toBe(fresh?.head);
    expect(gitAt(f.repo, 'merge-base', '--is-ancestor', first?.head ?? '', 'main').status).toBe(1);
    expectArchived(f, records, [SECOND]);
    noCandidate(f);
  }
}, LIMIT);

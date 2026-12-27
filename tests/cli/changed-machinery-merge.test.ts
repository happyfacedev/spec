import { readdirSync, renameSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { tempDir } from '../helpers';
import { asPerson, personEnv } from '../person-terminal-helpers';
import { trackPinnedCli } from './machinery-fixture';
import { FIRST, LIMIT, branch, g, gitAt, main, project, read, type Project } from './merge-candidate-fixture';
import { ticket } from './short-route-fixture';
import { append, put, quote } from './stage-selection-fixture';

const PROP = 'PROP-201';
const PIN = '.spec/bin/spec.cjs';
const runningAsAgent = { ...personEnv(), CLAUDECODE: '1' };

function personNeeded(id: string, machinery: string) {
  return id + ': not merged, ' + id + ' changes spec\'s machinery (' + machinery + '); '
    + 'ask the person to run .spec/bin/spec merge ' + id + ' from their own terminal\n';
}

function doneBranch(f: Project, id: string, edit: () => void) {
  g(f.repo, 'switch', '-qc', branch(id));
  edit();
  g(f.repo, 'add', '-A');
  g(f.repo, 'commit', '-qm', id + ': complete the work\n\nSpec-Ticket: ' + id);
  const tip = g(f.repo, 'rev-parse', 'HEAD');
  g(f.repo, 'switch', '-q', 'main');
  return tip;
}

const agentMerge = (f: Project, id: string, ...args: string[]) =>
  f.spec(['merge', id, ...args], { env: runningAsAgent });

it('PIP-071/S2 Only a person merges machinery a branch changed', async () => {
  const named = 'TASK-900';
  const f = project({
    configure(cfg) { cfg.generated = { globs: ['spec/config.json'] }; },
    setup(dir) {
      trackPinnedCli(dir);
      put(dir, 'tickets/' + PROP + '.md', ticket(PROP, { status: 'done', touches: ['PRV-001'] }));
      put(dir, 'tickets/' + named + '.md', ticket(named, { status: 'done', touches: ['.spec/bin'] }));
    },
  });
  const base = main(f);
  const tip = doneBranch(f, PROP, () => {
    append(f.root, 'spec/roles/tester.md', '\nCover the changed result.\n');
    append(f.root, 'spec/config.json', '\n');
    f.write('src/a.ts', 'export const a = 1;\n');
  });
  doneBranch(f, named, () => { append(f.root, PIN, '\n// Update the pin\n'); });

  const declared = await agentMerge(f, named);
  expect.soft(declared.code, declared.stdout + declared.stderr).toBe(1);
  expect.soft(declared.stdout).toBe(personNeeded(named, '.spec/bin'));
  expect.soft(f.events()).toEqual([]);

  const refused = await agentMerge(f, PROP);
  expect.soft(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect.soft(refused.stdout).toBe(personNeeded(PROP, 'spec/config.json, spec/roles/tester.md'));
  expect.soft(refused.stderr).not.toMatch(/PROP-201: lint\b/);
  expect.soft(f.events()).toEqual([]);
  expect.soft(main(f)).toBe(base);
  if (main(f) !== base) return;

  const merged = await asPerson(() => f.spec(['merge', PROP], { env: personEnv() }));
  expect(merged.code, merged.stdout + merged.stderr).toBe(0);
  expect(merged.stdout).toMatch(/^PROP-201: merged \(/);
  expect(f.events()).toMatchObject([{ label: 'tests' }]);
  expect(g(f.repo, 'rev-parse', 'main^2')).toBe(tip);
}, LIMIT);

it('PIP-071/S3 Every candidate is checked before it is published', async () => {
  const file = 'tickets/TASK-101.md';
  const f = project({
    configure(cfg) {
      cfg.checkCache = 'tickets-excluded';
      cfg.checkCommands = ['sh merge-check.sh'];
    },
    setup(dir) { put(dir, file, ticket(FIRST, { status: 'done', touches: ['PRV-001'] })); },
  });
  f.write('merge-check.sh', f.command('check') + '\n');
  g(f.repo, 'add', 'merge-check.sh');
  g(f.repo, 'commit', '-qm', 'Record candidate checks');
  doneBranch(f, FIRST, () => { f.write('src/a.ts', 'export const a = 1;\n'); });

  f.state('new-ticket.md', ticket(FIRST, { status: 'done', touches: ['.spec/bin'] }));
  const advanced = join(f.scratch, 'new-base');
  f.state('action-2.sh', 'set -e\n'
    + 'cp ' + quote(join(f.scratch, 'new-ticket.md')) + ' "$1/' + file + '"\n'
    + 'git -C "$1" add -- ' + file + '\n'
    + 'git -C "$1" commit -qm "Declare machinery in the ticket on main"\n'
    + 'git -C "$1" rev-parse HEAD > ' + quote(advanced) + '\n');

  const refused = await agentMerge(f, FIRST);
  expect.soft(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect.soft(refused.stdout).toBe(personNeeded(FIRST, '.spec/bin'));
  expect.soft(f.events().map(({ label }) => label)).toEqual(['check', 'tests']);
  expect.soft(refused.stderr.match(/TASK-101: lint\b/g)).toHaveLength(1);
  expect.soft(main(f)).toBe(read(f.scratch, 'new-base').trim());
}, LIMIT);

it('PIP-071/S5 A rebuilt CLI and spec units are not machinery', async () => {
  const legacy = '.claude/skills/chat-spec';
  const f = project({
    configure(cfg) { cfg.generated = { globs: ['.spec/bin/**'] }; },
    setup(dir) {
      trackPinnedCli(dir);
      for (const file of readdirSync(join(dir, 'spec'))) {
        renameSync(join(dir, 'spec', file), join(dir, legacy, file));
      }
      rmdirSync(join(dir, 'spec'));
      put(dir, 'tickets/PROP-202.md', ticket('PROP-202', { status: 'done', touches: ['PRV-001'] }));
    },
  });
  const id = 'PROP-202';
  const tip = doneBranch(f, id, () => {
    f.write('src/a.ts', 'export const a = 1;\n');
    append(f.root, PIN, '\n// Rebuilt CLI\n');
    append(f.root, legacy + '/modules/providers/contracts.md', '\n');
  });
  const merged = await f.spec(['merge', id], { specRoot: join(f.root, legacy), env: runningAsAgent });
  expect(merged.code, merged.stdout + merged.stderr).toBe(0);
  expect(merged.stdout).toMatch(/^PROP-202: merged \(/);
  expect(f.events()).toMatchObject([{ label: 'tests' }]);
  expect(g(f.repo, 'rev-parse', 'main^2')).toBe(tip);
}, LIMIT);

it("PIP-071/S7 Changes that cannot be read stop an agent's merge", async () => {
  const f = project({ setup(dir) {
    put(dir, 'tickets/TASK-101.md', ticket(FIRST, { status: 'done', touches: ['PRV-001'] }));
  } });
  const base = main(f);
  const unrelated = g(f.repo, 'commit-tree', 'main^{tree}', '-m', 'Unrelated ticket history');
  g(f.repo, 'branch', branch(FIRST), unrelated);
  expect(gitAt(f.repo, 'merge-base', 'main', branch(FIRST)).status).toBe(1);

  const refused = await agentMerge(f, FIRST);
  expect.soft(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect.soft(refused.stdout).toMatch(/^TASK-101: not merged, could not publish the merge: .+\n$/);
  expect.soft(refused.stderr).not.toMatch(/TASK-101: lint\b/);
  expect.soft(f.events()).toEqual([]);
  expect.soft(main(f)).toBe(base);
}, LIMIT);

it('PIP-071/S9 The touches come from the ticket store in use', async () => {
  const inside = 'alternate-tickets';
  const outside = tempDir('spec-external-machinery-tickets-');
  const internalTask = 'TASK-901';
  const externalTask = 'TASK-902';
  const done = (id: string) => ticket(id, { status: 'done', touches: ['.spec/bin'] });
  const f = project({
    configure(cfg) { cfg.generated = { globs: ['.spec/bin/**'] }; },
    setup(dir) {
      trackPinnedCli(dir);
      put(dir, inside + '/' + internalTask + '.md', done(internalTask));
      put(outside, externalTask + '.md', done(externalTask));
    },
  });
  for (const [id, store] of [[internalTask, inside], [externalTask, outside]] as const) {
    const base = main(f);
    doneBranch(f, id, () => { append(f.root, PIN, '\n// Regenerated for ' + id + '\n'); });
    const refused = await agentMerge(f, id, '--tickets', store);
    expect.soft(refused.code, store + '\n' + refused.stdout + refused.stderr).toBe(1);
    expect.soft(refused.stdout, store).toBe(personNeeded(id, '.spec/bin'));
    expect.soft(refused.stderr).not.toContain(id + ': lint');
    expect.soft(main(f), store).toBe(base);
  }
  expect.soft(f.events()).toEqual([]);
}, LIMIT);

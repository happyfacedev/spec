// WSP-007/S31 (PROP-312): only a person lands a task that names machinery. A request is a person's as
// INS-025/R4 reads it, the way the bypass-approval tests simulate it (tests/person-terminal-helpers.ts).
import { expect, it } from 'vitest';
import { personEnv, withTerminal } from '../person-terminal-helpers';
import { MACHINERY_TASK as ID } from './machinery-fixture';
import { FIRST, finish, g, gitAt, noCandidate, project, type Project } from './merge-candidate-fixture';
import { ticket } from './short-route-fixture';
import { put } from './stage-selection-fixture';

const NAMED = ['spec/config.json', '.spec/bin'];
const TICKET = `tickets/${ID}.md`;
const REFUSED = `${ID}: not merged, ${ID} changes spec's machinery (spec/config.json, .spec/bin); `
  + `ask the person to run .spec/bin/spec merge ${ID} from their own terminal`;

type Terminal = { stdin: boolean; stderr: boolean };
const TERMINAL: Terminal = { stdin: true, stderr: true };
const request = (f: Project, ids: string[], env: NodeJS.ProcessEnv, terminal: Terminal) =>
  withTerminal(terminal, () => f.spec(['merge', ...ids], { env }));
const merged = (f: Project, id: string) => gitAt(f.repo, 'merge-base', '--is-ancestor', `ticket/${id}`, 'main').status === 0;
const gated = (f: Project, id: string) => f.events().filter((event) => event.trailers.includes(`Spec-Ticket: ${id}`));

it('WSP-007/S31 Only a person lands a task that names machinery', async () => {
  const f = project({ setup(root) { put(root, TICKET, ticket(ID, { touches: NAMED })); } });
  finish(f, FIRST);
  g(f.repo, 'checkout', '-qb', `ticket/${ID}`);
  put(f.repo, TICKET, ticket(ID, { status: 'done', touches: NAMED }));
  g(f.repo, 'add', '-A');
  g(f.repo, 'commit', '-qm', `${ID}: work\n\nSpec-Ticket: ${ID}`);
  g(f.repo, 'checkout', '-q', 'main');

  const agent = { ...personEnv(), CLAUDECODE: '1' };
  const first = await request(f, [ID, FIRST], agent, TERMINAL);
  const lines = first.stdout.split('\n');
  expect.soft(first.code, first.stdout + first.stderr).toBe(1);
  expect.soft(lines).toContain(REFUSED);
  expect.soft(lines.some((line) => line.startsWith(`${FIRST}: merged (`)), first.stdout).toBe(true);
  expect.soft(merged(f, FIRST)).toBe(true);
  expect.soft(merged(f, ID)).toBe(false);
  expect.soft(first.stderr).not.toContain(`${ID}: lint`);
  expect.soft(gated(f, ID), 'no gate runs for the refused task').toEqual([]);
  noCandidate(f);

  // The ticket as filed on the base branch decides, whatever its branch says.
  g(f.repo, 'checkout', '-q', `ticket/${ID}`);
  put(f.repo, TICKET, ticket(ID, { status: 'done', touches: ['PRV-001'] }));
  g(f.repo, 'commit', '-qm', `${ID}: retarget\n\nSpec-Ticket: ${ID}`, '--', TICKET);
  g(f.repo, 'checkout', '-q', 'main');
  const tip = g(f.repo, 'rev-parse', 'main');
  const refusals: [string, NodeJS.ProcessEnv, Terminal][] = [
    ['edited on its branch', agent, TERMINAL],
    ['no marker, standard input not a terminal', personEnv(), { stdin: false, stderr: true }],
  ];
  for (const [label, env, terminal] of refusals) {
    const out = await request(f, [ID], env, terminal);
    expect.soft(out.code, label).toBe(1);
    expect.soft(out.stdout, label).toBe(REFUSED + '\n');
    expect.soft(out.stderr, label).not.toContain(`${ID}: lint`);
    expect.soft(g(f.repo, 'rev-parse', 'main'), label).toBe(tip);
  }
  expect.soft(gated(f, ID)).toEqual([]);

  const person = await request(f, [ID], personEnv(), TERMINAL);
  expect(person.code, person.stdout + person.stderr).toBe(0);
  expect(person.stdout).toMatch(new RegExp(`^${ID}: merged \\(`));
  expect(gated(f, ID).some((event) => event.label === 'tests'), 'the ordinary merge gate ran').toBe(true);
  expect(merged(f, ID)).toBe(true);
}, 120_000);

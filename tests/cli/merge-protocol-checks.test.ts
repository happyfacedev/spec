import { expect, it } from 'vitest';
import { asPerson } from '../person-terminal-helpers';
import { FIRST, LIMIT, finish, g, main, merge, noCandidate, project, read } from './merge-candidate-fixture';
import { evidence, protocol } from './protocol-check-fixture';
import { config, quote } from './stage-selection-fixture';

const command = 'sh check-protocol.sh';
const configured = (name = command) => protocol(name, ['locks/**']);

it.each(['failure', 'success', 'removes entry', 'replaces command'] as const)(
  'PIP-036/S10 Gates a nonmatching candidate when the protocol case is %s',
  async (kind) => {
    const f = project({ configure(cfg) {
      cfg.checkCommands = [configured(), protocol('sh check-turns.sh', ['turns/**'])];
    } });
    f.write('check-protocol.sh', `${f.command('protocol')}\n` + (kind === 'failure'
      ? `printf '%s\\n' ${quote(evidence())}\nexit 1\n` : ''));
    f.write('check-turns.sh', `${f.command('turns')}\n`);
    g(f.repo, 'add', '--', 'check-protocol.sh', 'check-turns.sh');
    g(f.repo, 'commit', '-qm', 'Install protocol check');
    const tip = finish(f, FIRST, () => {
      f.write('src/new-protocol.ts', 'export const newProtocol = true;\n');
      if (kind === 'removes entry') config(f.root, (cfg) => { delete cfg.checkCommands; });
      if (kind === 'replaces command') config(f.root, (cfg) => { cfg.checkCommands = [configured('exit 44')]; });
    });
    const base = main(f);
    const request = () => merge(f);
    const out = await (kind === 'removes entry' || kind === 'replaces command' ? asPerson(request) : request());
    expect.soft(out.code, out.stdout + out.stderr).toBe(kind === 'failure' ? 1 : 0);
    const events = f.events();
    expect.soft(events.map(({ label }) => label), out.stdout + out.stderr)
      .toEqual(kind === 'failure' ? ['protocol'] : ['protocol', 'turns', 'tests']);
    const expected = { checkBase: base, parents: `${base} ${tip}`, main: base };
    expect.soft(events[0]).toMatchObject(expected);
    if (kind === 'failure') {
      expect.soft(out.stdout).toContain('check failed: ' + command);
      expect.soft(main(f)).toBe(base);
    } else {
      expect.soft(events[1]).toMatchObject(expected);
      expect.soft(main(f)).toBe(events[0]?.head);
    }
    noCandidate(f);
  }, LIMIT,
);

it('PIP-036/S10 A retry takes each protocol check from the new attempt base', async () => {
  const nextCommand = 'sh check-new.sh';
  const f = project({ configure(cfg) { cfg.checkCommands = [configured()]; } });
  f.write('check-protocol.sh', `${f.command('old-protocol')}\n`);
  f.write('check-new.sh', `${f.command('new-protocol')}\n`);
  g(f.repo, 'add', '--', 'check-protocol.sh', 'check-new.sh');
  g(f.repo, 'commit', '-qm', 'Install protocol scripts');
  const tip = finish(f, FIRST, () => { f.write('src/new-protocol.ts', 'export {};\n'); });
  const base = main(f);
  const oldConfig = JSON.parse(read(f.root, 'spec/config.json')) as Record<string, unknown>;
  const newConfig = JSON.stringify({ ...oldConfig, checkCommands: [configured(nextCommand)] });
  f.state('action-2.sh', `printf '%s\\n' ${quote(newConfig)} > "$1/spec/config.json"\n`
    + 'git -C "$1" add -- spec/config.json\ngit -C "$1" commit -qm "Move main to a new protocol command"\n');
  const out = await merge(f);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  const events = f.events();
  const newBase = g(f.repo, 'rev-parse', 'main^1');
  expect(newBase).not.toBe(base);
  expect(events).toMatchObject([
    { label: 'old-protocol', checkBase: base, parents: `${base} ${tip}`, main: base },
    { label: 'tests', head: events[0]?.head },
    { label: 'new-protocol', checkBase: newBase, parents: `${newBase} ${tip}`, main: newBase },
    { label: 'tests', head: events[2]?.head },
  ]);
  expect(main(f)).toBe(events[2]?.head);
  noCandidate(f);
}, LIMIT);

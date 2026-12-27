import { expect, it } from 'vitest';
import { report } from '../helpers';
import { git } from '../../src/io/git';
import { atHour } from './merge-order-fixture';
import { PROP, SECOND, config, delegate, fixture, g, invoke, next, read, replace, ticket, ticketPath, tree, wait, write } from './next-waits-fixture';
import { overlapTicket, setState } from './overlap-fixture';

const file = 'spec/modules/settings/features/SET-002-manage-api-keys.md';
const unit = 'SET-002/R3';
const original = '- R3: Show a receipt when a key changes.';
const firstRule = '- R3: Show a receipt when a key is added.';
const secondRule = '- R3: Show a receipt when a key is deleted.';

it('PIP-060/S24 Two tickets that change one rule at the same time lose neither change', async () => {
  for (const landed of [false, true]) {
    const fx = fixture('parallel-rule-changes', [PROP, SECOND], (dir) => {
      const coverage = { testResults: [{ assertionResults: [
        { title: 'SET-002/S1 Add a key', status: 'failed', failureMessages: ['AssertionError: the receipt is missing'] },
        { title: 'SET-002/S2 Delete a key', status: 'passed' },
      ] }] };
      config(dir, { testCommand: `printf '%s' '${JSON.stringify(coverage)}' > "{report}"` });
      replace(dir, file, '## Rules\nNone', '## Rules\n' + original);
      for (const id of [PROP, SECOND]) write(dir, ticketPath(id), overlapTicket(id, { touches: [unit] }));
    });
    const first = tree(fx, PROP);
    const second = tree(fx, SECOND);
    for (const [dir, id, hour, rule] of [[first, PROP, 8, firstRule], [second, SECOND, 10, secondRule]] as const) {
      replace(dir, file, original, rule);
      setState(dir, id, {
        status: 'in_progress', stage: 'tester', touches: [unit], changed: [unit],
        history: atHour(id, hour, 'spec-writer', 'spec-review'),
      }, file);
    }
    setState(second, SECOND, { status: 'done', touches: [unit], changed: [unit], history: atHour(SECOND, 10) });
    expect(git(fx.repo, ['merge-tree', '--write-tree', 'ticket/' + PROP, 'ticket/' + SECOND]).code).toBe(1);
    if (landed) g(fx.repo, 'merge', '-q', '--ff-only', 'ticket/' + SECOND);

    const recorded = await invoke(first, ['ticket', 'advance', PROP], {
      stdin: report(`role: tester\nticket: ${PROP}\nresult: done\nsummary: Tested the rule change`),
    });
    expect(recorded.code, recorded.stderr || recorded.stdout).toBe(0);
    expect(ticket(first, PROP)?.history.at(-1)).toMatchObject({ role: 'tester', result: 'done' });

    const out = await next(fx.repo, PROP);
    if (!landed) {
      const held = wait(out, PROP, 'overlap');
      expect(held.blockers).toContainEqual(expect.objectContaining({ text: SECOND + ' is done; merge ticket/' + SECOND + ' first' }));
      expect(ticket(first, PROP)).toMatchObject({ status: 'open', stage: null });
    } else {
      const started = delegate(out, PROP, 'implementer');
      expect(started.task).toContain(file);
      expect(started.task).toContain(unit);
      expect(read(first, file)).toMatch(/^<<<<<<<[^\n]*\n[\s\S]*^- R3: Show a receipt when a key is added\.$[\s\S]*^=======$[\s\S]*^- R3: Show a receipt when a key is deleted\.$[\s\S]*^>>>>>>>/m);
      expect(g(fx.repo, 'show', 'main:' + file).split('\n')).toContain(secondRule);
    }
  }
}, 120_000);

import { expect, it } from 'vitest';
import { report } from '../helpers';
import { safeJson } from './build-lane-fixture';
import { ticket, tree } from './next-waits-fixture';
import { FULL, approval, routeFixture, writer } from './short-route-fixture';
import { cli, entry, put, TIMEOUT } from './stage-selection-fixture';

it('PIP-036/S15 A spec-owned model mismatch goes back to the spec-writer', async () => {
  const rule = 'PRV-002/R2';
  const cases = [
    ['tester', 'models/workspace/turns.qnt', 'module turns {}\n'],
    ['implementer', 'models/pipeline/order.invariants.ts', 'export const invariants = [];\n'],
  ] as const;
  for (const [role, model, content] of cases) {
    const history = [writer('full'), approval(), ...(role === 'implementer' ? [entry('tester')] : [])];
    const f = routeFixture(FULL, { stage: role, lane: 'full', history }, {
      setup(dir) { put(dir, model, content); },
      configure(cfg) { cfg.specGlobs = ['models/**/*.qnt', 'models/**/*.invariants.ts']; },
    });
    const worktree = tree(f.fx, FULL);
    const blocker = { text: 'Correct the predicates in ' + model, cites: [rule] };
    const message = report([
      'role: ' + role, 'ticket: ' + FULL, 'result: blocked', 'summary: Model and spec disagree',
      'blockers: ' + JSON.stringify([blocker]),
    ].join('\n'));
    const blocked = await cli(worktree, 'spec', message, ['ticket', 'advance', FULL, '--format', 'json']);
    expect(blocked.code, blocked.stdout + blocked.stderr).toBe(0);
    expect(safeJson(blocked.stdout), role).toMatchObject({ status: 'blocked', next: null });
    const question = ticket(worktree, FULL)?.questions.find((item) => item.kind === 'blocker' && item.answer === null);
    if (!question) throw new Error('No open question for ' + model);
    expect(question.text, role).toContain(model);
    expect(question.cites, role).toContain(rule);

    const answered = await cli(worktree, 'spec', '', ['ticket', 'answer', FULL, question.id, 'Update the model with the spec',
      '--back', 'spec-writer', '--format', 'json']);
    expect(answered.code, answered.stdout + answered.stderr).toBe(0);
    expect(safeJson(answered.stdout), role).toMatchObject({ next: 'spec-writer' });
    const next = await f.fx.spec('', 'next', FULL, '--format', 'json');
    expect(next.code, next.stdout + next.stderr).toBe(0);
    expect(safeJson(next.stdout), role).toMatchObject({ role: 'spec-writer' });
  }
}, TIMEOUT);

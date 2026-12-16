// Two pure predicates of src/core/report.ts that decide a hand-off's outcome. The stage-order explorer can reach
// them only through a whole ticket, where their inputs (check commands, stubs) are fixed by the fixture; a table
// of every combination checks each term of the rule directly.
import { describe, expect, it } from 'vitest';
import { followsHandoff, treePasses } from '../../src/core/report';
import type { HistoryEntry } from '../../src/core/schemas';
import type { TestRun } from '../../src/core/test-report';

const green: TestRun = { exitCode: 0, error: null, tests: [{ name: 'PRV-001/S1 Streams', status: 'passed' }] };
const entry = (role: HistoryEntry['role'], result: HistoryEntry['result'], more: Partial<HistoryEntry> = {}): HistoryEntry =>
  ({ at: 't', role, result, summary: 'x', verdict: null, assumed: [], ...more });
const handOff = entry('implementer', 'blocked', { blockers: [{ text: 'The test is wrong', cites: ['PRV-001/S1'], tests: true }] });

describe('treePasses (PIP-008/R14)', () => {
  it('passes only when the run passes, no stub is left and no check command failed', () => {
    for (const run of [green, null, { ...green, exitCode: 1 }, { ...green, tests: [{ name: 'a', status: 'failed' as const }] }]) {
      for (const stubs of [[], ['src/a.ts']]) {
        for (const checks of [[], ['npm run lint failed']]) {
          const expected = run === green && stubs.length === 0 && checks.length === 0;
          expect(treePasses(run, stubs, checks), JSON.stringify({ run: run === green, stubs, checks })).toBe(expected);
        }
      }
    }
  });
});

describe('followsHandoff (PIP-008/R14)', () => {
  it('is true when the last implementer or reviewer stage is a hand-off', () => {
    expect(followsHandoff([entry('spec-writer', 'done'), handOff])).toBe(true);
    expect(followsHandoff([handOff, entry('tester', 'done')])).toBe(true);
  });

  it('is false for an empty history, a plain block, a done stage or a later reviewer', () => {
    expect(followsHandoff([])).toBe(false);
    expect(followsHandoff([entry('implementer', 'blocked')])).toBe(false);
    expect(followsHandoff([handOff, entry('implementer', 'done')])).toBe(false);
    expect(followsHandoff([handOff, entry('reviewer', 'done', { verdict: 'changes' })])).toBe(false);
  });

  it('does not count a reopened entry as a stage', () => {
    expect(followsHandoff([handOff, entry('tester', 'done'), entry('implementer', 'reopened')])).toBe(true);
    expect(followsHandoff([handOff, entry('reviewer', 'reopened')])).toBe(true);
    expect(followsHandoff([entry('implementer', 'done'), entry('reviewer', 'reopened')])).toBe(false);
  });
});

// Helpers of src/core/pipeline.ts that only `spec plan`, `spec next` and `spec merge` call. The stage-order
// explorer (models/) never reaches them: they take no history and build no report, so a plain table and a
// property over a grid of inputs check them better than exploration would.
import { describe, expect, it } from 'vitest';
import { compareIds } from '../../src/core/ids';
import { changesFiles, compareStarts, missingStartEvidence } from '../../src/core/pipeline';
import { ROLES } from '../../src/core/schemas';

describe('changesFiles (PIP-002/R2)', () => {
  it('names the stages that may change files: spec-writer, tester and implementer', () => {
    const changing = ROLES.filter((role) => changesFiles(role));
    expect(changing).toEqual(ROLES.filter((role) => role === 'spec-writer' || role === 'tester' || role === 'implementer'));
    expect(changing).toHaveLength(3);
  });

  it('is false for the read-only stages and for no stage', () => {
    expect(changesFiles('reviewer')).toBe(false);
    expect(changesFiles('spec-review')).toBe(false);
    expect(changesFiles(null)).toBe(false);
  });
});

describe('missingStartEvidence (PIP-027/S8, PIP-002/R2)', () => {
  it('names the ticket whose first-stage start evidence is unavailable', () => {
    expect(missingStartEvidence('PROP-201')).toBe('PROP-201: first-stage start evidence is unavailable');
    expect(missingStartEvidence('TASK-1')).toBe('TASK-1: first-stage start evidence is unavailable');
  });
});

describe('compareStarts (PIP-002/R2, PIP-027/R1)', () => {
  const times = [0, 1, 2, 1000, 1000.5, 1_700_000_000_000];
  const ids = ['PROP-9', 'PROP-10', 'PROP-201', 'TASK-1', 'BUG-3'];
  const cases = times.flatMap((a) => ids.flatMap((aId) => times.flatMap((b) => ids.map((bId) => ({ a, aId, b, bId })))));

  it('orders by first stage start, then by ticket ID when tied', () => {
    for (const { a, aId, b, bId } of cases) {
      const order = compareStarts(a, aId, b, bId);
      if (a < b) expect(order).toBe(-1);
      else if (a > b) expect(order).toBe(1);
      else expect(Math.sign(order)).toBe(Math.sign(compareIds(aId, bId)));
    }
  });

  it('is antisymmetric, and zero only for the same ticket at the same start', () => {
    for (const { a, aId, b, bId } of cases) {
      expect(Math.sign(compareStarts(a, aId, b, bId)) + 0).toBe(0 - Math.sign(compareStarts(b, bId, a, aId)));
      expect(compareStarts(a, aId, b, bId) === 0).toBe(a === b && aId === bId);
    }
  });

  it('sorts ticket 9 before ticket 10 when they started together, as IDs do', () => {
    expect(compareStarts(5, 'PROP-9', 5, 'PROP-10')).toBeLessThan(0);
    expect(compareStarts(5, 'PROP-10', 5, 'PROP-9')).toBeGreaterThan(0);
  });
});

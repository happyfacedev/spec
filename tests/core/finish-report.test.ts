// PIP-018/R3, R9: the third refused report is kept. `true` is the mode both production callers use: `ticket advance` intake and,
// through it, the finish hook (INS-020/R7).
import { describe, expect, it } from 'vitest';
import { type FinishReportOps, MAX_BOUNCES, finishReport } from '../../src/core/finish-report';

describe('PIP-018 finish report intake', () => {
  it('PIP-018/S4 (R3, R9) the third refused message is kept, never the fourth', () => {
    const kept: string[] = [];
    let attempts = 0;
    const ops: FinishReportOps = {
      current: () => 'TASK-101',
      running: () => 'implementer',
      checkReport: () => ({ ok: false, problems: ['wrong'], report: null }),
      bounce: () => ++attempts,
      keepRefused: (_role, _ticket, message) => void kept.push(message),
    };
    const message = '```report\nrole: implementer\nticket: TASK-101\nresult: done\nsummary: x\n```';
    const results = [1, 2, 3, 4].map(() => finishReport('implementer', message, null, 'TASK-101', ops, true));
    expect(results.map((r) => [r.attempt, r.kept])).toEqual([[1, false], [2, false], [3, true], [4, true]]);
    expect(MAX_BOUNCES).toBe(3);
    expect(kept).toHaveLength(2);
  });
});

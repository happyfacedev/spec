import type { Ticket } from '../../src/core/model';

/** Direct planner fixtures have no checkout or stage-start file. Supply their synthetic timing. */
export function fixtureStartOf({ data }: Ticket): number | null {
  const first = data.history[0];
  if (first) return Date.parse(first.at) - (first.duration_s ?? 0) * 1000;
  if (data.status === 'in_progress') return Date.parse('2026-10-27T09:00:00Z');
  return data.status === 'done' ? null : Number.POSITIVE_INFINITY;
}

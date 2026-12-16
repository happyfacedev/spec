import type { TicketFrontmatter } from './schemas';

type AbsorptionState = Pick<TicketFrontmatter, 'status' | 'absorbed_into' | 'resolved_by'>;
type AbsorptionEnd = { kind: 'ticket' | 'resolution' | 'missing' | 'cycle' | 'no-reason'; id: string };

/** Read the chain without rewriting it. A repeated ID is the first ticket in the cycle from this start. */
export function absorptionEnd(start: string, lookup: (id: string) => AbsorptionState | undefined): AbsorptionEnd {
  const seen = new Set<string>();
  let id = start;
  while (!seen.has(id)) {
    seen.add(id);
    const ticket = lookup(id);
    if (ticket === undefined) return { kind: 'missing', id };
    if (ticket.status !== 'absorbed') return { kind: 'ticket', id };
    if (ticket.resolved_by !== undefined) return { kind: 'resolution', id: ticket.resolved_by };
    if (ticket.absorbed_into === undefined) return { kind: 'no-reason', id };
    id = ticket.absorbed_into;
  }
  return { kind: 'cycle', id };
}

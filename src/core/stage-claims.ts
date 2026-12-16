// PIP-038: claims a spec-writer's report makes that the stage's own spec edits and `spec impact` can contradict.
// Both checks are deterministic and run at check-report, so the spec review never has to find them (models/ROUNDS.md).
import { classifyId, compareIds } from './ids';
import { computeImpact } from './impact';
import type { Spec, Ticket } from './model';
import { owningFeature } from './scope';
import type { UnitIndex } from './units';

const MAX_NAMED = 12;

/** "A, B and 3 more": names at most `limit` IDs and counts the rest. */
export function nameSome(ids: readonly string[], limit = MAX_NAMED): string {
  const shown = ids.slice(0, limit).join(', ');
  return ids.length > limit ? `${shown} and ${ids.length - limit} more` : shown;
}

/**
 * PIP-038/R1: whether the branch edits `id` or something it holds. A feature holds its scenarios and
 * rules, a contract its members (and a member its contract); every other unit stands for itself.
 */
export function editBacks(id: string, edited: ReadonlySet<string>): boolean {
  if (edited.has(id)) return true;
  const kind = classifyId(id);
  if (kind === 'feature') {
    for (const e of edited) if (owningFeature(e) === id) return true;
    return false;
  }
  if (kind === 'contract' || kind === 'field') {
    for (const e of edited) if (e.startsWith(`${id}.`) || id.startsWith(`${e}.`)) return true;
  }
  return false;
}

/**
 * PIP-038/R1: the units a report lists as changed that exist in the spec and that the branch does not edit,
 * against the merge base. A listed ID that names no unit is the report's own `cites` problem.
 */
export function unbackedChanges(changed: readonly string[], edited: readonly string[], index: Pick<UnitIndex, 'byId'>): string[] {
  const set = new Set(edited);
  return [...new Set(changed)].filter((id) => !id.includes('#') && index.byId.has(id) && !editBacks(id, set)).sort(compareIds);
}

export function ledgerProblem(unbacked: readonly string[]): string[] {
  if (unbacked.length === 0) return [];
  const them = unbacked.length === 1 ? 'it' : 'them';
  return [`changed lists ${unbacked.length} unit${unbacked.length === 1 ? '' : 's'} the branch does not edit: ${nameSome(unbacked)}; remove ${them} from changed, or make the change`];
}

/** The features `spec impact` reaches for the ticket once the stage's own edits count as its changes. */
export function reachedFeatures(spec: Spec, index: UnitIndex, ticket: Ticket, extraChanged: readonly string[]): string[] {
  const scoped: Ticket = { ...ticket, data: { ...ticket.data, changed: [...new Set([...ticket.data.changed, ...extraChanged])] } };
  const impact = computeImpact(spec, index, ticket.id, scoped);
  return [...new Set([...impact.mustChange, ...impact.reverify].map((i) => i.id).filter((id) => classifyId(id) === 'feature'))].sort(compareIds);
}

/**
 * PIP-038/R2: a C1 item that says no neighbour is affected, while `spec impact` reaches features the stage
 * leaves as they are. The writer cites what shows each still holds, or changes it.
 */
export function neighbourProblem(c1Outcome: string | undefined, reached: readonly string[]): string[] {
  if (c1Outcome !== 'na' || reached.length === 0) return [];
  const one = reached.length === 1;
  return [`checklist C1 is na, but spec impact reaches ${reached.length} feature${one ? '' : 's'} (${nameSome(reached, 5)}); cite the scenarios that show ${one ? 'it still holds' : 'they still hold'}, or change ${one ? 'it' : 'them'} too`];
}

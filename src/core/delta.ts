// What a ticket's branch changed in the spec: units added, changed or removed between two versions,
// compared by ID and text. Test-first stages and briefs read it, so no role has to copy the list.
import { maskProseCites, shortRuleCites } from './citations';
import { classifyId, idOccurrences, parseContractRef, sortIds } from './ids';
import type { Scenario, Unit } from './model';
import { type UnitIndex, statusOf } from './units';

export interface SpecDelta {
  /** The version compared against, e.g. the merge base with the base branch. */
  readonly base: string;
  readonly added: readonly string[];
  readonly changed: readonly string[];
  /** In the base, gone now or moved to another feature (PIP-014/R9). A unit is retired, never deleted, so check-report questions each one. */
  readonly removed: readonly string[];
  /**
   * Units whose wording changed but whose behaviour did not, so no red test: a scenario's title
   * over the same steps, a screen's layout over the same states and copy.
   */
  readonly reworded: readonly string[];
  /**
   * Retirement undone, which is never allowed: scenario and rule numbers taken off their feature's
   * `retired` list, and removed units made live again (a new unit takes a new ID).
   */
  readonly unretired: readonly string[];
}

export const EMPTY_DELTA: SpecDelta = { base: '', added: [], changed: [], removed: [], reworded: [], unretired: [] };

/**
 * What a unit says, compared across versions. A scenario is its steps; its title is wording. A
 * screen is its states and copy; its layout describes how it looks, which no test checks (X133).
 */
function substance(u: Unit): string {
  if (u.type === 'scenario') return u.steps.map((s) => `${s.text}\n${norm(s.attachment)}`).join('\n');
  if (u.type === 'screen') return norm(u.text.replace(/^## Layout\n[\s\S]*?(?=^## |(?![\s\S]))/m, ''));
  return norm(u.text);
}

const norm = (text: string): string =>
  text
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .trim();

/** The tombstone a scenario or rule leaves under its old ID when it moves to another feature. */
const isMoved = (u: Unit): boolean => (u.type === 'scenario' || u.type === 'rule') && u.supersededBy !== undefined;

export function specDelta(base: string, before: UnitIndex, after: UnitIndex): SpecDelta {
  const added: string[] = [];
  const changed: string[] = [];
  const reworded: string[] = [];
  const removed = [...before.byId.keys()].filter((id) => !after.byId.has(id));
  for (const [id, u] of after.byId) {
    const old = before.byId.get(id);
    if (isMoved(u)) {
      if (old && !isMoved(old)) removed.push(id);
    } else if (!old) added.push(id);
    else if (substance(old) !== substance(u)) changed.push(id);
    else if (norm(old.text) !== norm(u.text) && (u.type === 'scenario' || u.type === 'screen')) reworded.push(id);
  }
  const unretired: string[] = [];
  for (const old of before.byId.values()) {
    const now = after.byId.get(old.id);
    if (!now) continue;
    if (statusOf(old, before.byId) === 'removed' && statusOf(now, after.byId) !== 'removed') unretired.push(old.id);
    if (old.type !== 'feature' || now.type !== 'feature') continue;
    for (const r of old.retired) if (!now.retired.some((x) => x.id === r.id)) unretired.push(`${old.id}/${r.id}`);
  }
  return { base, added: sortIds(added), changed: sortIds(changed), removed: sortIds(removed), reworded: sortIds(reworded), unretired: sortIds(unretired) };
}

/** Scenarios and rules the branch moved, old ID to new; moves the base already records are left out (PIP-068/R1). */
export function branchMoves(before: UnitIndex, after: UnitIndex): Map<string, string> {
  const moves = new Map<string, string>();
  for (const [id, now] of after.byId) {
    const old = before.byId.get(id);
    if (old && !isMoved(old) && (now.type === 'scenario' || now.type === 'rule') && now.supersededBy) moves.set(id, now.supersededBy.id);
  }
  return moves;
}

/** PIP-068/R2: the steps as written, but with each live scenario or rule cite as the full ID the branch's moves give it. */
export function stepsAfterMoves(scenario: Scenario, moves: ReadonlyMap<string, string>): string {
  const text = scenario.steps.map((step) => `${step.text}\n${step.attachment}`).join('\n');
  const visible = maskProseCites(text);
  const cites = [
    ...[...idOccurrences(visible)].map((match) => ({ offset: match.index, written: match[0], id: match[0] })),
    ...shortRuleCites(visible, scenario.feature).map(({ offset, short, id }) => ({ offset, written: short, id })),
  ].sort((a, b) => b.offset - a.offset);
  return cites.reduce((out, { offset, written, id }) =>
    out.slice(0, offset) + (moves.get(id) ?? id) + out.slice(offset + written.length), text);
}

/** PIP-014/R7: a hint, not a claim that the steps have the same meaning. */
export function wordingCandidates(delta: SpecDelta, before: UnitIndex, after: UnitIndex): string[] {
  const values = (scenario: Scenario): string => {
    const text = scenario.steps.map((step) => `${step.text}\n${step.attachment}`).join('\n');
    const quotes = /"(?:\\.|[^"\\])*"|(?<!\p{L})'(?:\\.|[^'\\])*'|“[^”]*”|‘[^’]*’|`[^`]*`/gu;
    const tokens = [...text.matchAll(quotes)];
    const unquoted = text.replace(quotes, (quote) => ' '.repeat(quote.length));
    tokens.push(...idOccurrences(unquoted));
    const withoutIds = [...idOccurrences(unquoted)].reverse().reduce((s, id) =>
      s.slice(0, id.index) + ' '.repeat(id[0].length) + s.slice(id.index + id[0].length), unquoted);
    tokens.push(...withoutIds.matchAll(/(?<![\w.])[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?(?!\w)/gi));
    return JSON.stringify(tokens.sort((a, b) => a.index - b.index).map((token) => token[0]));
  };
  return delta.changed.filter((id) => {
    const old = before.byId.get(id);
    const now = after.byId.get(id);
    return old?.type === 'scenario' && now?.type === 'scenario' && values(old) === values(now);
  });
}

/** Contracts whose delta entry describes member edits, not edits to their own text. */
export function memberOnlyContracts(d: SpecDelta, before: UnitIndex, after: UnitIndex): ReadonlySet<string> {
  const parents = new Set([...d.added, ...d.changed, ...d.removed]
    .filter((id) => classifyId(id) === 'field').map((id) => parseContractRef(id).entity));
  return new Set(d.changed.filter((id) => {
    if (!parents.has(id)) return false;
    const old = before.byId.get(id);
    const now = after.byId.get(id);
    return old?.type === 'contract' && now?.type === 'contract' && norm(old.headText) === norm(now.headText);
  }));
}

/** Removed scenarios: their tests go too, or they would test behaviour the spec no longer has. */
export function removedScenarios(d: SpecDelta): string[] {
  return d.removed.filter((id) => classifyId(id) === 'scenario');
}

/** Scenarios removed from their feature and recorded in its retired list. */
export function retiredScenarios(d: SpecDelta, after: UnitIndex): string[] {
  return removedScenarios(d).filter((id) => {
    const [featureId = '', number] = id.split('/');
    const feature = after.byId.get(featureId);
    return feature?.type === 'feature' && feature.retired.some((entry) => entry.id === number);
  });
}

/** Added, changed and reworded units except features and modules, whose text changes with any part. */
export function deltaUnits(d: SpecDelta): string[] {
  return sortIds([...d.added, ...d.changed, ...d.reworded].filter((id) => !['feature', 'module'].includes(classifyId(id) ?? '')));
}

/** The scenarios a change adds or alters: the behaviour its tests must show failing first. A reworded one is not among them. */
export function deltaScenarios(d: SpecDelta): string[] {
  return sortIds([...d.added, ...d.changed].filter((id) => classifyId(id) === 'scenario'));
}

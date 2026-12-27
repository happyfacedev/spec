// A ticket's scope and shared contract matching for scope gaps.
import { classifyId, parseContractRef, refsMatch, uniqueSorted } from './ids';
import { isMachinery } from './glob';
import { type Feature, PRODUCER_LINKS, type Spec } from './model';
import type { TicketFrontmatter } from './schemas';

export interface ScopeGap {
  readonly id: string;
  readonly text: string;
}

export const isContractRef = (id: string): boolean => {
  const k = classifyId(id);
  return k === 'contract' || k === 'field';
};

/** The feature that owns a scenario or rule ID, or the ID itself for a feature. */
export function owningFeature(id: string): string | null {
  const k = classifyId(id);
  if (k === 'feature') return id;
  if (k === 'scenario' || k === 'rule') return id.slice(0, id.indexOf('/'));
  return null;
}

export interface TicketScope {
  /** touches, violates and changed, in that order, deduplicated; machinery in touches is no unit. */
  readonly units: readonly string[];
  /** Features in scope: named directly, or owning a named scenario or rule. */
  readonly features: readonly string[];
  /** Contract refs in touches and changed: the ones the scope-gap rule checks. */
  readonly contracts: readonly string[];
}

export function ticketScope(t: Pick<TicketFrontmatter, 'touches' | 'violates' | 'changed'>, memberOnly?: ReadonlySet<string>): TicketScope {
  const units = [...new Set([...t.touches.filter((entry) => !isMachinery(entry)), ...t.violates, ...t.changed])];
  const features = uniqueSorted(units.map(owningFeature).filter((f): f is string => f !== null));
  const contractRefs = [...t.touches, ...t.changed].filter(isContractRef);
  const memberParents = memberOnly?.size
    ? new Set(contractRefs.filter((id) => classifyId(id) === 'field').map((id) => parseContractRef(id).entity))
    : undefined;
  const contracts = uniqueSorted(contractRefs.filter((id) => !memberOnly?.has(id) || !memberParents?.has(id) || t.touches.includes(id)));
  return { units, features, contracts };
}

/** GRF-011/R4 includes all producers whose status permits impact reporting. */
export function scopeGaps(spec: Spec, scope: TicketScope, ticketFile?: string): ScopeGap[] {
  return findScopeGaps(spec, scope, (feature) => feature.status !== 'removed', ticketFile);
}

/** TKT-008/R5 and PIP-008/R7 require confirmed, active providers. */
export function activeScopeGaps(spec: Spec, scope: TicketScope, ticketFile?: string): ScopeGap[] {
  return findScopeGaps(spec, scope, (feature) => feature.status === 'active' && feature.draft === null, ticketFile);
}

function findScopeGaps(spec: Spec, scope: TicketScope, eligible: (feature: Feature) => boolean, ticketFile?: string): ScopeGap[] {
  const inScope = new Set(scope.features);
  const gaps: ScopeGap[] = [];
  for (const f of spec.features) {
    if (!eligible(f) || inScope.has(f.id)) continue;
    const hits = producerLinksMatching(f, scope.contracts);
    if (hits.length === 0) continue;
    const fix = ticketFile === undefined ? 'add it to touches' : `add ${f.id} to touches in ${ticketFile}`;
    gaps.push({ id: f.id, text: `${f.id} ${hits.join(', ')}: ${fix}` });
  }
  return gaps;
}

function producerLinksMatching(f: Feature, contracts: readonly string[]): string[] {
  const out: string[] = [];
  for (const kind of PRODUCER_LINKS) {
    for (const r of f.links[kind]) if (contracts.some((c) => {
      const scope = parseContractRef(c);
      const writer = parseContractRef(r.id);
      return scope.field === null ? refsMatch(r.id, c) : writer.entity === scope.entity && (writer.field === null || writer.field === scope.field);
    })) out.push(`${kind} ${r.id}`);
  }
  return out;
}

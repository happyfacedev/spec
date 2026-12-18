import { classifyId, parseContractRef } from './ids';
import type { UnitIndex } from './units';

const kinds = ['scenario', 'rule', 'field', 'feature', 'invariant', 'decision'] as const;
type AllocationKind = typeof kinds[number];

export interface AllocationScope {
  readonly kind: AllocationKind;
  readonly scope: string;
  readonly stem: string;
  readonly number: bigint;
  readonly width: number;
}

export const allocationKinds = kinds;
export const allocationLabel = { scenario: 'scenarios', rule: 'rules', field: 'members', feature: 'features', invariant: 'invariants', decision: 'decisions' };

export function isReservableId(id: string): boolean {
  const kind = classifyId(id);
  return kind === 'scenario' || kind === 'feature' || kind === 'invariant' || kind === 'decision';
}

export function allocationScope(id: string): AllocationScope | null {
  const kind = classifyId(id);
  if (kind === 'field') {
    const { entity } = parseContractRef(id);
    const suffix = /\d+$/.exec(id);
    return { kind, scope: entity, stem: suffix ? id.slice(0, suffix.index) : id, number: BigInt(suffix?.[0] ?? 1), width: 0 };
  }
  if (kind !== 'scenario' && kind !== 'rule' && kind !== 'feature' && kind !== 'invariant' && kind !== 'decision') return null;
  const suffix = /\d+$/.exec(id);
  if (!suffix) return null;
  const stem = id.slice(0, suffix.index);
  return { kind, scope: stem.slice(0, kind === 'scenario' || kind === 'rule' ? -2 : -1), stem, number: BigInt(suffix[0]), width: suffix[0].length };
}

/** A retired local number occupies its slot even when it has no definition in the index. */
export function occupiedIds(index: UnitIndex): Set<string> {
  const taken = new Set(index.byId.keys());
  for (const unit of index.byId.values()) {
    if (unit.type === 'feature') for (const retired of unit.retired) taken.add(`${unit.id}/${retired.id}`);
  }
  return taken;
}

export function nextAdditionId(scope: AllocationScope, taken: ReadonlySet<string>): string {
  let n = scope.number + 1n;
  if (scope.kind === 'field') {
    if (n < 2n) n = 2n;
    const numbers = new Set([...taken].map(allocationScope).filter((other) => other?.stem === scope.stem).map((other) => other?.number));
    while (numbers.has(n)) n++;
  } else {
    for (const id of taken) {
      const other = allocationScope(id);
      if (other?.stem === scope.stem && other.number >= n) n = other.number + 1n;
    }
  }
  return scope.stem + String(n).padStart(scope.width, '0');
}

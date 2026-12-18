import { compareIds, sortIds } from '../core/ids';
import type { Ticket } from '../core/model';
import { ticketScope } from '../core/scope';
import { allocationKinds, allocationLabel, allocationScope, isReservableId, nextAdditionId, occupiedIds, type AllocationScope } from '../core/spec-additions';
import { relativeInside } from '../io/fs';
import { resolveBaseRef, resolveCommit } from '../io/git';
import type { Workspace } from '../io/workspace';
import { committedSpec, commonAncestors, specFolder } from './committed-spec';
import { addIssuedIds, readReservations } from './reservations';

export function idsInFlight(ws: Workspace, ticket: Ticket): string[] {
  const root = ws.projectRoot;
  const folder = specFolder(ws);
  const resolved = resolveBaseRef(root, ws.config?.baseBranch ?? 'main');
  if ('error' in resolved) return [];
  const base = resolved.tip;
  const head = committedSpec(root, folder, `refs/heads/ticket/${ticket.id}`) ?? committedSpec(root, folder, 'HEAD');
  const landed = committedSpec(root, folder, base);
  if (!landed || !head) return [];
  const reader = (commit: string) => committedSpec(root, folder, commit);
  const taken = new Set([...occupiedIds(landed.index), ...occupiedIds(head.index)]);
  const scope = ticketScope(ticket.data);
  const features = new Set(scope.features);
  const contracts = new Set(scope.contracts.map((ref) => ref.split('.').slice(0, 2).join('.')));
  const modules = new Set([...scope.features.map((id) => id.split('-')[0]), ...ws.spec.modules
    .filter((m) => scope.units.includes(m.id) || [...contracts].some((ref) => ref.startsWith(m.id + '.')))
    .map((m) => m.prefix)]);
  const inScope = (slot: AllocationScope) => {
    switch (slot.kind) {
      case 'scenario':
      case 'rule': return features.has(slot.scope);
      case 'field': return contracts.has(slot.scope);
      case 'feature': return modules.has(slot.scope);
      default: return true;
    }
  };
  const groups = new Map<string, { slot: AllocationScope; ids: Map<string, Set<string>> }>();
  const advise = (id: string, owner: string) => {
    const slot = allocationScope(id);
    if (!slot || !inScope(slot)) return;
    const group = groups.get(slot.stem) ?? { slot, ids: new Map<string, Set<string>>() };
    if (slot.number > group.slot.number) group.slot = slot;
    const tickets = group.ids.get(id) ?? new Set<string>();
    tickets.add(owner);
    group.ids.set(id, tickets);
    groups.set(slot.stem, group);
  };
  for (const other of ws.tickets.tickets) {
    if (other.id === ticket.id || other.data.status === 'absorbed') continue;
    const tip = resolveCommit(root, `refs/heads/ticket/${other.id}`);
    if (tip === null) continue;
    const forks = commonAncestors(root, base, tip);
    if (forks.length === 0 || forks.includes(tip)) continue;
    const before = forks.map((fork) => reader(fork)?.index);
    const after = reader(tip);
    if (!after || !before.every((index) => index !== undefined)) continue;
    const occupied = before.map(occupiedIds);
    for (const id of occupiedIds(after.index)) {
      if (occupied.some((ids) => ids.has(id))) continue;
      taken.add(id);
      advise(id, other.id);
    }
  }
  try {
    const issued = readReservations(ws, base);
    addIssuedIds(taken, issued);
    const here = ws.ticketGit.repoTop === null ? null : relativeInside(ws.specRoot, ws.ticketGit.repoTop);
    for (const [id, claim] of issued) {
      if (claim === null || claim.folder !== (here || '.') || claim.branch === `ticket/${ticket.id}`) continue;
      advise(id, claim.branch.slice('ticket/'.length));
    }
  } catch {
    for (const [stem, group] of groups) {
      const first = group.ids.keys().next().value;
      if (first !== undefined && isReservableId(first)) groups.delete(stem);
    }
  }
  return [...groups.values()].sort((a, b) => allocationKinds.indexOf(a.slot.kind) - allocationKinds.indexOf(b.slot.kind)
    || compareIds(a.slot.scope, b.slot.scope) || compareIds(a.slot.stem, b.slot.stem)).map(({ slot, ids }) => {
    const allocations = sortIds(ids.keys()).map((id) => `${id} (${sortIds(ids.get(id) ?? []).join(', ')})`);
    return `- ${slot.scope} ${allocationLabel[slot.kind]}: ${allocations.join(', ')}; next free: ${nextAdditionId(slot, taken)}`;
  });
}

// The spec as the ticket's branch changed it: the working tree against the merge base with the
// base branch. Null outside a repository or without a base branch.
import { relative } from 'node:path';
import { type SpecDelta, memberOnlyContracts, specDelta } from '../core/delta';
import { parseSpec } from '../core/parse/spec';
import { buildIndex } from '../core/units';
import { toPosix } from '../io/fs';
import { filesAt, isRepo, mergeBase } from '../io/git';
import type { Workspace } from '../io/workspace';

export function ticketDelta(ws: Workspace, base: string): SpecDelta | null {
  return ticketSpecEdits(ws, base)?.delta ?? null;
}

export function ticketSpecEdits(ws: Workspace, base = ws.config?.baseBranch ?? 'main') {
  if (!isRepo(ws.projectRoot)) return null;
  const fork = mergeBase(ws.projectRoot, base, 'HEAD');
  if (!fork) return null;
  const files = filesAt(ws.projectRoot, fork, toPosix(relative(ws.projectRoot, ws.specRoot)));
  if (!files) return null;
  const before = buildIndex(parseSpec(files));
  const after = buildIndex(ws.spec);
  const delta = specDelta(base, before, after);
  return { delta, before, after, memberOnly: memberOnlyContracts(delta, before, after) };
}

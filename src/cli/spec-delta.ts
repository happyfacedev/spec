// The spec as the ticket's branch changed it: the working tree against the merge base with the
// base branch. Null outside a repository or without a base branch.
import { relative } from 'node:path';
import { parseDocument } from 'yaml';
import { type SpecDelta, memberOnlyContracts, specDelta } from '../core/delta';
import { parseMarkdown, splitSections } from '../core/markdown';
import type { Feature } from '../core/model';
import { parseSpec } from '../core/parse/spec';
import { buildIndex, isLive, statusOf } from '../core/units';
import { toPosix } from '../io/fs';
import { filesAt, isRepo, mergeBase } from '../io/git';
import type { Workspace } from '../io/workspace';

export function ticketDelta(ws: Workspace, base: string): SpecDelta | null {
  return ticketSpecEdits(ws, base)?.delta ?? null;
}

export function ticketSpecEdits(ws: Workspace, base: string) {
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

function featureOwnText(feature: Feature): string {
  const doc = parseMarkdown(feature.text);
  const raw = doc.frontmatter?.raw ?? '';
  const frontmatter = parseDocument(raw);
  // These keys belong to the numbered units, as do the Behaviour and Rules sections.
  frontmatter.delete('retired');
  frontmatter.delete('moved');
  const { preamble, sections } = splitSections(doc.blocks, 2);
  const blocks = [...preamble, ...sections
    .filter(({ title }) => title !== 'Behaviour' && title !== 'Rules')
    .flatMap(({ heading, blocks }) => [heading, ...blocks])];
  const metadata = frontmatter.errors.length === 0 ? frontmatter.toString().trim() : raw.trim();
  return [metadata, ...blocks.map((block) => block.raw.trimEnd())].join('\n');
}

/** The units whose own edits contribute to a spec-writer's recorded scope (PIP-008/R3). */
export function recordedSpecUnits({ delta, before, after, memberOnly }: NonNullable<ReturnType<typeof ticketSpecEdits>>): string[] {
  return [...delta.added, ...delta.changed, ...delta.reworded, ...delta.removed].filter((id) => {
    if (memberOnly.has(id)) return false;
    const now = after.byId.get(id);
    const old = before.byId.get(id);
    const unit = now ?? old;
    // A module page is prose: its own ID never enters the recorded list.
    if (unit?.type === 'module') return false;
    if (unit?.type === 'scenario' || unit?.type === 'rule') return now !== undefined && isLive(statusOf(now, after.byId));
    if (now?.type === 'feature' && old?.type === 'feature') return featureOwnText(now) !== featureOwnText(old);
    return true;
  });
}

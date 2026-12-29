// PIP-072/R2: the texts an approving spec review gave, compared in Git. No report says which count or which were written.
import { relative } from 'node:path';
import type { Ticket } from '../core/model';
import { type GivenText, givenTexts, writableTexts } from '../core/pipeline';
import type { Role } from '../core/schemas';
import { ownText } from '../core/unit-text';
import { toPosix } from '../io/fs';
import { stageCommits } from '../io/merge-stage';
import { treeKey } from '../io/test-run-store';
import { type CommittedSpec, committedSpec } from './committed-spec';
import { editsOnlyCited } from './spec-delta';

const reads = (spec: CommittedSpec, { id, text }: GivenText): boolean => ownText(spec, id)?.text === text.trim();

/** The texts a stage of this role may write now: those whose unit reads at HEAD as it did when the review approved. Null when Git cannot tell. */
export function liveTexts(root: string, folder: string, ticket: Ticket, role: Role, base: string | undefined): readonly GivenText[] | null {
  const given = writableTexts(ticket.data, role);
  if (!given || given.texts.length === 0) return [];
  const approved = base === undefined ? undefined : stageCommits(root, ticket, base)?.get(given.approval)?.tip;
  const then = approved === undefined ? null : committedSpec(root, folder, approved);
  const now = committedSpec(root, folder, 'HEAD');
  if (!then || !now) return null;
  return given.texts.filter(({ id }) => {
    const was = ownText(then, id);
    return was !== null && ownText(now, id)?.text === was.text;
  });
}

/** The live texts the tree holds, by unit; null when Git cannot tell. */
export function writtenTexts(root: string, folder: string, ticket: Ticket, role: Role, base: string | undefined, tree: CommittedSpec): ReadonlyMap<string, string> | null {
  const live = liveTexts(root, folder, ticket, role, base);
  return live && new Map(live.filter((given) => reads(tree, given)).map(({ id, text }) => [id, text]));
}

/** The changed spec files, relative to the project, in which the stage only put such texts in place; null when Git cannot tell. */
export function givenPaths(root: string, folder: string, ticket: Ticket, role: Role, base: string | undefined, changed: readonly string[]): readonly string[] | null {
  if (changed.length === 0 || !writableTexts(ticket.data, role)?.texts.length) return [];
  const tree = treeKey(root);
  const before = committedSpec(root, folder, 'HEAD');
  if (tree === null || !before) return null;
  // A stage tree that does not parse holds more than a given text.
  const after = committedSpec(root, folder, tree);
  const written = after ? writtenTexts(root, folder, ticket, role, base, after) : new Map<string, string>();
  if (!after || !written) return written && [];
  const units = new Set(written.keys());
  return changed.filter((path) => editsOnlyCited(units, toPosix(relative(folder, path)), before, after));
}

/** What the reviewer's brief shows: every text of the approval, and whether its unit reads so at HEAD (PIP-072/R3). */
export function shownTexts(root: string, folder: string, ticket: Ticket): readonly (GivenText & { written: boolean })[] {
  const given = givenTexts(ticket.data);
  if (!given) return [];
  const now = committedSpec(root, folder, 'HEAD');
  return given.texts.map((text) => ({ ...text, written: now !== null && reads(now, text) }));
}

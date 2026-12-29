// The spec as the ticket's branch changed it: the working tree against the merge base with the
// base branch. Null outside a repository or without a base branch.
import { relative } from 'node:path';
import { parseDocument } from 'yaml';
import { type SpecDelta, memberOnlyContracts, specDelta } from '../core/delta';
import { parseMarkdown, splitSections } from '../core/markdown';
import type { Feature } from '../core/model';
import { parseSpec } from '../core/parse/spec';
import { textOf } from '../core/source';
import { isUnitFile, mergeUnits } from '../core/unit-merge';
import { ownText, withTexts } from '../core/unit-text';
import { type UnitIndex, buildIndex, isLive, statusOf } from '../core/units';
import { toPosix } from '../io/fs';
import { filesAt, isRepo, mergeBase } from '../io/git';
import type { Workspace } from '../io/workspace';
import type { CommittedSpec } from './committed-spec';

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

/** What a feature file holds that is not the feature's own text: its numbered units, their order and the keys that retire or move them. */
const NUMBERED = /\/[RS]\d+$|^(?:order|retired|moved|Behaviour|Rules)$/;

/** The file with the own text of its cited units cut out where each stands, as one comparable string (PIP-061/R1). */
function outsideUnits(cited: ReadonlySet<string>, path: string, spec: CommittedSpec, text: string): string {
  const cuts = [...cited].flatMap((id) => {
    const own = ownText(spec, id);
    return own?.path === path ? [{ id, at: own.at, end: own.at + own.text.length }] : [];
  }).sort((a, b) => a.at - b.at);
  // Blank space around a unit is no change, as in the files that are read unit by unit.
  const rest = (from: number, to?: number) => text.slice(from, to).replace(/^(?:[ \t]*\n)+/, '').trimEnd();
  const between = cuts.flatMap(({ id, at }, i) => [rest(cuts[i - 1]?.end ?? 0, at), id]);
  return JSON.stringify([...between, rest(cuts.at(-1)?.end ?? 0)]);
}

/** Whether the file at `path`, relative to the spec root, differs only in the own text of `cited` units. */
export function editsOnlyCited(cited: ReadonlySet<string>, path: string, before: CommittedSpec, after: CommittedSpec): boolean {
  const was = before.files.find((f) => f.path === path);
  const now = after.files.find((f) => f.path === path);
  if (!was || !now) return false;
  if (isUnitFile(path)) {
    const page = [...cited].some((id) => {
      const unit = after.index.byId.get(id);
      return unit?.file === path && (unit.type === 'feature' || unit.type === 'module' || unit.type === 'screen');
    });
    const text = textOf(was);
    return mergeUnits(path, text, textOf(now), text)?.changed.every((name) => cited.has(name) || (page && !NUMBERED.test(name))) === true;
  }
  return outsideUnits(cited, path, before, textOf(was)) === outsideUnits(cited, path, after, textOf(now));
}

/**
 * PIP-061/R1: whether the changed files, relative to the spec root, edit only the own text of `cited` units and add or remove none,
 * once the given texts the stage wrote are left out (PIP-072/R2).
 */
export function onlyEditsCited(cited: readonly string[], given: ReadonlyMap<string, string>, paths: readonly string[], before: CommittedSpec, after: CommittedSpec): boolean {
  const live = ({ byId }: UnitIndex) => [...byId.values()].filter((unit) => isLive(statusOf(unit, byId))).map((unit) => unit.id).sort().join(' ');
  const units = new Set([...cited, ...given.keys()]);
  const from = given.size === 0 ? before.index : buildIndex(parseSpec(withTexts(before, given)));
  return live(from) === live(after.index) && paths.every((path) => editsOnlyCited(units, path, before, after));
}

/**
 * PIP-060/R10: the changed spec files, relative to the project, in which a merge stage only edited the own text of `cited` units; null
 * when Git cannot tell. A conflicting file is the stage's to change, and Git's automatic merge of it does not parse, so it counts as unchanged.
 */
export function citedPaths(root: string, folder: string, cited: readonly string[], { from, tree }: { readonly from: string; readonly tree: string }, conflicts: readonly string[], changed: readonly string[]): readonly string[] | null {
  if (cited.length === 0 || changed.length === 0) return [];
  const was = filesAt(root, from, folder);
  const now = filesAt(root, tree, folder);
  if (!was || !now) return null;
  const inSpec = (path: string) => toPosix(relative(folder, path));
  const clashing = new Set(conflicts.map(inSpec));
  const read = (files: CommittedSpec['files']): CommittedSpec => {
    const spec = parseSpec(files);
    return { spec, index: buildIndex(spec), files };
  };
  const after = read(now);
  // A stage tree that does not parse holds more than an edit of a unit's text.
  if (after.spec.parseFindings.some((f) => f.severity === 'error')) return [];
  const before = read([...was.filter(({ path }) => !clashing.has(path)), ...now.filter(({ path }) => clashing.has(path))]);
  return changed.filter((path) => onlyEditsCited(cited, new Map(), [inSpec(path)], before, after));
}

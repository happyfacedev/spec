// PIP-035/R8: the committed versions behind a sync's conflicts, merged unit by unit and linted before anything is written.
import { lintSpec } from '../core/lint';
import { parseSpec } from '../core/parse/spec';
import { sourceFromText } from '../core/source';
import { type UnitMerge, isUnitFile, mergeUnits } from '../core/unit-merge';
import { realPath } from '../io/fs';
import { catFiles, filesAt, projectRelative } from '../io/git';
import { automaticMerge } from '../io/merge-stage';
import type { Workspace } from '../io/workspace';
import { commonAncestors, specFolder } from './committed-spec';
import { isGenerated } from './generated';

export interface UnitSync {
  /** The merged text of each conflicting file, by project-relative path. */
  readonly files: ReadonlyMap<string, string>;
  /** The sync commit's "Merged by unit in <path>: <names>" lines. */
  readonly lines: readonly string[];
}

const inFolder = (folder: string, path: string): string | null =>
  folder === '.' ? path : path.startsWith(folder + '/') ? path.slice(folder.length + 1) : null;

/**
 * Each path's merge by unit against the one merge base; null for a file that cannot have one. None at all with more than one merge
 * base.
 */
function mergeFiles(ws: Workspace, ours: string, theirs: string, paths: readonly string[]): (UnitMerge | null)[] | null {
  const root = realPath(ws.projectRoot);
  const folder = specFolder(ws);
  const [fork, ...others] = commonAncestors(root, ours, theirs);
  if (fork === undefined || others.length > 0) return null;
  return paths.map((path) => {
    const inSpec = inFolder(folder, path);
    if (inSpec === null || !isUnitFile(inSpec)) return null;
    const [base, mine, incoming] = catFiles(root, [fork, ours, theirs].map((rev) => `${rev}:./${path}`)).map((blob) => {
      const text = blob === null ? null : Buffer.from(blob).toString('utf8');
      // Text that would not be written back byte for byte is not merged.
      return blob !== null && text !== null && Buffer.from(text).equals(Buffer.from(blob)) ? text : null;
    });
    return typeof base === 'string' && typeof mine === 'string' && typeof incoming === 'string'
      ? mergeUnits(inSpec, base, mine, incoming) : null;
  });
}

/** The merge of `theirs` into `ours` when every one of `paths` merges by unit and the merged spec lints; null otherwise. */
export function unitSync(ws: Workspace, ours: string, theirs: string, paths: readonly string[]): UnitSync | null {
  if (paths.length === 0) return null;
  const sorted = [...paths].sort();
  const merges = mergeFiles(ws, ours, theirs, sorted);
  if (merges === null) return null;
  const files = new Map<string, string>();
  const lines: string[] = [];
  for (const [i, path] of sorted.entries()) {
    const merge = merges[i];
    if (!merge || merge.text === null) return null;
    files.set(path, merge.text);
    lines.push(`Merged by unit in ${path}: ${merge.changed.join(', ')}`);
  }
  const root = realPath(ws.projectRoot);
  const folder = specFolder(ws);
  const tree = automaticMerge(root, ours, theirs)?.tree;
  const committed = tree === undefined ? null : filesAt(root, tree, folder);
  if (committed === null) return null;
  const merged = new Map([...files].map(([path, text]) => [inFolder(folder, path), text]));
  const spec = parseSpec(committed.map((file) => {
    const text = merged.get(file.path);
    return text === undefined ? file : sourceFromText(file.path, text);
  }));
  const failed = lintSpec(spec, { budgets: ws.config?.budgets ?? {} }).some((finding) => finding.severity === 'error');
  return failed ? null : { files, lines };
}

/** Git's conflicts between two commits outside generated files, project-relative; null when Git cannot say. */
export function authoredConflicts(ws: Workspace, ours: string, theirs: string): string[] | null {
  const merge = automaticMerge(ws.projectRoot, ours, theirs);
  return merge && projectRelative(ws.projectRoot, merge.conflicts).filter((path) => !isGenerated(ws, path));
}

/** Whether Git clashes in authored files that all merge by unit (PIP-035/R5). */
export function mergesByUnit(ws: Workspace, ours: string, theirs: string): boolean {
  const paths = authoredConflicts(ws, ours, theirs);
  return paths !== null && unitSync(ws, ours, theirs, paths) !== null;
}

/** What clashes in each conflicting file of the given merges, by project-relative path (PIP-060/R3). */
export function unitClashes(ws: Workspace, merges: readonly (readonly [ours: string, theirs: string])[]): Map<string, readonly string[]> {
  const out = new Map<string, readonly string[]>();
  for (const [ours, theirs] of merges) {
    const paths = authoredConflicts(ws, ours, theirs) ?? [];
    const files = paths.length === 0 ? null : mergeFiles(ws, ours, theirs, paths);
    for (const [i, path] of paths.entries()) {
      const clashes = files?.[i]?.clashes ?? [];
      if (clashes.length > 0) out.set(path, [...new Set([...out.get(path) ?? [], ...clashes])]);
    }
  }
  return out;
}

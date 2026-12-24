import { isDeepStrictEqual } from 'node:util';
import { eventPath, readStageLines, renumberHistory } from '../core/ticket-events';
// PIP-035: prove allocations and prepare a complete rewrite from committed Git trees.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { matchesAny } from '../core/glob';
import { compareStrings } from '../core/ids';
import { GRAPH_PATH, INDEX_PATH, renderIndex } from '../core/index-md';
import { buildGraph, toJson } from '../core/graph';
import type { Unit } from '../core/model';
import { parseSpec, placeOf } from '../core/parse/spec';
import { additionBlocks, collidingAdditions, replacement, rewriteCitations, splitLines, type AdditionBlock } from '../core/renumber';
import { ROLES } from '../core/schemas';
import { isReservableId, occupiedIds } from '../core/spec-additions';
import { buildIndex, type UnitIndex } from '../core/units';
import { realPath, toPosix } from '../io/fs';
import { catFiles, filesAt, git, gitWithInput } from '../io/git';
import type { Workspace } from '../io/workspace';
import { committedSpec, commonAncestors, specFolder } from './committed-spec';
import { addIssuedIds, reserveReplacements } from './reservations';

interface BlobEntry {
  readonly mode: string;
  readonly oid: string;
}
interface BlobEdit {
  readonly mode: string;
  readonly text: string;
}
interface FileRewrite {
  readonly original: BlobEdit;
  readonly final: BlobEdit;
  readonly rename?: string;
  readonly keepOriginal?: boolean;
}
interface ConflictResolution {
  readonly ours: BlobEntry;
  readonly theirs: BlobEntry;
  readonly fork?: BlobEntry;
  readonly content: BlobEdit;
}

export interface RenumberIssue { readonly error: string; readonly paths: readonly string[] }
export interface RenumberPlan {
  readonly mapping: ReadonlyMap<string, string>;
  readonly files: ReadonlyMap<string, FileRewrite>;
  readonly conflicts: ReadonlyMap<string, ConflictResolution>;
  readonly issues: ReadonlyMap<string, ReadonlySet<string>>;
  /** Files the two sides changed differently: an ordinary sync refuses them, a merge stage resolves them (PIP-060/R9). */
  readonly clashing: ReadonlyMap<string, ReadonlySet<string>>;
  /** The same rewrites on the ticket's own files, for a renumber before the merge. */
  readonly branch: ReadonlyMap<string, FileRewrite>;
  readonly required: readonly { readonly old: string; readonly next: string; readonly baseUnit?: Unit }[];
  readonly claimed: readonly string[];
}

const regular = (entry?: BlobEntry) => entry?.mode === '100644' || entry?.mode === '100755';
const under = (path: string, dir: string) => dir === '.' || path.startsWith(dir + '/');
const inFolder = (dir: string, file: string) => dir === '.' ? file : dir + '/' + file;
const sameEntry = (a: BlobEntry | undefined, b: BlobEntry | undefined) => a?.oid === b?.oid && a?.mode === b?.mode;

function blobTree(root: string, revision: string): Map<string, BlobEntry> | null {
  const listed = git(root, ['ls-tree', '-r', '-z', revision, '--', '.']);
  if (listed.code !== 0) return null;
  return new Map(listed.stdout.split('\0').flatMap((record) => {
    const m = /^(\d+) blob ([0-9a-f]+)\t([\s\S]+)$/.exec(record);
    return m?.[1] && m[2] && m[3] ? [[m[3], { mode: m[1], oid: m[2] }]] : [];
  }));
}

function pathScope(ws: Workspace, id: string, folder: string, path: string) {
  if (ws.ticketsInRepo && under(path, ws.ticketsRel)) {
    const file = ws.ticketsRel + '/' + id + '.md';
    return path === file ? 'ticket' : path === eventPath(file) ? 'events' : null;
  }
  const reportDir = toPosix(relative(realPath(ws.projectRoot), resolve(realPath(ws.projectRoot), ws.config?.worktrees ?? 'worktrees')));
  if (reportDir && !reportDir.startsWith('../') && !reportDir.startsWith('/') && under(path, reportDir)) {
    return ROLES.some((role) => path === reportDir + '/' + id + '-' + role + '-report.md') ? 'report' : null;
  }
  if (under(path, folder)) {
    const place = placeOf(folder === '.' ? path : path.slice(folder.length + 1));
    if (!['asset', 'ignored', 'role', 'unknown'].includes(place.kind)) return 'spec';
  }
  // A spec-owned path outside the parsed spec has no automatically rewritable spec units.
  return matchesAny(path, ws.config?.testGlobs ?? []) && !matchesAny(path, ws.config?.specGlobs ?? []) ? 'test' : null;
}

function byFile(index: UnitIndex, folder: string): Map<string, Unit[]> {
  const out = new Map<string, Unit[]>();
  for (const unit of index.definitions) {
    const path = inFolder(folder, unit.file);
    const list = out.get(path) ?? [];
    list.push(unit);
    out.set(path, list);
  }
  return out;
}

const owner = (units: readonly Unit[]) => units.find((u) => u.type === 'feature' || u.type === 'decision');
const withoutBlocks = (text: string, blocks: readonly AdditionBlock[]) =>
  splitLines(text).filter((_line, i) => !blocks.some((b) => b.start <= i && i < b.end));

interface FileMerge {
  readonly raw: string;
  readonly rewritten: string;
}

/**
 * Merge ordinary lines normally. If the overlap is only complete independent spec additions, keep
 * both sets of blocks. Atomizing the blocks prevents Git aligning the identical steps or headings
 * inside two different additions. The ancestor and every other line remain ordinary merge inputs.
 */
function mergeFile(
  cwd: string, scratch: string, before: string, ours: string, theirs: string, rewritten: string,
  ourBlocks: readonly AdditionBlock[], theirBlocks: readonly AdditionBlock[], mapping: ReadonlyMap<string, string>,
): FileMerge | null {
  const files = ['ours', 'fork', 'theirs'].map((side) => join(scratch, side));
  const nonce = 'spec-' + randomUUID();
  const args = ['merge-file', '-p', '--diff3', '-L', nonce + '-ours', '-L', nonce + '-fork', '-L', nonce + '-theirs', '--', ...files];
  const merge = (a: string, b: string) => {
    for (const [i, text] of [a, before, b].entries()) writeFileSync(files[i] ?? '', text);
    return git(cwd, args);
  };
  const raw = merge(ours, theirs);
  if (raw.code === 0) {
    const revised = rewritten === ours ? raw : merge(rewritten, theirs);
    // A clean merge of independently added identical blocks can collapse them to one.
    if (revised.code === 0 && !ourBlocks.some((a) => mapping.has(a.id) && theirBlocks.some((b) => b.id === a.id
      && splitLines(ours).slice(a.start, a.end).join('') === splitLines(theirs).slice(b.start, b.end).join('')))) {
      return { raw: raw.stdout, rewritten: revised.stdout };
    }
  }

  if (!ourBlocks.some((a) => mapping.has(a.id) && theirBlocks.some((b) => b.id === a.id))) return null;
  const atoms = new Map<string, { side: string; raw: string; revised: string; id: string }>();
  const atomize = (source: string, edited: string, blocks: readonly AdditionBlock[], side: string) => {
    const original = splitLines(source);
    const changed = splitLines(edited);
    for (const block of [...blocks].reverse()) {
      const key = nonce + '-' + side + '-' + String(block.start);
      const n = block.end - block.start;
      atoms.set(key, { side, id: block.id, raw: original.slice(block.start, block.end).join(''), revised: changed.slice(block.start, block.end).join('') });
      original.splice(block.start, n, key + '\n');
      changed.splice(block.start, n, key + '\n');
    }
    return { raw: original.join(''), revised: changed.join('') };
  };
  const a = atomize(ours, rewritten, ourBlocks, 'ours');
  const b = atomize(theirs, theirs, theirBlocks, 'theirs');
  const marker = '<<<<<<< ' + nonce + '-ours\n';
  const baseMarker = '||||||| ' + nonce + '-fork\n';
  const endMarker = '>>>>>>> ' + nonce + '-theirs\n';
  const separator = '=======\n';
  const onlyAtoms = (chunk: string, side: string) => splitLines(chunk).flatMap((line) => line.trim() === '' ? []
    : atoms.get(line.trimEnd())?.side === side ? [line.trimEnd()] : [null]);
  const assemble = (variant: 'raw' | 'revised') => {
    const joined = merge(a[variant], b.raw);
    let combined = '';
    let rest = joined.stdout;
    let from = rest.indexOf(marker);
    while (from !== -1) {
      const baseAt = rest.indexOf(baseMarker, from);
      const split = rest.indexOf(separator, baseAt);
      const end = rest.indexOf(endMarker, split);
      if (baseAt < 0 || split < 0 || end < 0) return null;
      const left = onlyAtoms(rest.slice(from + marker.length, baseAt), 'ours');
      const right = onlyAtoms(rest.slice(split + separator.length, end), 'theirs');
      const ancestor = rest.slice(baseAt + baseMarker.length, split).trim();
      if (!left.length || !right.length || left.includes(null) || right.includes(null) || (ancestor !== '' && !/^None\.?$/.test(ancestor))) return null;
      const leftIds = new Set(left.flatMap((key) => key === null ? [] : atoms.get(key)?.id ?? []));
      if (!right.some((key) => {
        const id = key === null ? undefined : atoms.get(key)?.id;
        return id !== undefined && leftIds.has(id) && mapping.has(id);
      })) return null;
      combined += rest.slice(0, from) + [...right, ...left].join('\n') + '\n';
      rest = rest.slice(end + endMarker.length);
      from = rest.indexOf(marker);
    }
    if (joined.code !== 0 && combined === '') return null;
    return splitLines(combined + rest).map((line) => atoms.get(line.trimEnd())?.[variant] ?? line).join('');
  };
  const original = raw.code === 0 ? raw.stdout : assemble('raw');
  const revised = assemble('revised');
  return original === null || revised === null ? null : { raw: original, rewritten: revised };
}

const issueFor = (ids: Iterable<string>, paths: readonly string[], detail: string): RenumberIssue => ({
  error: 'cannot renumber ' + [...new Set(ids)].join(', ') + ': ' + detail + '; resolve the ambiguity before retrying (manual sync)',
  paths: [...new Set(paths)].sort(compareStrings),
});

function referenceIssue(issues: ReadonlyMap<string, ReadonlySet<string>>): RenumberIssue {
  const paths = [...issues.keys()];
  const ids = [...issues.values()].flatMap((refs) => [...refs]);
  return issueFor(ids, paths, 'references cannot be attributed or verified in ' + paths.join(', '));
}

export function prepareRenumber(ws: Workspace, id: string, tip: string, base: string, publish = false): RenumberPlan | RenumberIssue | null {
  if (tip === base) return null;
  const root = realPath(ws.projectRoot);
  const folder = specFolder(ws);
  const forks = commonAncestors(root, base, tip);
  if (forks.length === 0 || forks.includes(base) || forks.includes(tip)) return null;
  const previous = forks.map((fork) => committedSpec(root, folder, fork));
  const mine = committedSpec(root, folder, tip);
  const theirs = committedSpec(root, folder, base);
  if (!mine || !theirs || !previous.every((p) => p !== null)) return null;

  const indexes = previous.map((p) => p.index);
  const mapping = collidingAdditions(mine.index, theirs.index, indexes);
  if (mapping.size === 0) return null;
  if (forks.length > 1) return issueFor(mapping.keys(), [], 'there is more than one merge base');
  const fork = forks[0];
  const prior = previous[0];
  if (!fork || !prior) return null;
  const rewrite = (mapping: ReadonlyMap<string, string>) => planRewrites(ws, id, tip, base, fork, prior, mine, theirs, mapping);
  if (![...mapping.keys()].some(isReservableId)) return rewrite(mapping);
  try {
    return reserveReplacements<RenumberPlan | RenumberIssue>(ws, id, tip, base, publish, (issued) => {
      const taken = new Set<string>();
      addIssuedIds(taken, issued);
      const replacements = collidingAdditions(mine.index, theirs.index, indexes, taken);
      for (const [old, next] of replacements) {
        if (isReservableId(old) && !isReservableId(next)) throw new Error(`no valid replacement ID after ${old}`);
      }
      const result = rewrite(replacements);
      if ('error' in result) return { result, ids: [] };
      const ids = result.required.map(({ next }) => next).filter(isReservableId);
      return { result: { ...result, claimed: publish ? ids : [] }, ids };
    });
  } catch (error) {
    return issueFor(mapping.keys(), [], error instanceof Error ? error.message : String(error));
  }
}

type CommittedSpec = NonNullable<ReturnType<typeof committedSpec>>;

function planRewrites(
  ws: Workspace, id: string, tip: string, base: string, fork: string, prior: CommittedSpec, mine: CommittedSpec,
  theirs: CommittedSpec, mapping: ReadonlyMap<string, string>,
): RenumberPlan | RenumberIssue {
  const root = realPath(ws.projectRoot);
  const folder = specFolder(ws);
  const top = git(root, ['rev-parse', '--show-toplevel']);
  const prefix = git(root, ['rev-parse', '--show-prefix']);
  if (top.code !== 0 || prefix.code !== 0) return issueFor(mapping.keys(), [], 'could not locate the committed files');
  const repo = top.stdout.slice(0, -1);
  const project = prefix.stdout.slice(0, -1);
  const old = blobTree(repo, fork);
  const ours = blobTree(repo, tip);
  const incoming = blobTree(repo, base);
  if (!old || !ours || !incoming) return issueFor(mapping.keys(), [], 'could not read the committed files');
  const indexPath = project + inFolder(folder, INDEX_PATH);
  const graphPath = project + inFolder(folder, GRAPH_PATH);
  const paths = [...ours].flatMap(([repoPath, ourBlob]) => {
    if (repoPath === indexPath) return []; // The index is always rebuilt, not rewritten.
    const path = repoPath.slice(project.length);
    const mode = repoPath.startsWith(project) && repoPath !== graphPath ? pathScope(ws, id, folder, path) : null;
    const oldBlob = old.get(repoPath);
    // Keep the existing attribution checks on writable files, and audit every other
    // tracked file changed by the ticket, including paths outside a nested project.
    if (mode === null && sameEntry(ourBlob, oldBlob)) return [];
    return [{ repoPath, path, mode, ourBlob, oldBlob, theirBlob: incoming.get(repoPath) }];
  });
  const allBlobs = [...new Set(paths.flatMap(({ mode, ourBlob, oldBlob, theirBlob }) =>
    mode === null ? [ourBlob.oid] : [ourBlob, oldBlob, theirBlob].flatMap((blob) => blob ? [blob.oid] : [])))];
  const data = new Map(allBlobs.map((oid, i) => [oid, i] as const));
  const values = catFiles(root, allBlobs);
  if (values.some((value) => value === null)) return issueFor(mapping.keys(), [], 'could not read the committed references');
  const content = (entry: BlobEntry | undefined): Buffer => {
    const at = entry === undefined ? undefined : data.get(entry.oid);
    return Buffer.from(at === undefined ? [] : values[at] ?? []);
  };
  const priorIds = occupiedIds(prior.index);
  const leftFiles = byFile(mine.index, folder);
  const rightFiles = byFile(theirs.index, folder);
  const required = mine.index.definitions.flatMap((unit) => {
    const next = replacement(unit.id, mapping);
    return next === unit.id ? [] : [{ old: unit.id, next, baseUnit: theirs.index.byId.get(unit.id) }];
  });
  const conflicts = new Map<string, ConflictResolution>();
  const edits = new Map<string, FileRewrite>();
  const issues = new Map<string, ReadonlySet<string>>();
  const clashing = new Map<string, ReadonlySet<string>>();
  const branch = new Map<string, FileRewrite>();
  const outside = new Map<string, ReadonlySet<string>>();
  const scratch = mkdtempSync(join(tmpdir(), 'spec-renumber-'));
  try {
    for (const { repoPath, path, mode, ourBlob, oldBlob, theirBlob } of paths) {
      const ourBytes = content(ourBlob);
      const a = ourBytes.toString('utf8');
      if (mode === null) {
        // Use the test spellings too: an excluded test still cites the scenario.
        const { ids } = rewriteCitations(a, mapping, { test: true });
        if (ids.size > 0) {
          // A conflicting graph is rebuilt by stageRenumber; other excluded files never are.
          (repoPath === graphPath ? issues : outside).set(repoPath, ids);
        }
        continue;
      }
      if (mode === 'events') {
        const { values, issues: invalid } = readStageLines(a);
        if (isDeepStrictEqual(values, renumberHistory(values, mapping))) continue;
        if (!regular(ourBlob) || invalid.length > 0 || !ourBytes.equals(Buffer.from(a)) || !a.endsWith('\n') ||
          (theirBlob !== undefined && !sameEntry(theirBlob, oldBlob))) {
          issues.set(repoPath, new Set(mapping.keys()));
        } else {
          const original = { mode: ourBlob.mode, text: a };
          const append = JSON.stringify({ kind: 'renumber', ids: Object.fromEntries(mapping) }) + '\n';
          const edit = { original, final: { mode: ourBlob.mode, text: a + append } };
          edits.set(path, edit);
          branch.set(path, edit);
        }
        continue;
      }
      const theirBytes = content(theirBlob), oldBytes = content(oldBlob);
      const b = theirBytes.toString('utf8'), o = oldBytes.toString('utf8');
      const left = leftFiles.get(path) ?? [];
      const right = rightFiles.get(path) ?? [];
      const own = owner(left);
      const theirOwner = owner(right);
      const separate = own !== undefined && mapping.has(own.id);
      const leftBlocks = additionBlocks(a, left, priorIds);
      const rightBlocks = additionBlocks(b, right, priorIds);
      const options = { feature: own?.type === 'feature' ? own.id : undefined, test: mode === 'test', ticket: mode === 'ticket' };
      const rewrite = rewriteCitations(a, mapping, options);
      if (rewrite.text === a && !separate) continue;
      if (!regular(ourBlob) || (theirBlob && !regular(theirBlob)) || (oldBlob && !regular(oldBlob)) || (a + b + o).includes('\0')
        || !ourBytes.equals(Buffer.from(a)) || !theirBytes.equals(Buffer.from(b)) || !oldBytes.equals(Buffer.from(o))) {
        issues.set(repoPath, rewrite.ids);
        continue;
      }

      if (separate) {
        const name = basename(path);
        const rename = inFolder(dirname(path), replacement(own.id, mapping) + name.slice(own.id.length));
        if (oldBlob || ours.has(project + rename) || incoming.has(project + rename) || (theirBlob && theirOwner?.id !== own.id)) {
          issues.set(repoPath, new Set([own.id]));
          continue;
        }
        const mineOnly = { mode: ourBlob.mode, text: a };
        const final = { mode: ourBlob.mode, text: rewrite.text };
        const original = theirBlob ? { mode: theirBlob.mode, text: b } : mineOnly;
        if (theirBlob && !sameEntry(ourBlob, theirBlob)) conflicts.set(path, { ours: ourBlob, theirs: theirBlob, content: original });
        edits.set(path, { original, final, rename, keepOriginal: theirBlob !== undefined });
        branch.set(path, { original: mineOnly, final, rename });
        continue;
      }

      if (theirBlob) {
        const leftOutside = withoutBlocks(a, leftBlocks);
        const rightOutside = withoutBlocks(b, rightBlocks);
        const repeated = new Set(rightOutside);
        const carried = rewriteCitations(o, mapping, options).ids;
        const baseCites = rewriteCitations(rightOutside.join(''), mapping, options).ids;
        const shared = new Set<string>();
        for (const line of leftOutside) {
          for (const cite of rewriteCitations(line, mapping, { ...options, ticket: false }).ids) {
            if (rewrite.ids.has(cite) && (repeated.has(line) || (carried.has(cite) && baseCites.has(cite)))) shared.add(cite);
          }
        }
        if (shared.size > 0) {
          issues.set(repoPath, shared);
          continue;
        }
      }

      const edit = { original: { mode: ourBlob.mode, text: a }, final: { mode: ourBlob.mode, text: rewrite.text } };
      branch.set(path, edit);
      if (sameEntry(theirBlob, oldBlob)) {
        edits.set(path, edit);
      } else if (theirBlob && (oldBlob !== undefined || theirBlob.mode === ourBlob.mode)) {
        const rawMode = ourBlob.mode === oldBlob?.mode ? theirBlob.mode : ourBlob.mode;
        const merged = mergeFile(root, scratch, o, a, b, rewrite.text, leftBlocks, rightBlocks, mapping);
        if (!merged) {
          clashing.set(repoPath, rewrite.ids);
          continue;
        }
        const original = { mode: rawMode, text: merged.raw };
        if (leftBlocks.some((unit) => mapping.has(unit.id)) && rightBlocks.some((unit) => mapping.has(unit.id))) {
          conflicts.set(path, { ours: ourBlob, theirs: theirBlob, fork: oldBlob, content: original });
        }
        edits.set(path, { original, final: { mode: rawMode, text: merged.rewritten } });
      } else if (theirBlob || !sameEntry(ourBlob, oldBlob)) {
        clashing.set(repoPath, rewrite.ids);
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  if (outside.size > 0) return referenceIssue(outside);
  return { mapping, files: edits, conflicts, required, issues, clashing, branch, claimed: [] };
}

/** The plan that renumbers the ticket's branch alone, before the base is merged (PIP-060/R9). */
export const branchRenumber = (plan: RenumberPlan): RenumberPlan =>
  ({ ...plan, files: plan.branch, clashing: new Map(), required: plan.required.map(({ old, next }) => ({ old, next })) });

function objectFor(root: string, edit: BlobEdit): string | null {
  const result = gitWithInput(root, ['hash-object', '-w', '--stdin'], edit.text);
  return result.code === 0 ? result.stdout.trim() : null;
}

/** Resolve only Git's exact stage blobs for a proved addition overlap. Never mask a different conflict. */
export function additionResolution(root: string, path: string, plan: RenumberPlan): (() => boolean) | null {
  const entry = plan.conflicts.get(path);
  if (!entry) return null;
  const stages = git(root, ['--literal-pathspecs', 'ls-files', '-u', '-z', '--', path]);
  const expected = [entry.fork, entry.ours, entry.theirs].flatMap((blob, i) =>
    blob ? [`${blob.mode} ${blob.oid} ${i + 1}\t${path}\0`] : []).join('');
  if (stages.code !== 0 || stages.stdout !== expected) return null;
  return () => {
    const oid = objectFor(root, entry.content);
    if (!oid) return false;
    const prefix = git(root, ['rev-parse', '--show-prefix']).stdout.slice(0, -1);
    const record = `${entry.content.mode} ${oid}\t${prefix}${path}\0`;
    if (gitWithInput(root, ['update-index', '-z', '--index-info'], record).code !== 0) return false;
    return git(root, ['checkout-index', '--force', '--index', '--', path]).code === 0;
  };
}

/**
 * Build the full renumber tree in an isolated index, then apply its exact patch to the live index. `graph` says whether the
 * committed graph is rebuilt too; without it, a graph that cites a renumbered ID decides.
 */
export function stageRenumber(ws: Workspace, synced: string, plan: RenumberPlan, rebuildGraph?: boolean): { patch: string; tree: string } | RenumberIssue {
  const root = realPath(ws.projectRoot);
  const bad = (paths: string[], detail: string) => issueFor(plan.mapping.keys(), paths, detail);
  const folder = specFolder(ws);
  const indexPath = inFolder(folder, INDEX_PATH);
  const graphPath = inFolder(folder, GRAPH_PATH);
  const prefix = git(root, ['rev-parse', '--show-prefix']);
  if (prefix.code !== 0) return bad([], 'could not locate the synced files');
  const project = prefix.stdout.slice(0, -1);
  const graph = rebuildGraph ?? plan.issues.has(project + graphPath);
  const issues = new Map([...plan.issues, ...plan.clashing].filter(([path]) => !graph || path !== project + graphPath));
  if (issues.size > 0) return referenceIssue(issues);
  const original = blobTree(root, synced);
  if (!original) return bad([], 'could not read the synced tree');
  const scratch = mkdtempSync(join(tmpdir(), 'spec-renumber-index-'));
  try {
    const env = { GIT_INDEX_FILE: join(scratch, 'index') };
    if (git(root, ['read-tree', synced], env).code !== 0) return bad([], 'could not read the synced index');
    const zero = '0'.repeat(synced.length);
    const extra: string[] = [];
    const put = (path: string, edit: BlobEdit | null) => {
      const oid = edit === null ? zero : objectFor(root, edit);
      if (oid === null) return false;
      extra.push((edit?.mode ?? '0') + ' ' + oid + '\t' + project + path + '\0');
      return true;
    };
    for (const [path, edit] of plan.files) {
      const syncedBlob = original.get(path);
      const oldOid = objectFor(root, edit.original);
      if (oldOid === null || !syncedBlob || syncedBlob.oid !== oldOid || syncedBlob.mode !== edit.original.mode) return bad([path], 'the synced file could not be verified');
      if (edit.rename !== undefined && original.has(edit.rename)) return bad([edit.rename], 'the replacement file already exists');
      if (edit.rename !== undefined && !edit.keepOriginal && !put(path, null)) return bad([path], 'could not stage the rename');
      if (!put(edit.rename ?? path, edit.final)) return bad([path], 'could not stage the required rewrite');
    }
    const save = () => gitWithInput(root, ['update-index', '-z', '--index-info'], extra.splice(0).join(''), env).code === 0;
    if (!save()) return bad([], 'could not stage the required rewrites');
    const renumbered = git(root, ['write-tree'], env);
    const files = renumbered.code === 0 ? filesAt(root, renumbered.stdout.trim(), folder) : null;
    if (!files) return bad([], 'could not read the renumbered spec');
    const spec = parseSpec(files);
    const index = buildIndex(spec);
    if (spec.parseFindings.some((f) => f.severity === 'error') || plan.required.some(({ old, next, baseUnit }) =>
      index.definitions.filter((u) => u.id === next).length !== 1
      || index.definitions.filter((u) => u.id === old).length !== (baseUnit === undefined ? 0 : 1)
      || (baseUnit !== undefined && index.byId.get(old)?.text !== baseUnit.text))) {
      return bad([], 'could not verify the renumbered definitions');
    }
    if (!put(indexPath, { mode: original.get(indexPath)?.mode ?? '100644', text: renderIndex(spec) })
      || (graph && !put(graphPath, { mode: original.get(graphPath)?.mode ?? '100644', text: toJson(buildGraph(spec, index)) }))
      || !save()) return bad([], 'could not rebuild the spec index');
    const next = git(root, ['write-tree'], env);
    if (next.code !== 0) return bad([], 'could not write the renumbered index');
    const tree = next.stdout.trim();
    const diff = git(root, ['diff', '--binary', '--full-index', '--no-color', '--no-renames', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', synced, tree, '--', '.']);
    if (diff.code !== 0 || diff.stdout === '') return bad([], 'could not prepare the renumbering patch');
    if (gitWithInput(root, ['apply', '--index', '--whitespace=nowarn'], diff.stdout).code !== 0) {
      return bad([...plan.files.keys()], 'the files changed during sync or the rewrite could not be applied');
    }
    return { patch: diff.stdout, tree };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

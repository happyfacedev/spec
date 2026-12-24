import type { ReviewDiff, ReviewOmission } from '../core/brief';
import { globToRegExp } from '../core/glob';
import { PATTERNS, compareStrings } from '../core/ids';
import { realPath, relativeInside } from '../io/fs';
import type { Ticket } from '../core/model';
import { type GitResult, git, gitContext, projectRelative } from '../io/git';
import { resolutionSteps } from '../io/merge-stage';
import type { Workspace } from '../io/workspace';
import { isGenerated } from './generated';
import { configAt, type TicketPolicy, type TicketPolicyFailure } from './ticket-comparison';

export const REVIEW_DIFF_FLAGS = ['--no-renames', '--no-ext-diff', '--no-textconv', '--no-color'];
const DEFAULT_DIFF_BUDGET = 22_500;
const LISTING_LIMIT = 200;

interface Counts {
  readonly added: number;
  readonly deleted: number;
}

function firstError(result: GitResult): string {
  return (result.stderr || '').trim().split('\n')[0] ?? '';
}

function readNumstat(text: string, counts: Map<string, Counts | null>): void {
  for (const row of text.split('\0')) {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/s.exec(row);
    if (!match) continue;
    const [, added, deleted, path = ''] = match;
    counts.set(path, added === '-' || deleted === '-' ? null : { added: Number(added), deleted: Number(deleted) });
  }
}

/** Keep argument lists bounded without sending Git a nonliteral pathspec. */
function* pathBatches(paths: readonly string[]): Generator<string[]> {
  let batch: string[] = [];
  let size = 0;
  for (const path of paths) {
    const bytes = Buffer.byteLength(path) + 1;
    if (size + bytes > 64 * 1024 && batch.length > 0) {
      yield batch;
      batch = [];
      size = 0;
    }
    batch.push(path);
    size += bytes;
  }
  if (batch.length > 0) yield batch;
}

const quote = (word: string): string => "'" + word.replaceAll("'", "'\\''") + "'";

/** PIP-016/R6: replay the same immutable comparison from any directory. */
export function reviewReplay(root: string, from: string, tip: string): string {
  return `git -C ${quote(root)} --literal-pathspecs diff ${REVIEW_DIFF_FLAGS.join(' ')} ${from} ${tip}`;
}

export function reviewDiff(ws: Workspace, baseSelection: string | TicketPolicy | TicketPolicyFailure): ReviewDiff {
  const explicit = typeof baseSelection === 'string';
  const policy = !explicit && 'config' in baseSelection ? baseSelection : null;
  const base = explicit ? baseSelection : baseSelection.baseBranch ?? 'base';
  const scope = explicit ? ws.config : policy?.config;
  const paths = [...(scope?.codeGlobs ?? []), ...(scope?.testGlobs ?? [])];
  const top = git(ws.projectRoot, ['rev-parse', '--show-toplevel']);
  const unavailable = (error: string, budget?: number): ReviewDiff => ({ base, paths, text: null, error, budget });
  if (top.code !== 0) return unavailable(gitContext(ws.projectRoot) === 'none' ? 'not a git repository' : firstError(top));
  if (!explicit && 'error' in baseSelection) return unavailable(baseSelection.error);
  const root = realPath(top.stdout.slice(0, -1));
  const projectRoot = policy?.project ?? ws.projectRoot;
  const project = relativeInside(projectRoot, root);
  if (project === null || base.includes('\0')) return unavailable('');

  const revision = (ref: string) => git(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]);
  const resolvedBase = policy === null ? revision(base) : null;
  const baseTip = policy?.base ?? resolvedBase?.stdout.trim() ?? '';
  if (resolvedBase !== null && (resolvedBase.code !== 0 || !PATTERNS.objectId.test(baseTip))) return unavailable(firstError(resolvedBase));

  const config = policy?.config ?? configAt(ws, baseTip).config;
  const budget = config?.budgets['brief.reviewer'];
  const diffBudget = config?.budgets['brief.reviewer.diff'] ?? DEFAULT_DIFF_BUDGET;
  const generated = ['.spec/bin/**', ...(config?.generated?.globs ?? []), ...(config?.generatedGlobs ?? [])];
  const resolvedHead = revision('HEAD');
  const tip = resolvedHead.code === 0 ? resolvedHead.stdout.trim() : '';
  if (!PATTERNS.objectId.test(tip)) return unavailable(firstError(resolvedHead), budget);
  const fork = git(root, ['merge-base', baseTip, tip]);
  const from = fork.code === 0 ? fork.stdout.trim() : '';
  if (!PATTERNS.objectId.test(from)) return unavailable(firstError(fork), budget);

  const prefix = project === '' ? '' : project + '/';
  const patterns = generated.map((glob) => new RegExp(globToRegExp(glob).source, 's'));
  const read = readComparison(root, prefix, from, tip, (all) => {
    const generatedPaths = all.filter((path) => patterns.some((pattern) => pattern.test(path.slice(prefix.length))));
    if (paths.length === 0 || generatedPaths.length === all.length) return { shown: [], listed: generatedPaths };
    // Use Git glob semantics for ordinary review scope, then read the selected literal paths.
    const scoped = git(projectRoot, ['diff', ...REVIEW_DIFF_FLAGS, '--name-only', '-z', '--no-relative', from, tip, '--', ...paths.map((glob) => `:(glob)${glob}`)]);
    if (scoped.code !== 0) return { error: firstError(scoped) };
    const known = new Set(all);
    const generatedSet = new Set(generatedPaths);
    return { shown: scoped.stdout.split('\0').filter((path) => known.has(path) && !generatedSet.has(path)), listed: generatedPaths };
  });
  if ('error' in read) return unavailable(read.error, budget);
  return { base, paths, error: null, budget, comparisonCommand: reviewReplay(root, from, tip), ...withinBudget(read, diffBudget) };
}

const MERGE_SCOPE = "The committed resolution against Git's automatic merge of the same two commits, and each later correction against the commit before it";

/** PIP-060/R3: every committed step of the open merge stage, whatever the project's globs say, without ticket and generated files. */
export function mergeReviewDiff(ws: Workspace, ticket: Ticket, policy: TicketPolicy | TicketPolicyFailure): ReviewDiff {
  const base = policy.baseBranch ?? 'base';
  const unavailable = (error: string, budget?: number): ReviewDiff => ({ base, paths: [], scope: MERGE_SCOPE, text: null, error, budget });
  if ('error' in policy) return unavailable(policy.error);
  const { config, project } = policy;
  const budget = config.budgets['brief.reviewer'];
  const top = git(project, ['rev-parse', '--show-toplevel']);
  if (top.code !== 0) return unavailable(firstError(top), budget);
  const root = realPath(top.stdout.slice(0, -1));
  const steps = resolutionSteps(project, ticket, policy.base);
  if (steps === null) return unavailable('git could not read the committed merge or rebuild its automatic merge', budget);
  const stage = { ...ws, projectRoot: project, config };
  const patches: Patch[] = [];
  for (const { from, tip } of steps) {
    const read = readComparison(root, '', from, tip, (all) => {
      const local = projectRelative(project, all);
      return { shown: all.filter((_, i) => !(local[i] ?? '').startsWith(`${ws.ticketsRel}/`) && !isGenerated(stage, local[i] ?? '')), listed: [] };
    });
    if ('error' in read) return unavailable(read.error, budget);
    patches.push(...read);
  }
  return { base, paths: [], scope: MERGE_SCOPE, error: null, budget, ...withinBudget(patches, config.budgets['brief.reviewer.diff'] ?? DEFAULT_DIFF_BUDGET) };
}

/** One changed file of a comparison; `text` is null for a file that is only listed. */
interface Patch {
  readonly path: string;
  readonly text: string | null;
  readonly counts: Counts | null;
  readonly comparison: string;
}

/** The files under `prefix` that differ between two trees: `select` says which show their patch and which are only listed. */
function readComparison(root: string, prefix: string, from: string, tip: string,
  select: (all: readonly string[]) => { shown: readonly string[]; listed: readonly string[] } | { error: string },
): Patch[] | { error: string } {
  const diff = (flags: readonly string[], literalPaths: readonly string[]) =>
    git(root, ['--literal-pathspecs', 'diff', ...REVIEW_DIFF_FLAGS, ...flags, from, tip, '--', ...literalPaths]);
  const changed = diff(['--name-status', '-z'], prefix === '' ? [] : [prefix]);
  if (changed.code !== 0) return { error: firstError(changed) };
  const all = new Map<string, string>();
  const parents = new Set<string>();
  const records = changed.stdout.split('\0');
  for (let i = 0; i + 1 < records.length; i += 2) {
    const status = records[i] ?? '';
    const path = records[i + 1] ?? '';
    if (!path || !path.startsWith(prefix)) continue;
    all.set(path, status);
    for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) parents.add(path.slice(0, slash));
  }
  const selected = select([...all.keys()]);
  if ('error' in selected) return selected;
  const { shown, listed } = selected;

  const counts = new Map<string, Counts | null>();
  for (const batch of pathBatches([...shown, ...listed])) {
    const result = diff(['--numstat', '-z'], batch);
    if (result.code !== 0) return { error: firstError(result) };
    readNumstat(result.stdout, counts);
  }
  if ([...shown, ...listed].some((path) => !counts.has(path))) return { error: '' };

  const comparison = reviewReplay(root, from, tip);
  const patches: Patch[] = [];
  for (const path of shown) {
    // When a file is replaced by a directory (or vice versa), a pathspec for the file
    // also selects the directory's contents. Their changes have the opposite status.
    const flags = parents.has(path) ? [`--diff-filter=${all.get(path) ?? ''}`] : [];
    const patch = diff(flags, [path]);
    if (patch.code !== 0 || !patch.stdout) return { error: firstError(patch) };
    patches.push({ path, text: patch.stdout, counts: counts.get(path) ?? null, comparison });
  }
  return [...patches, ...listed.map((path) => ({ path, text: null, counts: counts.get(path) ?? null, comparison }))];
}

/** The patches that fit the diff budget, and a listing of the files left out, the largest first to go. */
function withinBudget(patches: readonly Patch[], diffBudget: number): Pick<ReviewDiff, 'overBudget' | 'generated' | 'more'> & { readonly text: string } {
  const omitted = new Set<Patch>();
  const shown = patches.filter((patch) => patch.text !== null);
  const listed = patches.filter((patch) => patch.text === null);
  const patchLimit = diffBudget * 4;
  let characters = shown.reduce((sum, patch) => sum + (patch.text?.length ?? 0), 0);
  if (characters > patchLimit) {
    const lines = ({ counts }: Patch) => counts ? counts.added + counts.deleted : 0;
    for (const patch of [...shown].sort((a, b) => lines(b) - lines(a) || compareStrings(a.path, b.path))) {
      omitted.add(patch);
      characters -= patch.text?.length ?? 0;
      if (characters <= patchLimit) break;
    }
  }
  const entries = (files: readonly Patch[], limit: number): ReviewOmission[] =>
    [...files].sort((a, b) => compareStrings(a.path, b.path)).slice(0, limit).map(({ path, counts, comparison }) => ({
      path,
      counts: counts ? `+${counts.added} / -${counts.deleted}` : 'binary (line counts unavailable)',
      command: `${comparison} -- ${quote(path)}`,
    }));
  const overBudget = entries([...omitted], LISTING_LIMIT);
  const generated = entries(listed, LISTING_LIMIT - overBudget.length);
  const more = omitted.size + listed.length - overBudget.length - generated.length;
  return {
    text: shown.filter((patch) => !omitted.has(patch)).map((patch) => patch.text).join(''), overBudget, generated,
    more: more > 0 ? { count: more, command: [...new Set(patches.map((patch) => patch.comparison))].join('\n') } : undefined,
  };
}

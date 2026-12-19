import type { ReviewDiff, ReviewOmission } from '../core/brief';
import { globToRegExp } from '../core/glob';
import { PATTERNS, compareStrings } from '../core/ids';
import { ConfigSchema } from '../core/schemas';
import { realPath, relativeInside } from '../io/fs';
import { type GitResult, git, gitContext } from '../io/git';
import type { Workspace } from '../io/workspace';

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

/** Read the review settings independently: an invalid setting must not discard other valid ones. */
function baseSettings(root: string, specRoot: string, base: string) {
  const spec = relativeInside(specRoot, root);
  const config = spec === null ? null : git(root, ['cat-file', 'blob', `${base}:${spec ? spec + '/' : ''}config.json`]);
  let data: unknown;
  if (config?.code === 0) {
    try {
      data = JSON.parse(config.stdout);
    } catch {
      // Invalid JSON supplies no review settings.
    }
  }
  const fields = typeof data === 'object' && data !== null ? data as Record<string, unknown> : {};
  const generated = ConfigSchema.shape.generated.safeParse(fields['generated']);
  const legacy = ConfigSchema.shape.generatedGlobs.safeParse(fields['generatedGlobs']);
  const budgets = fields['budgets'];
  const budgetFields = typeof budgets === 'object' && budgets !== null ? budgets as Record<string, unknown> : {};
  const budget = (key: string) => {
    const value = budgetFields[key];
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
  };
  return {
    generated: ['.spec/bin/**', ...(generated.data?.globs ?? []), ...(legacy.data ?? [])],
    briefBudget: budget('brief.reviewer'),
    diffBudget: budget('brief.reviewer.diff') ?? DEFAULT_DIFF_BUDGET,
  };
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

export function reviewDiff(ws: Workspace, base: string, pinnedBase?: string): ReviewDiff {
  const paths = [...(ws.config?.codeGlobs ?? []), ...(ws.config?.testGlobs ?? [])];
  const top = git(ws.projectRoot, ['rev-parse', '--show-toplevel']);
  const unavailable = (error: string, budget?: number): ReviewDiff => ({ base, paths, text: null, error, budget });
  if (top.code !== 0) return unavailable(gitContext(ws.projectRoot) === 'none' ? 'not a git repository' : firstError(top));
  const root = realPath(top.stdout.slice(0, -1));
  const project = relativeInside(ws.projectRoot, root);
  if (project === null || base.includes('\0')) return unavailable('');

  const revision = (ref: string) => git(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]);
  const resolvedBase = pinnedBase === undefined ? revision(base) : null;
  const baseTip = pinnedBase ?? resolvedBase?.stdout.trim() ?? '';
  if (!PATTERNS.objectId.test(baseTip) || (resolvedBase !== null && resolvedBase.code !== 0)) {
    return unavailable(resolvedBase === null ? '' : firstError(resolvedBase));
  }

  const { briefBudget: budget, diffBudget, generated } = baseSettings(root, ws.specRoot, baseTip);
  const resolvedHead = revision('HEAD');
  const tip = resolvedHead.code === 0 ? resolvedHead.stdout.trim() : '';
  if (!PATTERNS.objectId.test(tip)) return unavailable(firstError(resolvedHead), budget);
  const fork = git(root, ['merge-base', baseTip, tip]);
  const from = fork.code === 0 ? fork.stdout.trim() : '';
  if (!PATTERNS.objectId.test(from)) return unavailable(firstError(fork), budget);

  const diff = (flags: readonly string[], literalPaths: readonly string[]) =>
    git(root, ['--literal-pathspecs', 'diff', ...REVIEW_DIFF_FLAGS, ...flags, from, tip, '--', ...literalPaths]);
  const changed = diff(['--name-status', '-z'], project === '' ? [] : [project + '/']);
  if (changed.code !== 0) return unavailable(firstError(changed), budget);
  const prefix = project === '' ? '' : project + '/';
  const patterns = generated.map((glob) => new RegExp(globToRegExp(glob).source, 's'));
  const all = new Map<string, string>();
  const parents = new Set<string>();
  const generatedPaths: string[] = [];
  const records = changed.stdout.split('\0');
  for (let i = 0; i + 1 < records.length; i += 2) {
    const status = records[i] ?? '';
    const path = records[i + 1] ?? '';
    if (!path || !path.startsWith(prefix)) continue;
    all.set(path, status);
    for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) parents.add(path.slice(0, slash));
    if (patterns.some((pattern) => pattern.test(path.slice(prefix.length)))) generatedPaths.push(path);
  }

  // Keep the checkout's existing Git glob semantics for ordinary review scope. All subsequent
  // reads use the literal paths, not those globs.
  const generatedSet = new Set(generatedPaths);
  let ordinary: string[] = [];
  if (paths.length > 0 && generatedPaths.length < all.size) {
    const scoped = git(ws.projectRoot, ['diff', ...REVIEW_DIFF_FLAGS, '--name-only', '-z', '--no-relative', from, tip, '--', ...paths.map((glob) => `:(glob)${glob}`)]);
    if (scoped.code !== 0) return unavailable(firstError(scoped), budget);
    ordinary = scoped.stdout.split('\0').filter((path) => all.has(path) && !generatedSet.has(path));
  }

  const selected = [...ordinary, ...generatedPaths];
  const counts = new Map<string, Counts | null>();
  for (const batch of pathBatches(selected)) {
    const result = diff(['--numstat', '-z'], batch);
    if (result.code !== 0) return unavailable(firstError(result), budget);
    readNumstat(result.stdout, counts);
  }
  if (selected.some((path) => !counts.has(path))) return unavailable('', budget);

  const patches = new Map<string, { text: string; lines: number }>();
  let characters = 0;
  for (const path of ordinary) {
    // When a file is replaced by a directory (or vice versa), a pathspec for the file
    // also selects the directory's contents. Their changes have the opposite status.
    const flags = parents.has(path) ? [`--diff-filter=${all.get(path) ?? ''}`] : [];
    const patch = diff(flags, [path]);
    if (patch.code !== 0 || !patch.stdout) return unavailable(firstError(patch), budget);
    const stat = counts.get(path);
    patches.set(path, { text: patch.stdout, lines: stat ? stat.added + stat.deleted : 0 });
    characters += patch.stdout.length;
  }

  const omitted: string[] = [];
  const patchLimit = diffBudget * 4;
  if (characters > patchLimit) {
    const ranked = [...patches].sort(([a, x], [b, y]) => y.lines - x.lines || compareStrings(a, b));
    for (const [path, patch] of ranked) {
      omitted.push(path);
      patches.delete(path);
      characters -= patch.text.length;
      if (characters <= patchLimit) break;
    }
  }

  const text = [...patches.values()].map((patch) => patch.text).join('');
  const comparison = reviewReplay(root, from, tip);
  function entries(paths: string[], limit: number): ReviewOmission[] {
    return paths.sort(compareStrings).slice(0, limit).map((path) => {
      const stat = counts.get(path);
      return {
        path,
        counts: stat ? `+${stat.added} / -${stat.deleted}` : 'binary (line counts unavailable)',
        command: `${comparison} -- ${quote(path)}`,
      };
    });
  }
  const overBudget = entries(omitted, LISTING_LIMIT);
  const generatedEntries = entries(generatedPaths, LISTING_LIMIT - overBudget.length);
  const more = omitted.length + generatedPaths.length - overBudget.length - generatedEntries.length;
  return { base, paths, text, error: null, budget, comparisonCommand: comparison, overBudget, generated: generatedEntries, more: more > 0 ? { count: more, command: comparison } : undefined };
}

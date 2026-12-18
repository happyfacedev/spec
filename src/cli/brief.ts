// `spec brief`: always exits 0 and prints problems as text (D17).
import { PATTERNS } from '../core/ids';
import { type ReviewDiff, USAGE_LINE, buildBriefWithMeasure } from '../core/brief';
import { wordingCandidates } from '../core/delta';
import { matchesAny } from '../core/glob';
import { relative } from 'node:path';
import type { Ticket } from '../core/model';
import { ROLES } from '../core/schemas';
import { buildIndex } from '../core/units';
import { toPosix } from '../io/fs';
import { git, isRepo, mergeBase } from '../io/git';
import type { Workspace } from '../io/workspace';
import type { Args } from './args';
import { generatedPaths } from './generated';
import { type Out, ok } from './output';
import { reviewDiff } from './reviewer-diff';
import { ticketSpecEdits } from './spec-delta';
import { narrowedSpecDiff } from './spec-round';
import { depsOf } from './tickets';
import { idsInFlight } from './ids-in-flight';
import { memberOnlyFor } from './overlap';
import { readModelImpact } from '../io/model-impact';

/** `git diff` of the spec folder against the merge base with the base branch, committed changes only, generated files left out (PIP-012/R11). */
export function specFolderDiff(ws: Workspace, ticket: Ticket | null = null): ReviewDiff {
  const base = ws.config?.baseBranch ?? 'main';
  const folder = toPosix(relative(ws.projectRoot, ws.specRoot)) || '.';
  if (!isRepo(ws.projectRoot)) return { base, paths: [folder], text: null, error: 'not a git repository' };
  const fork = mergeBase(ws.projectRoot, base, 'HEAD');
  if (!fork) return { base, paths: [folder], text: null, error: `no merge base with ${base}` };
  const excluded = generatedPaths(ws).map((p) => (/[*?[\]{}]/.test(p) ? `:(exclude,glob)${p}` : `:(exclude)${p}`));
  const globs = ws.config?.specGlobs ?? [];
  const extra: string[] = [];
  if (globs.length > 0) {
    const changed = git(ws.projectRoot, ['diff', '--name-only', '-z', '--no-renames', '--relative', fork, 'HEAD', '--', '.', ...excluded]);
    if (changed.code !== 0) return { base, paths: [folder], text: null, error: changed.stderr.trim().split('\n')[0] ?? 'git diff failed' };
    extra.push(...changed.stdout.split('\0').filter((path) =>
      folder !== '.' && !path.startsWith(folder + '/') && matchesAny(path, globs)));
  }
  // PIP-012/R15: a change outside the parsed spec cannot be attributed to cited units.
  const narrowed = extra.length === 0 && ticket?.data.type === 'proposal' ? narrowedSpecDiff(ws.projectRoot, ticket, base, folder, excluded) : null;
  if (narrowed) return narrowed;
  const paths = [folder, ...extra];
  const r = git(ws.projectRoot, ['diff', '--no-renames', '--no-color', fork, 'HEAD', '--', folder, ...extra.map((path) => `:(literal)${path}`), ...excluded]);
  if (r.code !== 0) return { base, paths, text: null, error: r.stderr.trim().split('\n')[0] ?? 'git diff failed' };
  return { base, paths, text: r.stdout, error: null };
}

/** The brief for one role and ID, with what only git knows: the reviewer's diff, a proposal's spec delta. */
export function briefFor(ws: Workspace, role: string, id: string, base: string | null = null, query = '', preparedEdits?: ReturnType<typeof ticketSpecEdits>) {
  const r = role.trim();
  const ticket = ws.tickets.tickets.find((t) => t.id === id.trim());
  const diff = r === 'reviewer' ? reviewDiff(ws, base ?? ws.config?.baseBranch ?? 'main') : null;
  // Every role's brief keeps what the branch changed whole (PIP-013/R5); only three show it as "New in the spec".
  const edits = preparedEdits !== undefined ? preparedEdits
    : ticket?.data.type === 'proposal' && (ROLES as readonly string[]).includes(r) ? ticketSpecEdits(ws) : null;
  const delta = edits?.delta ?? null;
  const wordingOnly = r === 'spec-review' && edits ? wordingCandidates(edits.delta, edits.before, edits.after) : [];
  const specDiff = r === 'spec-review' && ticket !== undefined ? specFolderDiff(ws, ticket) : null;
  const budgets = diff ? (diff.budget === undefined ? {} : { 'brief.reviewer': diff.budget }) : ws.config?.budgets;
  const advice = r === 'spec-writer' && ticket?.data.type === 'proposal' ? idsInFlight(ws, ticket) : [];
  // Every role gets the models its ticket touches, with instructions for its role (PIP-036/R1).
  const models = readModelImpact(ws.projectRoot);
  const tickets = PATTERNS.ticket.test(r) && !ws.tickets.tickets.some((t) => t.id === r) ? ws.allTickets() : ws.tickets;
  return buildBriefWithMeasure({ idsInFlight: advice, spec: ws.spec, index: buildIndex(ws.spec), tickets, role, id, budgets, diff, specDiff, delta, wordingOnly, deps: depsOf(ws), memberOnly: memberOnlyFor(ws), models, query, deltaMemberOnly: edits?.memberOnly });
}

/** An argument the skill loader left unexpanded: Claude Code passes `$1` itself when it is not given. */
const unexpanded = (a: string): string => (/^\$(\d+|ARGUMENTS)$/.test(a.trim()) ? '' : a);

export function cmdBrief(ws: Workspace, args: Args, stdin: string | null = null): Out {
  if (stdin !== null) {
    // The whole text as sent: its first word is the role, its second the ID, all of it the query.
    const text = stdin.replace(/\r?\n$/, '');
    const [role = '', id = ''] = text.trim().split(/\s+/).map(unexpanded);
    return ok(briefFor(ws, role, id, args.base, unexpanded(text)).text);
  }
  // SKILL.md passes '$0' '$1'. Seen live (Claude Code 2.1.311): a missing one arrives as the
  // literal text `$0` or `$1`, not as an empty string.
  const [role = '', id = '', ...extra] = args.positionals.map(unexpanded);
  if (extra.length > 0) return ok(`spec brief takes a role and one ID; ignored: ${extra.join(' ')}\n${USAGE_LINE}\n`);
  return ok(briefFor(ws, role, id, args.base, unexpanded(args.query ?? '')).text);
}

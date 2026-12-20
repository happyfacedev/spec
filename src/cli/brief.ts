// `spec brief`: always exits 0 and prints problems as text (D17).
import { PATTERNS, sortIds } from '../core/ids';
import { type ReverifyEvidence, type ReviewDiff, USAGE_LINE, buildBriefWithMeasure } from '../core/brief';
import { deltaScenarios, retiredScenarios, specDelta, wordingCandidates } from '../core/delta';
import { matchesAny } from '../core/glob';
import { computeImpact } from '../core/impact';
import { join, relative } from 'node:path';
import type { Ticket } from '../core/model';
import { parseSpec } from '../core/parse/spec';
import { parseTicket } from '../core/parse/tickets';
import { DEFAULT_MAX_HANDOFFS } from '../core/pipeline';
import { ROLES } from '../core/schemas';
import { bodyText } from '../core/ticket-edit';
import { buildIndex } from '../core/units';
import { toPosix } from '../io/fs';
import { catFiles, filesAt, git, isRepo, mergeBase } from '../io/git';
import type { Workspace } from '../io/workspace';
import type { Args } from './args';
import { committedSpec } from './committed-spec';
import { generatedPaths, isGenerated } from './generated';
import { type Out, ok } from './output';
import { reviewDiff } from './reviewer-diff';
import { ticketSpecEdits } from './spec-delta';
import { narrowedSpecDiff } from './spec-round';
import { depsOf } from './tickets';
import { idsInFlight } from './ids-in-flight';
import { memberOnlyFor } from './overlap';
import { readModelImpact } from '../io/model-impact';
import { resolveTicketPolicy, type TicketPolicy, type TicketPolicyFailure } from './ticket-comparison';

interface SpecFolderDiff extends ReviewDiff {
  readonly fork?: string;
  readonly from?: string;
}

/** `git diff` of the spec folder against the merge base with the base branch, committed changes only, generated files left out (PIP-012/R11). */
export function specFolderDiff(ws: Workspace, ticket: Ticket | null = null, policy = resolveTicketPolicy(ws, ticket, 'comparison')): SpecFolderDiff {
  const base = policy.baseBranch ?? 'base';
  if ('config' in policy) ws = { ...ws, projectRoot: policy.project, config: policy.config };
  const folder = toPosix(relative(ws.projectRoot, ws.specRoot)) || '.';
  if (!isRepo(ws.projectRoot)) {
    // PIP-012/S29 preserves the full-delta intro even when there can be no committed comparison.
    return { base: ws.config?.baseBranch ?? 'main', paths: [folder], text: null, error: 'not a git repository' };
  }
  if ('error' in policy) return { base, paths: [folder], text: null, error: policy.error };
  const fork = mergeBase(ws.projectRoot, policy.base, 'HEAD');
  if (!fork) return { base, paths: [folder], text: null, error: `no merge base with ${base}` };
  const excluded = generatedPaths(ws).map((p) => (/[*?[\]{}]/.test(p) ? `:(exclude,glob)${p}` : `:(exclude)${p}`));
  const globs = ws.config?.specGlobs ?? [];
  const extra: string[] = [];
  if (globs.length > 0) {
    const changed = git(ws.projectRoot, ['diff', '--name-only', '-z', '--no-renames', '--relative', fork, 'HEAD', '--', '.', ...excluded]);
    if (changed.code !== 0) return { base, fork, paths: [folder], text: null, error: changed.stderr.trim().split('\n')[0] ?? 'git diff failed' };
    extra.push(...changed.stdout.split('\0').filter((path) =>
      folder !== '.' && !path.startsWith(folder + '/') && matchesAny(path, globs)));
  }
  // PIP-012/R15: a change outside the parsed spec cannot be attributed to cited units.
  const narrowed = extra.length === 0 && ticket?.data.type === 'proposal' ? narrowedSpecDiff(ws.projectRoot, ticket, policy.base, folder, excluded) : null;
  if (narrowed) return { ...narrowed, base, fork };
  const paths = [folder, ...extra];
  const r = git(ws.projectRoot, ['diff', '--no-renames', '--no-color', fork, 'HEAD', '--', folder, ...extra.map((path) => `:(literal)${path}`), ...excluded]);
  if (r.code !== 0) return { base, fork, paths, text: null, error: r.stderr.trim().split('\n')[0] ?? 'git diff failed' };
  return { base, fork, from: fork, paths, text: r.stdout, error: null };
}

/** Match the scenarios in the shown delta against the original depth-one flags (PIP-012/R11). */
function reviewReverify(ws: Workspace, ticket: Ticket, diff: SpecFolderDiff): ReverifyEvidence | null {
  const project = ws.projectRoot;
  const folder = diff.paths[0] ?? '.';
  const [baseFile, headFile] = diff.fork === undefined ? [] : catFiles(project, [`${diff.fork}:./${ticket.file}`, `HEAD:./${ticket.file}`]);
  const decoder = new TextDecoder();
  const baseText = baseFile ? decoder.decode(baseFile) : null;
  const original = baseText === null ? null : parseTicket(ticket.file, baseText).ticket;
  const proposal = original?.id === ticket.id && original.data.type === 'proposal' ? original : null;
  const readBody = (text: string) => bodyText(text.replace(/\r\n/g, '\n'));
  const body = baseText === null ? null : readBody(baseText);
  const headBody = headFile ? readBody(decoder.decode(headFile)) : null;
  const bodyChanged = body !== null && (readBody(ticket.text) !== body || (headBody !== null && headBody !== body));
  if (diff.text === '') return bodyChanged ? { scenarios: [], body, bodyChanged, missing: [] } : null;

  const baseline = diff.fork === undefined ? null : committedSpec(project, folder, diff.fork);
  // Use the same parsed-unit comparison as the narrowed diff. The review delta can include lint errors.
  const indexAt = (revision: string) => {
    const files = filesAt(project, revision, folder);
    return files && buildIndex(parseSpec(files));
  };
  const before = diff.from === diff.fork ? baseline?.index ?? null : diff.from === undefined ? null : indexAt(diff.from);
  const after = before === null ? null : indexAt('HEAD');
  const delta = before && after ? specDelta(diff.base, before, after) : null;
  const changed = delta && before && after ? [...deltaScenarios(delta), ...retiredScenarios(delta, after)].filter((id) => {
    const unit = after.byId.get(id) ?? before.byId.get(id);
    return unit !== undefined && !isGenerated(ws, toPosix(join(folder, unit.file)));
  }) : null;
  if (changed?.length === 0) return bodyChanged ? { scenarios: [], body, bodyChanged, missing: [] } : null;

  const impact = baseline && proposal ? computeImpact(baseline.spec, baseline.index, proposal.id, proposal, { depth: 1 }) : null;
  const flagged = new Set(impact?.reverify.flatMap((item) => item.scenarios));
  const scenarios = sortIds((changed ?? []).filter((id) => flagged.has(id)));
  const missing: string[] = [];
  if (proposal === null || impact?.unresolved.length) missing.push('merge-base proposal scope');
  if (baseline === null) missing.push('merge-base re-verify flags');
  if (body === null) missing.push('merge-base proposal body');
  if (changed === null && baseline !== null) missing.push('committed scenario delta');
  if (scenarios.length === 0 && missing.length === 0 && !bodyChanged) return null;
  return { scenarios, body, bodyChanged, missing };
}

/** The brief for one role and ID, with what only git knows: the reviewer's diff, a proposal's spec delta. */
export function briefFor(ws: Workspace, role: string, id: string, base: string | null = null, query = '', preparedEdits?: ReturnType<typeof ticketSpecEdits>, preparedPolicy?: TicketPolicy | TicketPolicyFailure) {
  const r = role.trim();
  const ticket = ws.tickets.tickets.find((t) => t.id === id.trim());
  const proposal = ticket?.data.type === 'proposal' && (ROLES as readonly string[]).includes(r);
  const selected = preparedPolicy ?? (proposal || r === 'spec-review' || (r === 'reviewer' && base === null)
    ? resolveTicketPolicy(ws, ticket ?? null, 'comparison') : null);
  const policy = selected !== null && 'config' in selected ? selected : null;
  const baseWorkspace = policy === null ? ws : { ...ws, projectRoot: policy.project, config: policy.config };
  const reviewBase = base ?? selected;
  const diff = r === 'reviewer' && reviewBase !== null ? reviewDiff(ws, reviewBase) : null;
  // Every role's brief keeps what the branch changed whole (PIP-013/R5); only three show it as "New in the spec".
  const edits = preparedEdits !== undefined ? preparedEdits
    : proposal && policy ? ticketSpecEdits(baseWorkspace, policy.base) : null;
  const delta = edits && policy ? { ...edits.delta, base: policy.baseBranch } : edits?.delta ?? null;
  const wordingOnly = r === 'spec-review' && edits ? wordingCandidates(edits.delta, edits.before, edits.after) : [];
  const specDiff = r === 'spec-review' && ticket !== undefined && selected !== null ? specFolderDiff(ws, ticket, selected) : null;
  const reverifyEvidence = specDiff && proposal ? reviewReverify(baseWorkspace, ticket, specDiff) : null;
  const budgets = diff ? (diff.budget === undefined ? {} : { 'brief.reviewer': diff.budget }) : ws.config?.budgets;
  const advice = r === 'spec-writer' && proposal && policy ? idsInFlight(baseWorkspace, ticket, policy.base) : [];
  // Every role gets the models its ticket touches, with instructions for its role (PIP-036/R1).
  const models = readModelImpact(ws.projectRoot);
  const tickets = PATTERNS.ticket.test(r) && !ws.tickets.tickets.some((t) => t.id === r) ? ws.allTickets() : ws.tickets;
  const handoffPolicy = r === 'implementer' && ticket !== undefined
    ? (preparedPolicy === undefined ? resolveTicketPolicy(ws, ticket) : preparedPolicy) : null;
  const maxHandoffs = handoffPolicy && 'config' in handoffPolicy ? handoffPolicy.config.maxHandoffs ?? DEFAULT_MAX_HANDOFFS : undefined;
  return buildBriefWithMeasure({ idsInFlight: advice, spec: ws.spec, index: buildIndex(ws.spec), tickets, role, id, budgets, maxHandoffs, diff, specDiff, reverifyEvidence, delta, wordingOnly, deps: depsOf(ws), memberOnly: memberOnlyFor(ws), models, query, deltaMemberOnly: edits?.memberOnly });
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

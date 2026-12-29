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
import { DEFAULT_MAX_HANDOFFS, openMerge } from '../core/pipeline';
import { ROLES, type Role } from '../core/schemas';
import { bodyText } from '../core/ticket-edit';
import { buildIndex } from '../core/units';
import { realPath, toPosix } from '../io/fs';
import { catFiles, filesAt, git, gitContext, mergeBase, resolveCommit } from '../io/git';
import { keptMerge, stageMerges } from '../io/merge-stage';
import { unitClashes } from './unit-sync';
import type { Workspace } from '../io/workspace';
import type { Args } from './args';
import { committedSpec, specFolder } from './committed-spec';
import { liveTexts, shownTexts } from './given-texts';
import { generatedPaths, isGenerated } from './generated';
import { type Out, ok } from './output';
import { REVIEW_DIFF_FLAGS, mergeReviewDiff, reviewDiff, reviewReplay } from './reviewer-diff';
import { ticketSpecEdits } from './spec-delta';
import { narrowedSpecDiff } from './spec-round';
import { projectBaseBranch, resolveTicketPolicy, type TicketPolicy, type TicketPolicyFailure } from './ticket-comparison';
import { namedMachinery } from './ticket-machinery';
import { depsOf } from './tickets';
import { idsInFlight } from './ids-in-flight';
import { memberOnlyFor } from './overlap';
import { readModelImpact } from '../io/model-impact';

interface SpecFolderDiff extends ReviewDiff {
  readonly fork?: string;
  readonly from?: string;
  readonly head?: string;
}

/** `git diff` of the spec folder against the merge base with the base branch, committed changes only, generated files left out (PIP-012/R11). */
export function specFolderDiff(ws: Workspace, ticket: Ticket | null = null, policy = resolveTicketPolicy(ws, ticket, 'comparison')): SpecFolderDiff {
  const base = policy.baseBranch ?? 'base';
  if ('config' in policy) ws = { ...ws, projectRoot: policy.project, config: policy.config };
  const project = ws.projectRoot;
  const folder = toPosix(relative(ws.projectRoot, ws.specRoot)) || '.';
  const top = git(project, ['rev-parse', '--show-toplevel']);
  if (top.code !== 0) {
    // PIP-012/S29 preserves the full-delta intro even when there can be no committed comparison.
    return { base: ws.config?.baseBranch ?? 'main', paths: [folder], text: null, error: 'not a git repository' };
  }
  if ('error' in policy) return { base, paths: [folder], text: null, error: policy.error };
  const tip = policy.base;
  const head = resolveCommit(project, 'HEAD');
  const fork = head ? mergeBase(project, tip, head) : null;
  if (!head || !fork) return { base, paths: [folder], text: null, error: `no merge base with ${base}` };
  const comparisonCommand = reviewReplay(realPath(top.stdout.slice(0, -1)), fork, head);
  const excluded = generatedPaths(ws).map((p) => (/[*?[\]{}]/.test(p) ? `:(exclude,glob)${p}` : `:(exclude)${p}`));
  const globs = ws.config?.specGlobs ?? [];
  const extra: string[] = [];
  if (globs.length > 0) {
    const changed = git(project, ['diff', ...REVIEW_DIFF_FLAGS, '--name-only', '-z', '--relative', fork, head, '--', '.', ...excluded]);
    if (changed.code !== 0) return { base, fork, head, paths: [folder], text: null, error: changed.stderr.trim().split('\n')[0] ?? 'git diff failed' };
    extra.push(...changed.stdout.split('\0').filter((path) =>
      folder !== '.' && !path.startsWith(folder + '/') && matchesAny(path, globs)));
  }
  // PIP-012/R15: a change outside the parsed spec cannot be attributed to cited units.
  const narrowed = extra.length === 0 && ticket?.data.type === 'proposal'
    ? narrowedSpecDiff(project, ticket, base, folder, excluded, { tip, head, fork }) : null;
  if (narrowed) return { ...narrowed, base, fork, head, comparisonCommand };
  const paths = [folder, ...extra];
  const r = git(project, ['diff', ...REVIEW_DIFF_FLAGS, fork, head, '--', folder, ...extra.map((path) => `:(literal)${path}`), ...excluded]);
  if (r.code !== 0) return { base, fork, head, paths, text: null, error: r.stderr.trim().split('\n')[0] ?? 'git diff failed' };
  return { base, fork, head, from: fork, paths, text: r.stdout, error: null, comparisonCommand };
}

/** Match the scenarios in the shown delta against the original depth-one flags (PIP-012/R11). */
function reviewReverify(ws: Workspace, ticket: Ticket, diff: SpecFolderDiff): ReverifyEvidence | null {
  const project = ws.projectRoot;
  const folder = diff.paths[0] ?? '.';
  const [baseFile, headFile] = diff.fork === undefined || diff.head === undefined
    ? [] : catFiles(project, [`${diff.fork}:./${ticket.file}`, `${diff.head}:./${ticket.file}`]);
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
  const after = before === null || diff.head === undefined ? null : indexAt(diff.head);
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

interface PreparedBrief {
  readonly edits?: ReturnType<typeof ticketSpecEdits> | undefined;
  readonly policy: TicketPolicy | TicketPolicyFailure | null;
  readonly hasWorktree: boolean;
}

export function briefTicketPolicy(ws: Workspace, ticket: Ticket, snapshot = ws.ticketGit.baseResolution, mode: 'check' | 'comparison' = 'check') {
  return gitContext(ws.specRoot) !== 'none' || gitContext(ws.projectRoot) !== 'none'
    ? resolveTicketPolicy(ws, ticket, mode, undefined, snapshot) : null;
}

/** The brief for one role and ID, with the path policy, review comparison and spec delta from Git. */
export function briefFor(ws: Workspace, role: string, id: string, base: string | null = null, query = '', prepared?: PreparedBrief) {
  const r = role.trim();
  const ticket = ws.tickets.tickets.find((t) => t.id === id.trim());
  const ticketRole = ticket !== undefined && (ROLES as readonly string[]).includes(r);
  const proposal = ticket?.data.type === 'proposal' && ticketRole;
  const selected = prepared !== undefined ? prepared.policy
    : ticketRole ? briefTicketPolicy(ws, ticket, undefined, 'comparison') : null;
  const policy = selected !== null && 'config' in selected ? selected : null;
  const baseWorkspace = policy === null ? ws : { ...ws, projectRoot: policy.project, config: policy.config };
  const pathPolicy = selected === null || !ticketRole ? undefined : {
    baseBranch: selected.baseBranch ?? projectBaseBranch(ws),
    policy: policy && r === 'implementer' ? { ...policy, machinery: namedMachinery(ws, ticket, policy) } : policy,
  };
  const editingProposal = ticket?.data.type === 'proposal' && (r === 'spec-writer' || r === 'tester' || r === 'implementer');
  const sharedConfigPath = editingProposal
    ? toPosix(join(policy?.specPrefix ?? relative(ws.projectRoot, ws.specRoot), 'config.json')) : undefined;
  // Both review groups report unavailable diffs even when there is no Git-backed path policy.
  const against = () => selected ?? resolveTicketPolicy(ws, ticket ?? null, 'comparison');
  const merging = ticket !== undefined && openMerge(ticket.data.history).length > 0;
  const diff = r !== 'reviewer' ? null : merging ? mergeReviewDiff(ws, ticket, against()) : reviewDiff(ws, base ?? against(), ticket);
  // Every role's brief keeps what the branch changed whole (PIP-013/R5); only three show it as "New in the spec".
  const edits = prepared?.edits !== undefined ? prepared.edits
    : proposal && policy ? ticketSpecEdits(baseWorkspace, policy.base) : null;
  const delta = edits && policy ? { ...edits.delta, base: policy.baseBranch } : edits?.delta ?? null;
  const wordingOnly = r === 'spec-review' && edits ? wordingCandidates(edits.delta, edits.before, edits.after) : [];
  const specDiff = r === 'spec-review' && ticket !== undefined ? specFolderDiff(ws, ticket, selected ?? undefined) : null;
  const reviewComparisonCommand = ticket && (r === 'reviewer' || r === 'spec-review')
    ? prepared?.hasWorktree === false ? null : (diff ?? specDiff)?.comparisonCommand ?? null
    : undefined;
  const reverifyEvidence = specDiff && proposal ? reviewReverify(baseWorkspace, ticket, specDiff) : null;
  const budgets = diff ? (diff.budget === undefined ? {} : { 'brief.reviewer': diff.budget }) : ws.config?.budgets;
  const advice = r === 'spec-writer' && proposal && policy ? idsInFlight(baseWorkspace, ticket, policy.base) : [];
  // Every role gets the models its ticket touches, with instructions for its role (PIP-036/R1).
  const models = readModelImpact(ws.projectRoot);
  const tickets = PATTERNS.ticket.test(r) && !ws.tickets.tickets.some((t) => t.id === r) ? ws.allTickets() : ws.tickets;
  const handoffPolicy = r === 'implementer' && ticket !== undefined
    ? (prepared?.policy ?? resolveTicketPolicy(ws, ticket)) : null;
  const maxHandoffs = handoffPolicy && 'config' in handoffPolicy ? handoffPolicy.config.maxHandoffs ?? DEFAULT_MAX_HANDOFFS : undefined;
  const { projectRoot } = baseWorkspace;
  const givenTexts = !proposal || merging ? []
    : r === 'reviewer' ? shownTexts(projectRoot, specFolder(baseWorkspace), ticket)
      : liveTexts(projectRoot, specFolder(baseWorkspace), ticket, r as Role, policy?.base) ?? [];
  return buildBriefWithMeasure({
    givenTexts, idsInFlight: advice, spec: ws.spec, index: buildIndex(ws.spec), tickets, role, id, budgets, maxHandoffs, diff, specDiff,
    reverifyEvidence, delta, wordingOnly, deps: depsOf(ws), memberOnly: memberOnlyFor(ws), models, query,
    deltaMemberOnly: edits?.memberOnly, pathPolicy, sharedConfigPath, reviewComparisonCommand,
    mergeStash: merging && r === 'implementer' ? keptMerge(ws.projectRoot, ticket.id, policy?.base ?? projectBaseBranch(ws)) : null,
    mergeClashes: merging && r === 'implementer'
      ? unitClashes(baseWorkspace, stageMerges(ws.projectRoot, ticket, policy?.base ?? projectBaseBranch(ws))) : undefined,
  });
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

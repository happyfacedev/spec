import { createHash } from 'node:crypto';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { specDelta } from '../core/delta';
import { isSpecPath, matchesAny, isMachinery } from '../core/glob';
import type { Ticket } from '../core/model';
import { parseConfig } from '../core/parse/tickets';
import { routingBase } from '../core/pipeline';
import { FORMAT_VERSION, type Config, type Role } from '../core/schemas';
import { owningFeature } from '../core/scope';
import { statusOf } from '../core/units';
import { realPath, toPosix } from '../io/fs';
import { catFileBatch, checkedOutLocalBranch, currentBranch, git, isRepo, mergeBase, projectRelative, resolveBaseRef, resolveCommit } from '../io/git';
import { resolveProjectRoot } from '../io/root';
import { ticketAt, type TicketGitState } from '../io/ticket-git';
import { loadSetupPaths, loadStageStartRecord, readStageRouting } from '../io/ticket-state';
import { treeKey } from '../io/test-run-store';
import type { Workspace } from '../io/workspace';
import { committedSpec, specFolder } from './committed-spec';
import { isGenerated } from './generated';

const isUnder = (path: string, dir: string) => dir === '.' || path === dir || path.startsWith(dir + '/');

export function firstRoutingBase(ws: Workspace, ticket: Ticket, role: Role): string | undefined {
  if (ticket.data.history.length !== 0 || ticket.data.stage !== role) return undefined;
  return loadStageStartRecord(ws.projectRoot, ticket.id, role)?.routingBase;
}

/** Read the shared configuration and its content identity from an immutable Git revision. */
export function configAt(ws: Workspace, commit: string, root = ws.specRoot) {
  const path = toPosix(relative(root, join(ws.specRoot, 'config.json')));
  const { code, objects } = catFileBatch(root, [`${commit}:./${path}`]);
  const [object] = objects;
  if (code !== 0 || object?.type !== 'blob') {
    // A missing blob can also mean the tree still names a config whose object cannot be read.
    const entry = code === 0 && object === null ? git(root, ['ls-tree', '--name-only', '-z', commit, '--', path]) : null;
    return { config: null, newer: false, missing: entry?.code === 0 && entry.stdout === '' } as const;
  }
  const blob = object.contents;
  const { config, findings } = parseConfig('config.json', Buffer.from(blob).toString('utf8'));
  const newer = (config?.formatVersion ?? FORMAT_VERSION) > FORMAT_VERSION
    || findings.some((f) => f.message.includes('Unrecognized key'));
  if (!config || newer || (config.formatVersion ?? 0) < 2) return { config: null, newer } as const;
  return { config, digest: createHash('sha256').update(blob).digest('hex') };
}

function primaryCheckout(root: string): string {
  return git(root, ['worktree', 'list', '--porcelain', '-z']).stdout.split('\0', 1)[0]?.match(/^worktree (.+)$/s)?.[1] ?? root;
}

export function projectBaseBranch(ws: Workspace): string {
  const root = ws.projectRoot;
  const branch = currentBranch(ws.ticketGit.primaryWorktree ?? primaryCheckout(root));
  if (branch !== null && !branch.startsWith('ticket/')) {
    const { config } = configAt(ws, `refs/heads/${branch}`);
    if (config && !config.baseBranch.startsWith('ticket/')) return config.baseBranch;
  }
  const remote = git(root, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']).stdout.trim();
  const name = /^refs\/remotes\/origin\/(.+)$/.exec(remote)?.[1];
  return name !== undefined && !name.startsWith('ticket/') ? name : 'main';
}

/** Resolve the admission ref, or derive it from the committed primary checkout for a legacy ticket. */
export function resolveTicketPolicy(ws: Workspace, ticket?: Ticket | string | null, mode: 'check' | 'comparison' | 'direct' | 'start' = 'check',
  root = isRepo(ws.specRoot) ? ws.specRoot : ws.projectRoot, snapshot?: TicketGitState['baseResolution']): TicketPolicy | TicketPolicyFailure {
  const branch = ticket === undefined ? checkedOutLocalBranch(root) : null;
  const checkedOut = branch?.startsWith('ticket/') ? branch.slice('ticket/'.length) : undefined;
  const id = typeof ticket === 'string' ? ticket : ticket?.id ?? checkedOut;
  const history = typeof ticket === 'object' ? ticket?.data.history : ws.tickets.tickets.find((t) => t.id === id)?.data.history;
  const routing = id === undefined ? { start: null, recordedStage: false } : readStageRouting(root, id);
  const start = 'error' in routing ? null : routing.start;
  const recorded = start?.routingBase;
  let sourceConfig: Config | undefined;
  const fail = (error: string, baseBranch: string | null = null, base: string | null = null, restoreBranch?: string): TicketPolicyFailure =>
    ({ error, baseBranch, base, recorded: recorded !== undefined, sourceConfig, ...(restoreBranch === undefined ? {} : { restoreBranch }) });
  if ('error' in routing) return fail(routing.error);
  const copy = routingBase(history ?? []);
  if (recorded !== undefined && (routing.recordedStage || (history?.length ?? 0) > 0) && copy !== recorded) {
    return fail(copy === undefined ? `first history entry is missing routingBase ${recorded} recorded at stage start`
      : `stage-start routingBase ${recorded} disagrees with first history routingBase ${copy}`);
  }
  const prefix = git(root, ['rev-parse', '--show-prefix']).stdout.replace(/\n$/, '');
  const path = toPosix(join(prefix, relative(root, join(ws.specRoot, 'config.json'))));
  const syncPin = ' (sync the ticket worktree with main to update its pinned CLI)';
  const isTicketRef = (ref: string) => /^(?:refs\/heads\/|refs\/remotes\/[^/]+\/)?ticket\//.test(ref);
  const pinned = snapshot?.result && 'tip' in snapshot.result ? snapshot.result : null;
  let baseBranch = recorded;
  let source: { ref: string; tip: string; policy: ReturnType<typeof configAt>; direct: boolean } | undefined;
  if (baseBranch === undefined) {
    const checkout = git(root, ['rev-parse', '--show-toplevel']).stdout.replace(/\n$/, '');
    const primary = realPath(checkout) === ws.ticketGit.repoTop && ws.ticketGit.primaryWorktree !== null
      ? ws.ticketGit.primaryWorktree : primaryCheckout(root);
    const checkedOut = checkedOutLocalBranch(primary);
    const inPrimary = realPath(primary) === realPath(checkout);
    const direct = id !== undefined && mode === 'direct' && inPrimary && checkedOut !== `ticket/${id}`;
    const switched = id !== undefined && mode !== 'start' && inPrimary && checkedOut === `ticket/${id}`;
    const previous = switched ? git(primary, ['rev-parse', '--symbolic-full-name', '@{-1}']).stdout.trim() : '';
    const branch = previous.startsWith('refs/heads/') ? previous.slice('refs/heads/'.length) : checkedOut;
    if (branch === null) return { ...fail('the primary checkout is detached'), detachedSource: true };
    if (branch.startsWith('ticket/')) {
      const refusal = fail(`the primary checkout is on ticket branch ${branch}`, null, null,
        switched && previous.startsWith('refs/heads/') ? branch : undefined);
      if (!direct) return refusal;
      // The direct-start sync can be undone under PIP-002/R6. Its source cannot admit the stage.
      const tip = resolveCommit(root, `refs/heads/${branch}`);
      const syncBase = tip === null ? undefined : configAt(ws, tip, root).config?.baseBranch;
      if (syncBase === undefined || isTicketRef(syncBase)) return { ...refusal, directTicketSwitch: true };
      const ref = resolveBaseRef(root, syncBase);
      return 'error' in ref || isTicketRef(ref.ref) ? { ...refusal, directTicketSwitch: true }
        : { ...refusal, directTicketSwitch: true, provisional: { baseBranch: syncBase, base: ref.tip, syncRef: ref.ref } };
    }
    const ref = `refs/heads/${branch}`;
    const tip = pinned?.ref === ref ? pinned.tip : resolveCommit(root, ref);
    const policy = tip === null ? null : configAt(ws, tip, root);
    if (tip === null || !policy?.config) {
      const missing = tip === null ? resolveCommit(root, 'HEAD') === null : policy !== null && 'missing' in policy && policy.missing;
      return {
        ...fail(`cannot read committed config ${path} on primary checkout branch ${branch}${policy?.newer ? syncPin : ''}`),
        ...(missing ? { missingSource: { tip } } : {}),
      };
    }
    // A standalone comparison can follow a manual checkout through its preceding branch's
    // config. Only the direct stage path uses that branch's tip as the comparison itself.
    source = { ref, tip, policy, direct: direct || (switched && (mode === 'check' || start !== null)) };
    sourceConfig = policy.config;
    baseBranch = sourceConfig.baseBranch;
  }
  if (isTicketRef(baseBranch)) return fail(`routing base ref ${baseBranch} names a ticket branch`, baseBranch);
  const ref = snapshot?.name === baseBranch ? snapshot.result
    : resolveBaseRef(root, baseBranch, undefined, (name) => name === source?.ref ? source.tip : resolveCommit(root, name));
  if ('error' in ref) return { ...fail(ref.error, baseBranch), unresolvedBaseRef: true };
  if (isTicketRef(ref.ref)) return fail(`routing base ref ${baseBranch} names a ticket branch`, baseBranch);
  const base = source?.direct ? source.tip : ref.tip;
  const policy = base === source?.tip ? source.policy : configAt(ws, base, root);
  if (!policy.config) return fail(`cannot read stage policy from committed config ${path} on ${baseBranch}${policy.newer ? syncPin : ''}`, baseBranch, base);
  const { config, digest } = policy;
  const project = resolveProjectRoot(ws.specRoot, config.projectRoot);
  const specPrefix = specFolder({ ...ws, projectRoot: project });
  const ticketsPrefix = config.tickets.adapter === 'files' ? toPosix(relative(project, resolve(project, config.tickets.dir))) || '.' : '';
  return {
    baseBranch, base, config, digest, project, specPrefix, ticketsPrefix, start,
    syncRef: source?.direct ? source.ref : ref.ref,
  };
}

export function compareTicket(ws: Workspace, ticket: Ticket, policy: TicketPolicy): TicketComparison | { error: string } {
  const root = ws.projectRoot;
  const { base, config, project, specPrefix, ticketsPrefix } = policy;
  const head = resolveCommit(root, 'HEAD');
  const fork = head === null ? null : mergeBase(root, base, head);
  const tree = fork === null ? null : treeKey(root);
  if (!fork || !tree) return { error: 'git could not read the ticket comparison' } as const;

  const changed = git(root, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', '--ignore-submodules=none', fork, tree]);
  if (changed.code !== 0) return { error: 'git could not read the changed paths' } as const;
  const setup = new Set(loadSetupPaths(root, ticket.id));
  const paths = projectRelative(project, changed.stdout.split('\0').filter((path) => path !== '' && !setup.has(path)));
  const configChanged = paths.includes(toPosix(join(specPrefix, 'config.json')));
  const baseWorkspace = { ...ws, projectRoot: project, config };
  const isTest = (path: string): boolean => !isUnder(path, specPrefix) && !isSpecPath(path, specPrefix, config.specGlobs)
    && matchesAny(path, config.testGlobs);
  const codePaths = paths.filter((path) => path !== '..' && !path.startsWith('../') && !isAbsolute(path)
    && (!ticketsPrefix || !isUnder(path, ticketsPrefix)) && !isUnder(path, specPrefix)
    && !isSpecPath(path, specPrefix, config.specGlobs) && !isTest(path)
    && !matchesAny(path, config.protectedGlobs) && !isGenerated(baseWorkspace, path));

  const folder = specFolder(ws);
  const before = committedSpec(root, folder, fork);
  const after = committedSpec(root, folder, tree);
  if (!before || !after) return { error: 'could not read the spec on both sides of the comparison' } as const;
  const delta = specDelta(base, before.index, after.index);
  const editedDefinitions = [...before.index.byId.values()].filter((unit) => {
    if (unit.type !== 'field' && unit.type !== 'invariant') return false;
    const now = after.index.byId.get(unit.id);
    return !now || delta.changed.includes(unit.id)
      || (statusOf(unit, before.index.byId) !== 'removed' && statusOf(now, after.index.byId) === 'removed');
  }).map((unit) => unit.id);

  return { ...policy, fork, tree, configChanged, codePaths, isTest, before, after, delta, editedDefinitions };
}

export interface TicketPolicy {
  readonly baseBranch: string;
  readonly base: string;
  readonly project: string;
  readonly config: Config;
  readonly digest: string;
  readonly start: NonNullable<ReturnType<typeof loadStageStartRecord>> | null;
  readonly syncRef: string;
  readonly specPrefix: string;
  readonly ticketsPrefix: string;
}

export interface TicketPolicyFailure {
  readonly baseBranch: string | null;
  readonly base: string | null;
  readonly error: string;
  readonly recorded: boolean;
  readonly missingSource?: { readonly tip: string | null };
  readonly detachedSource?: true;
  readonly unresolvedBaseRef?: true;
  readonly sourceConfig?: Config | undefined;
  readonly restoreBranch?: string;
  readonly directTicketSwitch?: true;
  readonly provisional?: Pick<TicketPolicy, 'baseBranch' | 'base' | 'syncRef'>;
}

export interface TicketComparison extends TicketPolicy {
  readonly fork: string;
  readonly tree: string;
  readonly configChanged: boolean;
  readonly codePaths: readonly string[];
  readonly isTest: (path: string) => boolean;
  readonly before: NonNullable<ReturnType<typeof committedSpec>>;
  readonly after: NonNullable<ReturnType<typeof committedSpec>>;
  readonly delta: ReturnType<typeof specDelta>;
  readonly editedDefinitions: readonly string[];
}

/**
 * PIP-005/R10: the machinery a ticket names in its file at the base tip, so its own branch cannot change the answer. With a
 * command store the live ticket names it. No readable file at the base tip names none.
 */
export function machineryAtBase(ticket: Ticket, { base, config, project, specPrefix }: Pick<TicketPolicy, 'base' | 'config' | 'project' | 'specPrefix'>): string[] {
  const { tickets } = config;
  const filed = tickets.adapter === 'command' ? ticket
    : ticketAt(project, base, toPosix(relative(project, resolve(project, tickets.dir, `${ticket.id}.md`))));
  return (filed?.data.touches ?? []).filter((entry) => isMachinery(entry, specPrefix));
}

export function requiresFinalReview(ticket: Ticket, comparison: TicketComparison): boolean {
  const { configChanged, config, codePaths, delta, editedDefinitions } = comparison;
  if (configChanged || machineryAtBase(ticket, comparison).length > 0) return true;
  if (codePaths.length === 0) return false;
  if (editedDefinitions.length > 0 || codePaths.some((path) => matchesAny(path, config.reviewRiskGlobs))) return true;
  const features = new Set([...delta.added, ...delta.changed, ...delta.removed, ...delta.reworded,
    ...ticket.data.touches, ...ticket.data.violates].map(owningFeature).filter((id) => id !== null));
  return features.size >= 2;
}

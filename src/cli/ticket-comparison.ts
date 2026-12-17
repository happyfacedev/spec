import { isAbsolute, join, relative, resolve } from 'node:path';
import { specDelta } from '../core/delta';
import { isSpecPath, matchesAny } from '../core/glob';
import type { Ticket } from '../core/model';
import { parseConfig } from '../core/parse/tickets';
import { routingBase } from '../core/pipeline';
import type { Config, Role } from '../core/schemas';
import { owningFeature } from '../core/scope';
import { statusOf } from '../core/units';
import { toPosix } from '../io/fs';
import { git, mergeBase, projectRelative, resolveCommit } from '../io/git';
import { resolveProjectRoot } from '../io/root';
import { loadSetupPaths, loadStageStartRecord } from '../io/ticket-state';
import { treeKey } from '../io/test-run-store';
import type { Workspace } from '../io/workspace';
import { committedSpec } from './committed-spec';
import { isGenerated } from './generated';

const isUnder = (path: string, dir: string) => dir === '.' || path === dir || path.startsWith(dir + '/');

export function firstRoutingBase(ws: Workspace, ticket: Ticket, role: Role): string | undefined {
  if (ticket.data.history.length !== 0 || ticket.data.stage !== role) return undefined;
  return loadStageStartRecord(ws.projectRoot, ticket.id, role)?.routingBase;
}

/** Read the shared configuration from an immutable Git revision. */
export function configAt(ws: Workspace, commit: string): Config | null {
  const path = toPosix(relative(ws.projectRoot, join(ws.specRoot, 'config.json')));
  const blob = git(ws.projectRoot, ['cat-file', 'blob', `${commit}:./${path}`]);
  return blob.code === 0 ? parseConfig('config.json', blob.stdout).config : null;
}

/** Compare the accepted stage tree with its fork, interpreting paths under the resolved base policy. */
export function resolveTicketPolicy(ws: Workspace, ticket: Ticket, role: Role): TicketPolicy | { error: string } {
  const root = ws.projectRoot;
  const baseBranch = routingBase(ticket.data.history) ?? firstRoutingBase(ws, ticket, role) ?? ws.config?.baseBranch ?? 'main';
  const base = resolveCommit(root, `refs/heads/${baseBranch}`);
  if (!base) return { error: `could not resolve ${baseBranch}` } as const;
  const config = configAt(ws, base);
  if (!config) return { error: 'the committed config.json is missing or invalid' } as const;
  const project = resolveProjectRoot(ws.specRoot, config.projectRoot);
  const specPrefix = toPosix(relative(project, ws.specRoot)) || '.';
  const ticketsPrefix = config.tickets.adapter === 'files' ? toPosix(relative(project, resolve(project, config.tickets.dir))) || '.' : '';
  return { base, config, project, specPrefix, ticketsPrefix };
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

  const folder = toPosix(relative(root, ws.specRoot));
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

  return { base, fork, tree, project, config, configChanged, codePaths, isTest, before, after, delta, editedDefinitions,
    specPrefix, ticketsPrefix };
}

interface TicketPolicy {
  readonly base: string;
  readonly project: string;
  readonly config: Config;
  readonly specPrefix: string;
  readonly ticketsPrefix: string;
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

export function requiresFinalReview(ticket: Ticket, comparison: TicketComparison): boolean {
  const { configChanged, config, codePaths, delta, editedDefinitions } = comparison;
  if (configChanged) return true;
  if (codePaths.length === 0) return false;
  if (editedDefinitions.length > 0 || codePaths.some((path) => matchesAny(path, config.reviewRiskGlobs))) return true;
  const features = new Set([...delta.added, ...delta.changed, ...delta.removed, ...delta.reworded,
    ...ticket.data.touches, ...ticket.data.violates].map(owningFeature).filter((id) => id !== null));
  return features.size >= 2;
}

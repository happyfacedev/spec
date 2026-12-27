// PIP-071: the one place that decides which machinery a ticket has. The review decision, the merge and the reviewer's diff read it.
import { posix, relative, resolve } from 'node:path';
import { coversPath, isMachinery, isRootMachinery, matchesAny } from '../core/glob';
import type { Ticket } from '../core/model';
import type { Config } from '../core/schemas';
import { realPath, relativeInside, toPosix } from '../io/fs';
import { git, projectRelative } from '../io/git';
import { ticketAt } from '../io/ticket-git';
import type { Workspace } from '../io/workspace';
import type { TicketPolicy } from './ticket-comparison';

/** `config` is null when the base has none to read: then nothing is test data or generated. */
type MachineryPolicy = Pick<TicketPolicy, 'base' | 'project' | 'specPrefix'> & { readonly config: Config | null };

/** The ticket as its store has it at the base tip, so its own branch cannot change the answer; live when Git does not hold the store. */
function filedTicket(ws: Workspace, ticket: Ticket, { base, project, config }: MachineryPolicy): Ticket | null {
  const top = git(project, ['rev-parse', '--show-toplevel']).stdout.replace(/\n$/, '');
  if (ws.store.dirRel === null || top === '' || relativeInside(ws.ticketsDir, top) === null) return ticket;
  const at = (dir: string) => ticketAt(project, base, toPosix(relative(realPath(project), resolve(realPath(dir), `${ticket.id}.md`))));
  const filed = at(ws.ticketsDir);
  if (filed !== null || config === null) return filed;
  // A branch that moves the ticket folder in its config is still held to the file in the base's folder.
  return config.tickets.adapter === 'command' ? ticket : at(resolve(project, config.tickets.dir));
}

/** PIP-005/R10: the machinery a ticket names. */
export const namedMachinery = (ws: Workspace, ticket: Ticket, policy: MachineryPolicy): string[] =>
  (filedTicket(ws, ticket, policy)?.data.touches ?? []).filter((entry) => isMachinery(entry, policy.specPrefix));

const ROOT_CONFIG = /(?:^|\/)spec\/config\.json$/;
const PINNED_CLI = /(?:^|\/)\.spec\/bin(?:\/|$)/;

/**
 * PIP-071/R1: the entries the ticket names, then each path of `changed` that is machinery and that no entry covers. `changed` holds
 * the project-relative paths that differ in `tree`, deletions included, so with the files of `tree` it shows the spec roots of both sides.
 */
export function ticketMachinery(
  ws: Workspace, ticket: Ticket | undefined, policy: MachineryPolicy, changed: readonly string[], tree: string,
): string[] | { error: string } {
  const { project, specPrefix, config } = policy;
  const listed = git(project, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', tree]);
  if (listed.code !== 0) return { error: listed.stderr.trim().split('\n').at(-1) || `git exit ${listed.code}` };
  const configs = projectRelative(project, listed.stdout.split('\0').filter((path) => ROOT_CONFIG.test(path)))
    .concat(changed.filter((path) => ROOT_CONFIG.test(path)))
    .filter((path) => !matchesAny(path, config?.testGlobs ?? []));
  const others = configs.map((path) => posix.dirname(path)).filter((folder) => folder !== specPrefix);
  const roots = [{ folder: specPrefix, project: '.' }, ...others.map((folder) => ({ folder, project: posix.dirname(folder) }))];

  const named = ticket === undefined ? [] : namedMachinery(ws, ticket, policy);
  const generated = [...(config?.generated?.globs ?? []), ...(config?.generatedGlobs ?? [])];
  return [...named, ...changed.filter((path) => isRootMachinery(path, roots) && !coversPath(named, path)
    && !(PINNED_CLI.test(path) && matchesAny(path, generated)))];
}

import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { Ticket } from '../core/model';
import { parseTicket } from '../core/parse/tickets';
import { canClose, closedTicketText } from '../core/ticket-close';
import { BYPASS_LOG, stageBypassRecord } from '../io/bypass-log';
import { realPath, replaceFileSync, toPosix } from '../io/fs';
import { CLOSE_COMMAND, startLockPath, tryLock } from '../io/lock';
import { ticketAt, ticketBranch } from '../io/ticket-git';
import type { Workspace } from '../io/workspace';
import { activeLandingBypass } from './enforcement';
import { gitDetail, gitTip, inside, mergeGit, type Candidate } from './merge-candidate';
import { mergeLine } from './merge-progress';
import { addedPaths, dirtyMessage, pathsInCheckout } from './merge-publish';

type Approval = NonNullable<ReturnType<typeof activeLandingBypass>>;

interface LandingTip {
  id: string;
  branch: string;
  tip: string;
  fork: string;
  file: string;
  ticket: Ticket;
}

export function holdLandingTickets(root: string, ids: readonly string[], track: (release: () => void) => void): string | null {
  for (const id of ids) {
    const path = startLockPath(root, id);
    if (path === null) return `could not find the start lock for ${id}`;
    const lock = tryLock(path, { details: CLOSE_COMMAND });
    if (!lock.ok) return `${id} is already busy; run spec land again when its start lock is released`;
    track(lock.release);
  }
  return null;
}

function isAncestor(root: string, first: string, second: string): boolean {
  const query = mergeGit(root, ['merge-base', '--is-ancestor', first, second]);
  if (query.code === 0) return true;
  if (query.code === 1) return false;
  throw new Error(gitDetail(query));
}

export function landingPreflight(
  ws: Workspace, ids: readonly string[], base: string, before: string, approvalId?: string,
): { error: string } | { tickets: LandingTip[]; bypass: Approval; checkout: ReturnType<typeof pathsInCheckout> } {
  const root = ws.projectRoot;
  const noBypass = { error: 'bypass check failed: no active approval for this landing; open an approved bypass with spec bypass' };
  const previous = approvalId === undefined ? null : activeLandingBypass(root);
  if (approvalId !== undefined && previous?.id !== approvalId) return noBypass;
  const checkout = pathsInCheckout(root);
  if (!ws.ticketsInRepo || !inside(realPath(ws.ticketsDir), checkout.top)) {
    return { error: 'ticket validation failed: spec land needs tickets as files in this Git repository' };
  }
  const tickets: LandingTip[] = [];
  for (const id of ids) {
    const file = toPosix(join(ws.ticketsRel, `${id}.md`));
    const ticket = ticketAt(root, before, file);
    if (ticket?.id !== id) return { error: `ticket validation failed: unknown ticket ${id} on ${base}` };
    if (ticket.data.stage !== null) return { error: `ticket validation failed: ${id} has a live ${ticket.data.stage} stage on ${base}` };
    if (!canClose(ticket)) return { error: `ticket validation failed: ${id} is not closable on ${base} (${ticket.data.status})` };
    const branch = ticketBranch(id);
    const tip = gitTip(root, `refs/heads/${branch}`);
    if (tip === null) return { error: `branch validation failed: ${branch} does not exist` };
    if (isAncestor(root, tip, before)) return { error: `branch validation failed: ${branch} is already landed on ${base}` };
    const common = mergeGit(root, ['merge-base', '--all', before, tip]);
    const fork = common.stdout.trim().split('\n').find((sha) => sha && ticketAt(root, sha, file)?.id === id);
    if (common.code !== 0 || !fork) return { error: `branch validation failed: ${id} is absent from the common history of ${branch} and ${base}` };
    const stacked = tickets.find((other) => isAncestor(root, other.tip, tip) || isAncestor(root, tip, other.tip));
    if (stacked) return { error: `branch validation failed: ${stacked.id} and ${id} have stacked tips (one is an ancestor of the other)` };
    tickets.push({ id, branch, tip, fork, file, ticket });
  }

  const { tracked, untracked } = checkout.read();
  const added = tickets.flatMap(({ tip, fork }) => addedPaths(root, `${fork}..${tip}`));
  added.push(toPosix(join(relative(checkout.top, root), BYPASS_LOG)));
  const dirty = [...tracked, ...checkout.added(untracked, added), ...checkout.generated(ws, untracked)];
  if (dirty.length > 0) return { error: `checkout validation failed: ${dirtyMessage(base, dirty)}` };
  const bypass = previous ?? activeLandingBypass(root);
  if (!bypass) return noBypass;
  return { tickets, bypass, checkout };
}

export function stageLanding(candidate: Candidate, before: string, tickets: readonly LandingTip[], bypass: Approval): string | null {
  const { root } = candidate;
  for (const { id, file, tip } of tickets) {
    try {
      const path = join(root, file);
      const source = lstatSync(path, { throwIfNoEntry: false });
      if (!source?.isFile() || !inside(realPath(dirname(path)), realPath(root))) return `could not close ${id}: ${file} is not a regular ticket file in the candidate`;
      const ticket = parseTicket(file, readFileSync(path, 'utf8')).ticket;
      const text = ticket?.id === id ? closedTicketText(ticket, { key: 'resolved_by', value: tip }) : null;
      if (text === null || parseTicket(file, text).ticket === null) return `could not close ${id}: ${file} has no valid close transition`;
      replaceFileSync(path, text, source.mode & 0o777);
    } catch (error) {
      return `could not close ${id}: ${mergeLine(String(error))}`;
    }
  }
  const staged = mergeGit(root, ['--literal-pathspecs', 'add', '--', ...tickets.map(({ file }) => file)]);
  if (staged.code !== 0) return `could not stage ticket closures: ${gitDetail(staged)}`;
  const paths = mergeGit(root, ['diff', '--cached', '--relative', '--name-only', '--no-renames', '-z', before, '--']);
  if (paths.code !== 0) return `could not scope the bypass record: ${gitDetail(paths)}`;
  const issue = stageBypassRecord(root, {
    ...bypass, scope: { parent: before, paths: paths.stdout.split('\0').filter((file) => file && file !== BYPASS_LOG).sort() },
  });
  return issue === null ? null : `could not stage the bypass record: ${issue}`;
}


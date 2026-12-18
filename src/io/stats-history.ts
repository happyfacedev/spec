import { footerTicketId } from '../core/commit-trailers';
import { git, resolveBaseRef } from './git';

/** Completion merge committer times in milliseconds, keyed by ticket ID (PIP-020/R13). */
export function completionMergeTimes(root: string, base: string): ReadonlyMap<string, number> {
  const times = new Map<string, number>();
  const shallow = git(root, ['rev-parse', '--is-shallow-repository']);
  if (shallow.code !== 0 || shallow.stdout.trim() !== 'false') return times;
  const resolved = resolveBaseRef(root, base);
  if ('error' in resolved) return times;

  // Read raw messages so INS-022's footer parser sees malformed and duplicate trailer lines.
  const log = git(root, ['log', '--first-parent', '--merges', '--reverse', '--no-notes', '--no-show-signature',
    '-z', '--format=%P%x00%ct%x00%B', resolved.tip, '--']);
  if (log.code !== 0) return times;
  const fields = log.stdout.split('\0');
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const [parents = '', timestamp = '', message = ''] = fields.slice(i, i + 3);
    if (parents.split(' ').length !== 2) continue;
    const ticket = footerTicketId(message);
    if (ticket === undefined || times.has(ticket)) continue;
    const time = new Date(Number(timestamp) * 1000).getTime();
    if (timestamp !== '' && Number.isFinite(time)) times.set(ticket, time);
  }
  return times;
}

import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { PATTERNS } from '../core/ids';
import { replaceFileSync } from './fs';
import { git } from './git';

export const BYPASS_LOG = '.spec/bypasses.jsonl';
export const LOG_BYPASS_ID = /^BYPASS-[0-9a-f]{32}$/;

const RecordSchema = z.strictObject({
  id: z.string().regex(LOG_BYPASS_ID),
  // An agent opening also names the person's approval it consumed (INS-015/R2, INS-025/R2).
  who: z.strictObject({
    user: z.string().min(1), agent: z.string().min(1).nullable(), approvedByPerson: z.boolean(), approvalId: z.string().min(1).optional(),
  }),
  when: z.iso.datetime({ offset: true }),
  reason: z.string().trim().min(1),
  scope: z.strictObject({
    parent: z.string().regex(PATTERNS.objectId).nullable(),
    paths: z.array(z.string().min(1)).min(1),
  }),
});
export type BypassRecord = z.infer<typeof RecordSchema>;

function parseRecord(line: string): BypassRecord | null {
  try {
    const record = RecordSchema.safeParse(JSON.parse(line));
    return record.success ? record.data : null;
  } catch {
    return null;
  }
}

export function loggedBypass(text: string, id: string): boolean {
  return text.split('\n').some((line) => parseRecord(line)?.id === id);
}

const samePaths = (actual: readonly string[], expected: readonly string[]): boolean =>
  JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort());

/** One new line at the end of the first parent's log, bound to this commit's parent and changed paths. */
export function bypassRecordIssue(prior: string, next: string, id: string, parent: string | null, paths: readonly string[]): string | null {
  if (loggedBypass(prior, id)) return `Spec-Bypass ${id} was not added in this commit`;
  if (!next.startsWith(prior) || (prior !== '' && !prior.endsWith('\n'))) return `${BYPASS_LOG} must preserve its existing records`;
  const added = next.slice(prior.length);
  const line = /^([^\n]+)\n$/.exec(added)?.[1];
  const entry = line === undefined ? null : parseRecord(line);
  if (!entry || entry.id !== id) return `Spec-Bypass ${id} requires exactly one new record in ${BYPASS_LOG}`;
  if (entry.scope.parent !== parent || !samePaths(entry.scope.paths, paths.filter((path) => path !== BYPASS_LOG))) {
    return `Spec-Bypass ${id} does not match the commit's parent and paths`;
  }
  return null;
}

/** Stage the active bypass with the governed change. A retry of the same commit reuses the line. */
export function stageBypassRecord(root: string, record: BypassRecord): string | null {
  const prior = git(root, ['show', `HEAD:./${BYPASS_LOG}`]).stdout;
  const path = join(root, BYPASS_LOG);
  // An existing symlink is rejected even when Git has not yet staged it.
  for (const [file, type] of [[path, 'file'], [dirname(path), 'directory']] as const) {
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (info && !(type === 'file' ? info.isFile() : info.isDirectory())) return `${file} must be a regular ${type}`;
  }
  const current = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const line = JSON.stringify(record) + '\n';
  const next = prior + line;
  if (current !== prior && current !== next) return `${BYPASS_LOG} has changes from another commit attempt; cancel that bypass or restore the log first`;
  const invalid = bypassRecordIssue(prior, next, record.id, record.scope.parent, record.scope.paths);
  if (invalid !== null) return invalid;
  if (current === prior) {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, line, 'utf8');
  }
  const add = git(root, ['add', '--', BYPASS_LOG]);
  return add.code === 0 ? null : add.stderr.trim() || `could not stage ${BYPASS_LOG}`;
}

/** Clear only this bypass's last uncommitted record, leaving committed records untouched. */
export function clearPendingBypassRecord(root: string, id: string): boolean {
  const path = join(root, BYPASS_LOG);
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return true;
  const prior = git(root, ['show', `HEAD:./${BYPASS_LOG}`]);
  const current = readFileSync(path, 'utf8');
  if (!current.startsWith(prior.stdout)) return false;
  const extra = /^([^\n]+)\n$/.exec(current.slice(prior.stdout.length))?.[1];
  if (extra === undefined || parseRecord(extra)?.id !== id) return current === prior.stdout;
  const staged = git(root, ['show', `:./${BYPASS_LOG}`]).stdout;
  if (staged !== current && staged !== prior.stdout) return false;
  if (staged === current) {
    const unstage = git(root, prior.code === 0
      ? ['reset', '-q', 'HEAD', '--', BYPASS_LOG]
      : ['rm', '-q', '--cached', '--force', '--', BYPASS_LOG]);
    if (unstage.code !== 0) return false;
  }
  if (prior.code === 0) replaceFileSync(path, prior.stdout, lstatSync(path).mode & 0o777);
  else unlinkSync(path);
  return true;
}

// A person's one-use approval for an agent's bypass (INS-025), kept in the common Git directory.
// One pending approval per project: issuing replaces it, and an opening claims it by renaming it
// away, so two racing requests cannot both use it (INS-025/R2).
import { createHash, randomBytes } from 'node:crypto';
import { linkSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { replaceFileSync } from './fs';

export const APPROVAL_TTL_MS = 60 * 60 * 1000;
const APPROVAL_ID = /^APPROVAL-[0-9a-f]{32}$/;

interface Approval {
  readonly id: string;
  readonly repository: string;
  readonly project: string;
  readonly issuedAt: string;
}

/** The path's real spelling: symlinks resolved and, on a case-insensitive filesystem, its stored case. */
export function nativeRealPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

/** Identifies the project by its real project and spec roots and its repository (INS-025/R1). */
function scope(common: string, projectRoot: string, specRoot: string): { repository: string; project: string; file: string } {
  const repository = nativeRealPath(common);
  const project = `${nativeRealPath(projectRoot)}\n${nativeRealPath(specRoot)}`;
  const key = createHash('sha256').update(`${repository}\n${project}`).digest('hex').slice(0, 32);
  return { repository, project, file: join(repository, 'spec', 'bypass-approvals', `${key}.json`) };
}

/** Issues the project's single pending approval, replacing any earlier one, and returns its ID. */
export function issueApproval(common: string, projectRoot: string, specRoot: string, now: string): string {
  const { repository, project, file } = scope(common, projectRoot, specRoot);
  const approval: Approval = { id: `APPROVAL-${randomBytes(16).toString('hex')}`, repository, project, issuedAt: now };
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  const claimPrefix = `${basename(file)}.`;
  for (const name of readdirSync(dir)) {
    if (name.startsWith(claimPrefix) && name.endsWith('.claim')) rmSync(join(dir, name), { force: true });
  }
  replaceFileSync(file, `${JSON.stringify(approval, null, 2)}\n`);
  return approval.id;
}

function parseApproval(text: string): Approval | null {
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== 'object') return null;
    const approval = value as Partial<Approval>;
    return typeof approval.id === 'string' && APPROVAL_ID.test(approval.id) && typeof approval.repository === 'string'
      && typeof approval.project === 'string' && typeof approval.issuedAt === 'string' ? approval as Approval : null;
  } catch {
    return null;
  }
}

export interface ClaimedApproval {
  readonly id: string;
  /** The opening took effect: the approval is used up. */
  readonly consume: () => void;
  /** Restore the claim or defer to a valid pending approval. False means release failed. */
  readonly release: (now: string) => boolean;
}

/**
 * Takes the project's live approval for one opening, or returns null when there is none: missing,
 * malformed, issued for another project or repository, not yet valid, or at least one hour old.
 * Only one caller can hold it. A failure to release an unverifiable claim is reported separately.
 */
export function claimApproval(common: string, projectRoot: string, specRoot: string, now: string): ClaimedApproval | 'restore-failed' | null {
  const { repository, project, file } = scope(common, projectRoot, specRoot);
  if (readLiveApproval(file, repository, project, now) === null) return null;
  const claim = `${file}.${randomBytes(8).toString('hex')}.claim`;
  try {
    renameSync(file, claim);
  } catch {
    return null;
  }
  const discard = () => {
    try {
      rmSync(claim, { force: true });
      return true;
    } catch {
      return false;
    }
  };
  const release = (time: string) => {
    try {
      linkSync(claim, file);
    } catch {
      if (readLiveApproval(file, repository, project, time) === null) return false;
    }
    return discard();
  };
  // The pending path could have been replaced between the first read and the rename.
  const approval = readLiveApproval(claim, repository, project, now);
  if (approval === null) return release(now) ? null : 'restore-failed';
  // Once the bypass records this ID, a failed deletion leaves only an unusable claim.
  return { id: approval.id, consume: discard, release };
}

function readLiveApproval(file: string, repository: string, project: string, now: string): Approval | null {
  try {
    const approval = parseApproval(readFileSync(file, 'utf8'));
    if (approval === null || approval.repository !== repository || approval.project !== project) return null;
    const age = Date.parse(now) - Date.parse(approval.issuedAt);
    return age >= 0 && age < APPROVAL_TTL_MS ? approval : null;
  } catch {
    return null;
  }
}

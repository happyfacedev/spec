import { join } from 'node:path';
import type { HistoryEntry, Role } from '../../src/core/schemas';
import { saveStageStart } from '../../src/io/ticket-state';
import { tempDir } from '../helpers';
import type { Out } from './model-lists-helpers';
import {
  JSON_ARGS, PROP, SECOND, TASK, blocker, commit, config, entries, fixture, g, invoke, pinnedLayout, replace,
  ticketPath, tree, write,
} from './next-waits-fixture';

export const CONTRACT = 'providers.ProviderId';
export const PROVIDER_CONTRACTS = 'spec/modules/providers/contracts.md';
export const changeProviderId = (dir: string) => { replace(dir, PROVIDER_CONTRACTS, 'Names one fake provider.', 'Identifies one fake provider.'); };
export const DEP = 'TASK-103';
export const OLDER_SOURCE = 'src/older-overlap.ts';
export const YOUNGER_SOURCE = 'src/younger-overlap.ts';
export const YOUNGER_LINE = 'export const youngerOverlap = 1;';
export const OLDER_LINE = 'export const olderOverlap = 1;';
export const BOTH_SOURCE = 'src/overlap-conflict.ts';
const DURATION = { [PROP]: 10_800, [SECOND]: 60 };
export const REVIEW_ROLES = ['spec-review', 'reviewer'] as const;
export type ReviewRole = (typeof REVIEW_ROLES)[number];

type State = {
  status?: 'open' | 'done' | 'blocked' | 'in_progress';
  stage?: Role;
  history?: readonly HistoryEntry[];
  changed?: readonly string[];
  dependsOn?: readonly string[];
  blocked?: boolean;
  touches?: readonly string[];
  violates?: readonly string[];
};

export function history(id: string, ...roles: Role[]): HistoryEntry[] {
  return roles.map((role, i) => ({
    // The older writer finished after the younger one did; ordering must use start, not finish.
    at: `2026-10-28T${String((id === PROP ? 12 : 11) + i)}:00:00.000Z`,
    role, result: 'done', summary: 'Recorded stage',
    verdict: role === 'spec-review' || role === 'reviewer' ? 'approve' : null,
    assumed: [], duration_s: i > 0 ? 60 : (id === PROP ? DURATION[PROP] : DURATION[SECOND]),
  }));
}

export const toReview = (id: string, role: ReviewRole) => role === 'spec-review'
  ? history(id, 'spec-writer')
  : history(id, 'spec-writer', 'spec-review', 'tester', 'implementer');

export function overlapTicket(id: string, state: State = {}): string {
  const { status = 'open', stage = null, history: records = [], changed = [], dependsOn = [], blocked = false } = state;
  const type = id.startsWith('TASK-') ? 'task' : id.startsWith('BUG-') ? 'bug' : 'proposal';
  return [
    '---', 'id: ' + id, 'type: ' + type, 'title: Overlap fixture ' + id,
    'status: ' + status, 'stage: ' + (stage ?? 'null'),
    ...(type === 'proposal' ? ['lane: full'] : []),
    'touches: ' + JSON.stringify(state.touches ?? (id === DEP ? ['CNV-003'] : [CONTRACT])),
    'violates: ' + JSON.stringify(state.violates ?? []), 'changed: ' + JSON.stringify(changed), 'depends_on: ' + JSON.stringify(dependsOn),
    blocked ? blocker('Q1') : 'questions: []',
    'history: ' + JSON.stringify(records), '---', 'Ticket body.', '',
  ].join('\n');
}

export function setState(dir: string, id: string, state: State, ...files: string[]): string {
  write(dir, ticketPath(id), overlapTicket(id, state));
  return commit(dir, id + ': fixture state', ticketPath(id), ...files);
}

type RepoOptions = { first?: State; second?: State; dependency?: boolean; conflict?: boolean; secondEdits?: boolean };

/** `secondEdits`: PROP-202's branch edits the provider ID too, so both recorded diffs hold it. */
export function overlapRepo(prefix: string, options: RepoOptions = {}) {
  const { first = { status: 'in_progress', stage: 'spec-writer', changed: [CONTRACT], history: history(PROP, 'spec-writer') }, second = {}, dependency = false, conflict = false, secondEdits = false } = options;
  const fx = fixture(prefix, dependency ? [PROP, SECOND, DEP] : [PROP, SECOND], (dir) => {
    pinnedLayout(dir);
    config(dir, {
      testCommand: `printf '%s' '{"testResults":[{"assertionResults":[{"title":"fixture check","status":"passed"}]}]}' > "{report}"`,
    });
    write(dir, ticketPath(PROP), overlapTicket(PROP));
    write(dir, ticketPath(SECOND), overlapTicket(SECOND));
    if (dependency) write(dir, ticketPath(DEP), overlapTicket(DEP));
    if (conflict) write(dir, BOTH_SOURCE, 'original\n');
  });
  const dir = tempDir(prefix + '-trees-');
  const older = tree(fx, PROP, join(dir, PROP));
  const younger = tree(fx, SECOND, join(dir, SECOND));
  write(older, OLDER_SOURCE, OLDER_LINE + '\n');
  write(younger, YOUNGER_SOURCE, YOUNGER_LINE + '\n');
  const olderFiles = [OLDER_SOURCE];
  if (first.changed?.includes(CONTRACT) && first.history?.some((h) => h.role === 'spec-writer' && h.result === 'done')) {
    changeProviderId(older);
    olderFiles.push(PROVIDER_CONTRACTS);
  }
  setState(older, PROP, first, ...olderFiles);
  if (secondEdits) changeProviderId(younger);
  setState(younger, SECOND, second, YOUNGER_SOURCE, ...(secondEdits ? [PROVIDER_CONTRACTS] : []));
  if (first.status === 'in_progress' && first.stage && first.history?.length === 0) {
    saveStageStart(older, PROP, first.stage, '2026-10-28T09:00:00.000Z');
  }
  return { fx, older, younger, dir };
}

export function reviewRepo(prefix: string, role: ReviewRole, options: { conflict?: boolean; dependency?: boolean; first?: State } = {}) {
  const r = overlapRepo(prefix, { ...options, secondEdits: true, second: {
    history: toReview(SECOND, role),
    ...(options.dependency ? { dependsOn: [DEP] } : {}),
  } });
  if (options.conflict) {
    write(r.younger, BOTH_SOURCE, 'younger\n');
    commit(r.younger, 'Ticket edits the common source', BOTH_SOURCE);
  }
  const baseFile = options.conflict ? BOTH_SOURCE : 'src/overlap-base.ts';
  write(r.fx.repo, baseFile, 'base\n');
  const baseTip = commit(r.fx.repo, 'Main advances', baseFile);
  return { ...r, baseTip };
}

type OverlapRepo = ReturnType<typeof overlapRepo>;
export function finishedHistory(id: string): HistoryEntry[] {
  return history(id, 'spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer');
}

export function finishedRepo(prefix: string, firstStatus: 'in_progress' | 'done' | 'open' | 'blocked' = 'in_progress') {
  const result = overlapRepo(prefix, {
    first: {
      status: firstStatus, ...(firstStatus === 'in_progress' ? { stage: 'spec-writer' } : {}),
      history: firstStatus === 'done' ? finishedHistory(PROP) : history(PROP, 'spec-writer'),
      changed: [CONTRACT], blocked: firstStatus === 'blocked',
    },
    second: { status: 'done', changed: [CONTRACT], history: finishedHistory(SECOND) },
  });
  changeProviderId(result.younger);
  commit(result.younger, SECOND + ': edit the provider ID', PROVIDER_CONTRACTS);
  return result;
}

export const head = (dir: string) => g(dir, 'rev-parse', 'HEAD');
export const start = (dir: string, id: string, role: Role, ...args: string[]) => invoke(dir, ['ticket', 'start', id, role, ...args]);
export const directReview = (dir: string, role: ReviewRole) => start(dir, SECOND, role, ...JSON_ARGS);
export const stateOf = ({ fx, older, younger }: OverlapRepo) => ({
  base: head(fx.repo),
  older: { tip: head(older), ticket: g(older, 'hash-object', ticketPath(PROP)) },
  younger: { tip: head(younger), ticket: g(younger, 'hash-object', ticketPath(SECOND)) },
});
export const mergeEntries = (out: Out) => JSON.parse(out.stdout) as { ticket: string; ok: boolean; error?: string }[];

type PlanEntry = { id: string; stage: string | null; wave: number | null; after: { id: string; reason: string }[] };
type PlanReason = { id: string; reason: string };
type Plan = { running: PlanEntry[]; now: PlanEntry[]; later: PlanEntry[]; blocked: PlanReason[]; mergeNotes?: PlanReason[] };
export const plan = async (dir: string, ...ids: string[]) => {
  const out = await invoke(dir, ['plan', ...ids, ...JSON_ARGS]);
  return { out, result: JSON.parse(out.stdout) as Plan };
};
export const wave = async (dir: string, ...flags: string[]) => {
  const out = await invoke(dir, ['next', ...flags, ...JSON_ARGS]);
  return { out, result: entries(out) };
};

export { PROP, SECOND, TASK };

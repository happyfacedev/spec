// Replay of historical spec-writer stages: the spec as the stage left it, the spec it was compared with, the ticket
// and the report's checklist, all read from Git. The rounds analysis (models/ROUNDS.md) uses it to measure a
// writer-side check against what the spec review then decided. Nothing here writes to the repository.
import { spawnSync } from 'node:child_process';
import { type SpecDelta, specDelta } from '../../src/core/delta';
import { parseSpec } from '../../src/core/parse/spec';
import { parseTicket } from '../../src/core/parse/tickets';
import type { ChecklistItem } from '../../src/core/schemas';
import { type Spec, type Ticket } from '../../src/core/model';
import { type UnitIndex, buildIndex } from '../../src/core/units';
import { filesAt } from '../../src/io/git';

export interface HistoricFinding {
  readonly cites: readonly string[];
  readonly text: string;
  readonly class?: string;
}

export interface WriterStage {
  readonly ticketId: string;
  /** 1-based, among the ticket's done spec-writer stages. */
  readonly round: number;
  readonly commit: string;
  readonly base: string;
  /** What the spec review that followed this stage decided, and its findings. */
  readonly verdict: 'approve' | 'changes' | null;
  readonly findings: readonly HistoricFinding[];
  readonly checklist: readonly ChecklistItem[];
  readonly ticket: Ticket;
  readonly spec: Spec;
  readonly index: UnitIndex;
  readonly before: UnitIndex;
  readonly delta: SpecDelta;
}

const git = (cwd: string, args: readonly string[]): string => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
  return r.status === 0 ? r.stdout : '';
};

const parsed = new Map<string, { spec: Spec; index: UnitIndex } | null>();

/** The spec at a commit, parsed once. */
export function specAt(repo: string, commit: string): { spec: Spec; index: UnitIndex } | null {
  const key = `${repo}\0${commit}`;
  const hit = parsed.get(key);
  if (hit !== undefined) return hit;
  const files = filesAt(repo, commit, 'spec');
  const value = files === null ? null : (() => { const spec = parseSpec(files); return { spec, index: buildIndex(spec) }; })();
  parsed.set(key, value);
  return value;
}

/** The ticket file at a commit. */
export function ticketAt(repo: string, commit: string, id: string): Ticket | null {
  const text = git(repo, ['show', `${commit}:tickets/${id}.md`]);
  return text === '' ? null : parseTicket(`tickets/${id}.md`, text).ticket;
}

/** The commits of one ticket's stage of a role, oldest first. */
export function stageCommits(repo: string, ticketId: string, role: string): string[] {
  const out = git(repo, ['log', '--all', '--reverse', '--format=%H%x09%s', `--grep=^${ticketId} ${role}:`, '-E']);
  return out.split('\n').filter((l) => l.includes('\t')).map((l) => l.split('\t')).filter(([, s]) => s?.startsWith(`${ticketId} ${role}:`)).map(([h]) => h ?? '');
}

/** The tip of the base branch the ticket was merged into (the first parent of its merge), if it merged. */
function mergedInto(repo: string, ticketId: string): string | null {
  const out = git(repo, ['log', '--all', '--merges', '--format=%P', `--grep=^Merge ticket/${ticketId}:`, '-1']);
  const first = out.trim().split(' ')[0];
  return first ? first : null;
}

/** The merge base the stage was compared with: the last base tip the branch had synced when the stage ran. */
export function baseOf(repo: string, ticketId: string, commit: string): string {
  const tip = mergedInto(repo, ticketId) ?? 'main';
  return git(repo, ['merge-base', tip, commit]).trim() || commit;
}

export function writerStages(repo: string, ticketId: string, history: ReadonlyArray<{ role: string; result: string; verdict: string | null; findings?: readonly HistoricFinding[] }>): WriterStage[] {
  const commits = stageCommits(repo, ticketId, 'spec-writer');
  const done = history.map((h, i) => ({ h, i })).filter(({ h }) => h.role === 'spec-writer' && h.result === 'done');
  const stages: WriterStage[] = [];
  commits.forEach((commit, k) => {
    const at = done[k];
    if (!at) return;
    const review = history.slice(at.i + 1).find((h) => h.role === 'spec-review' || h.role === 'spec-writer');
    const next = review?.role === 'spec-review' ? review : undefined;
    const base = baseOf(repo, ticketId, commit);
    const after = specAt(repo, commit);
    const before = specAt(repo, base);
    const ticket = ticketAt(repo, commit, ticketId);
    const entry = history[at.i] as { checklist?: ChecklistItem[] } | undefined;
    if (!after || !before || !ticket) return;
    stages.push({
      ticketId, round: k + 1, commit, base,
      verdict: next?.verdict === 'approve' || next?.verdict === 'changes' ? next.verdict : null,
      findings: next?.findings ?? [],
      checklist: entry?.checklist ?? [],
      ticket, spec: after.spec, index: after.index, before: before.index,
      delta: specDelta('base', before.index, after.index),
    });
  });
  return stages;
}

/** The units the stage's report listed as changed, as far as Git shows them: what the ticket gained at this stage's commit, apart from what the CLI derives from the spec edits. */
export function reportChangedOf(repo: string, stage: WriterStage): string[] {
  const parent = git(repo, ['rev-parse', `${stage.commit}^`]).trim();
  const before = new Set(parent ? ticketAt(repo, parent, stage.ticketId)?.data.changed ?? [] : []);
  const edited = new Set([...stage.delta.added, ...stage.delta.changed, ...stage.delta.reworded, ...stage.delta.removed]);
  return stage.ticket.data.changed.filter((id) => !before.has(id) && !edited.has(id));
}

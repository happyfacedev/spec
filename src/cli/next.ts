// `spec next`: start a stage for the main session and prepare a task its harness can delegate.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { deltaScenarios } from '../core/delta';
import { mergeHoldText, type TicketReason } from '../core/merge-order';
import { isBuildStage, nextStage, pipelineOf } from '../core/pipeline';
import { inFlight, noteText } from '../core/plan';
import { SPEC_FINDING_FOLLOW_UP, requiredMutations } from '../core/report';
import { allMarkedUnavailable, missingDelegationModels, selectModel, type ModelSelection, type SkippedModel } from '../core/delegation';
import { CASE_ITEMS, FINDING_CLASS_LABELS, STAGE_ROLES, type BriefMeasure, type Effort, type Role, type StageRole } from '../core/schemas';
import { ASSETS } from '../generated/assets';
import { expandRole, parseRoleFile, projectCliPath } from '../core/roles';
import { type EffortGate, effortGate } from '../io/claude-version';
import type { GateBlocker } from '../core/gate';
import type { Ticket } from '../core/model';
import type { ShownNext } from '../core/show';
import { realPath, replaceFileSync } from '../io/fs';
import { currentBranch, git } from '../io/git';
import { rebasingWorktree, ticketBranch, worktreeBranches } from '../io/ticket-git';
import { loadStageStartRecord, rememberedModel, rememberStageWait, setupUnfinished } from '../io/ticket-state';
import { busyCommand, lockOwner, startLockPath } from '../io/lock';
import { loadWorkspace, projectUsesLegacyCli, type Workspace } from '../io/workspace';
import { type Args, USAGE } from './args';
import { briefFor, briefTicketPolicy } from './brief';
import { ticketSpecEdits } from './spec-delta';
import { resolveTicketPolicy, type TicketPolicy, type TicketPolicyFailure } from './ticket-comparison';
import { type Out, json, ok, usageError } from './output';
import { clashesWithBase, mergeGitState, mergeOrderFor } from './overlap';
import { busyTicketStart, committedGateSpec, depsOf, gateFor, manualSync, planFor, restartTicketStage, saveFinished, stageOverlap, stagePreflight, startLockTimeout, startTicket } from './tickets';
import { describeWait, gateReason, syncReason, type NextReason, type SyncConflict } from './next-reason';
import { addWorktree, repoOf, worktreeProjectPath } from './worktree';

export type NextAction = 'delegate' | 'merge' | 'waiting' | 'done' | 'error';
export interface DelegateEntry {
  readonly role: StageRole;
  readonly worktree: string;
  readonly branch: string;
  readonly model: string | null;
  readonly effort: Effort | null;
  readonly skipped: readonly SkippedModel[];
  readonly missingModels: readonly StageRole[];
  readonly advance: string;
  readonly task: string;
}

export interface NextEntry extends Partial<DelegateEntry> {
  readonly ticket: string;
  readonly action: NextAction;
  readonly reason?: NextReason;
  readonly questions?: readonly { id: string; text: string }[];
  readonly blockers?: readonly { kind?: string; id?: string; text: string }[];
  /** The conflicting tickets in flight that a "delegate" entry does not wait for (PIP-002/R9). */
  readonly notes?: readonly TicketReason[];
}
interface NextSummary {
  readonly ticket: string;
  readonly action: NextAction;
  readonly role?: StageRole;
  readonly worktree?: string;
  readonly model: string | null;
  readonly reason?: NextReason;
  readonly notes?: readonly TicketReason[];
}

const fail = (message: string): Out => ({ stdout: '', stderr: `${message}\n`, code: 1 });
export const projectCli = (ws: Workspace): string => projectCliPath(ws.spec.skillName, projectUsesLegacyCli(ws));

export function nextFailure(args: Args, message: string, ticket = args.positionals[0] ?? '', code = 2): Out {
  if (args.format === 'json') return json({ ticket, action: 'error', blockers: [{ text: message }] }, code);
  return code === 2 ? usageError(message, USAGE, code) : fail(message);
}

export function detectHarness(explicit: string | null, env: Readonly<Record<string, string | undefined>>): string | null {
  if (explicit) return explicit;
  if (env.SPEC_HARNESS) return env.SPEC_HARNESS;
  if (env.CLAUDE_CODE_ENTRYPOINT === 'astro' || Boolean(env.ASTRO_RUN_ID) || env.ASTRO_HOOK === '1') return 'astro';
  if (env.CLAUDECODE === '1') return 'claude-code';
  return null;
}

const selectionFor = (models: Workspace, harness: string | null, role: StageRole): ModelSelection => selectModel(models.delegation, models.unavailableModels, harness, role);

/** Only the supported model names marked unavailable are included in the typed reason. */
function markedWait(ticket: string, models: Workspace, role: StageRole, selection: ModelSelection): NextEntry | null {
  if (!allMarkedUnavailable(selection)) return null;
  const blockers = selection.skipped.map(({ model, reason }) => ({
    text: reason === 'marked unavailable'
      ? `${role} model ${model} is marked unavailable on this machine; unmark it with \`${projectCli(models)} config set unavailableModels.${model} false --local\``
      : `${role} model ${model} is ${reason}`,
  }));
  return waitEntry(ticket, { kind: 'models-unavailable', models: selection.skipped.filter((s) => s.reason === 'marked unavailable').map((s) => s.model) }, blockers);
}

/** The one sentence the review prompts ask for a class with (PIP-017/S13). */
const CLASS_SENTENCE = `Give each finding a class, as class: <class>: ${Object.entries(FINDING_CLASS_LABELS).map(([id, label]) => `${id} ${label}`).join(', ')}, or other.`;

function rolePrompt(ws: Workspace, role: StageRole, policy: TicketPolicy | null): string | null {
  const path = join(ws.specRoot, 'roles', `${role}.md`);
  // A project installed before the spec review has no prompt for it: this version's own is used, and not written (PIP-017/R8).
  const bundled = !existsSync(path) && role === 'spec-review';
  if (!existsSync(path) && !bundled) return null;
  const source = bundled ? (ASSETS['roles/spec-review.md'] ?? '') : readFileSync(path, 'utf8');
  const sharedPath = join(ws.specRoot, 'roles', '_shared.md');
  const shared = bundled ? (ASSETS['roles/_shared.md'] ?? '') : existsSync(sharedPath) ? readFileSync(sharedPath, 'utf8') : '';
  const expanded = expandRole(source, shared) ?? source;
  const parsed = parseRoleFile(`roles/${role}.md`, expanded).role;
  if (!parsed) return null;
  let body = parsed.body;
  if ((role === 'tester' || role === 'implementer') && body.includes('<!-- scenario-test-command')) {
    const scoped = policy?.config.scenarioTestCommand !== undefined;
    body = body.replace(/^(- [^\r\n]+)\r?\n<!-- scenario-test-command\r?\n(- [^\r\n]+)\r?\n-->/gm,
      (_block, legacy: string, selected: string) => scoped ? selected : legacy);
  }
  body = body.replace(/`spec (?=[a-z<])/g, `\`${projectCli(ws)} `);
  const promptWithoutReport = body.replace(/```report\r?\n[\s\S]*?\r?\n```/g, '');
  if (role === 'spec-writer' && !/(?:`checklist:`|checklist:)/.test(promptWithoutReport)) {
    body += "\n\nWork through every item of the brief's case checklist before finishing, and report each under checklist:. If you could not verify an external fact, end blocked with a blocker marked external: true.";
  }
  // PIP-017/R10: a review prompt an earlier version installed says nothing of classes; the project's role file stays as it is.
  if ((role === 'reviewer' || role === 'spec-review') && !/class:/.test(promptWithoutReport)) body += `\n\n${CLASS_SENTENCE}`;
  return body;
}

function reportForm(prompt: string, role: StageRole, ticket: string, current: Ticket | undefined, newScenarios: readonly string[]): string {
  const form = /\x60\x60\x60report\r?\n[\s\S]*?\r?\n\x60\x60\x60/.exec(prompt)?.[0];
  let result = form
    ? form.replace(/^role:.*$/m, `role: ${role}`).replace(/^ticket:.*$/m, `ticket: ${ticket}`)
    : ['```report', `role: ${role}`, `ticket: ${ticket}`, 'result: done', 'summary: "<one line, at most 120 characters>"', 'changed: []', 'assumed: []', 'blockers: []', 'verdict: null', 'findings: []', '```'].join('\n');
  if (role === 'spec-writer' || role === 'tester') {
    if (!/^documents:/m.test(result)) result = result.replace(/^(changed:.*)$/m, '$1\ndocuments: []');
  }
  if (role === 'spec-writer') {
    if (!/^checklist:/m.test(result)) result = result.replace(/^(documents:.*)$/m, '$1\nchecklist: []');
    const checklist = ['checklist:            # Replace every example outcome and reason with your assessment.',
      ...CASE_ITEMS.map((item) => `  - { item: ${item}, outcome: na, ids: [], reason: "<why this case does not apply>" }`)].join('\n');
    result = result.replace(/^checklist:[ \t]*\[\].*$/m, checklist);
  }
  if (role === 'tester' || (current !== undefined && isBuildStage(current.data, role))) {
    if (!/^mutations:/m.test(result)) result = result.replace(/^(changed:.*)$/m, '$1\nmutations: []');
    if (current !== undefined) {
      const ids = requiredMutations(current, newScenarios);
      if (ids.length > 0) {
        const mutations = ['mutations:            # Replace each example with a wrong implementation its test catches.',
          ...ids.map((id) => `  - { scenario: ${id}, wrong: "<a plausible wrong implementation>" }`)].join('\n');
        result = result.replace(/^mutations:[ \t]*\[\].*$/m, mutations);
      }
    }
  }
  if (role === 'reviewer' || role === 'spec-review') {
    const verdict = 'verdict: approve      # approve | changes';
    const marks = role === 'reviewer' ? ', tests: true and/or spec: true where eligible' : '';
    const findings = `findings: []          # { cites: [<IDs>], text: "<finding>", class: C1 } (C1–C9 or other${marks})`;
    if (!/^verdict:/m.test(result)) result = result.replace(/\n```$/, '\n' + verdict + '\n```');
    else result = result.replace(/^verdict:[ \t]*(?:null)?[ \t]*(?:#.*)?$/m, verdict);
    if (!/^findings:/m.test(result)) result = result.replace(/\n```$/, '\n' + findings + '\n```');
    else result = result.replace(/^findings:[ \t]*\[\].*$/m, findings);
  }
  return result;
}

/**
 * The project's own additions to a role prompt, spec/roles/<role>.local.md, trimmed, with its `spec` commands
 * given the CLI path (PIP-017/R11). Null when there is none or it holds only blank lines; an error naming
 * the file when it exists and cannot be read.
 */
function localRoleText(ws: Workspace, role: StageRole): string | null | { error: string } {
  const path = join(ws.specRoot, 'roles', `${role}.local.md`);
  if (!existsSync(path)) return null;
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return { error: `cannot read spec/roles/${role}.local.md` };
  }
  const trimmed = text.trim();
  return trimmed === '' ? null : trimmed.replace(/`spec (?=[a-z<])/g, `\`${projectCli(ws)} `);
}

/** A path as one shell word: plain paths as they are, any other single-quoted (PIP-017/R15). */
const shellQuote = (text: string): string => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`);

/** The absolute spec root inside the ticket's worktree, which the task's CLI takes as `--root` (PIP-017/R2). */
const worktreeSpecRoot = (ws: Workspace, worktree: string): string => resolve(worktree, relative(ws.projectRoot, ws.specRoot));

/** The checkout is as many levels above the worktree project as the project is below the repo root. */
function worktreeCheckout(ws: Workspace, worktree: string): string {
  const prefix = ws.ticketGit.repoTop === null ? git(ws.projectRoot, ['rev-parse', '--show-prefix']).stdout.slice(0, -1) : ws.ticketGit.prefix;
  const depth = prefix.split('/').filter((part) => part !== '').length;
  let top = resolve(worktree);
  for (let level = 0; level < depth; level++) top = dirname(top);
  return top;
}

/** Both handoff files live beside the checkout, not inside it (PIP-017/R1, R4). */
export const taskFilePath = (checkout: string, ticket: string, role: StageRole): string =>
  join(dirname(checkout), `${ticket}-${role}-task.md`);
const reportFilePath = (ws: Workspace, worktree: string, ticket: string, role: StageRole): string =>
  join(dirname(worktreeCheckout(ws, worktree)), `${ticket}-${role}-report.md`);

function taskFor(ws: Workspace, role: StageRole, ticket: string, worktree: string, local: string | null, planned: boolean, taskFile: string | null, pinned?: TicketPolicy | TicketPolicyFailure | null): { task: string; brief: BriefMeasure | undefined } | null {
  const current = ws.tickets.tickets.find((t) => t.id === ticket);
  const resolved = pinned !== undefined ? pinned : current === undefined ? null : briefTicketPolicy(ws, current);
  const policy = resolved && 'config' in resolved ? resolved : null;
  const prompt = rolePrompt(ws, role, policy);
  if (prompt === null) return null;
  const data = current?.data;
  const edits = policy && data?.type === 'proposal' && (role === 'tester' || isBuildStage(data, role))
    ? ticketSpecEdits({ ...ws, projectRoot: policy.project }, policy.base) : undefined;
  let report = reportForm(prompt, role, ticket, current, edits ? deltaScenarios(edits.delta) : []);
  let roleText = prompt
    .replace(/\x60\x60\x60report\r?\n[\s\S]*?\r?\n\x60\x60\x60/, '')
    .replace(/^- If your first message has no brief, .+$/gm, '- Your brief is below; do not run brief again.')
    .replace(/`[^`]*ticket advance[^`]*`/g, 'the stage-advance command')
    .replace(/(check-report \S+ )<ticket ID>/g, `$1${ticket}`)
    .replace('End your final message with exactly one report block, in this form:', 'End your final message with exactly one report block, as shown under Report block below.');
  if (role === 'implementer' && data !== undefined && !pipelineOf(data.type, data.lane, data.history).includes('tester')) {
    roleText = roleText.replace(/^- When your code is done and the remaining fixes belong to the tester[^\r\n]*(?:\r?\n[ \t]+[^\r\n]+)*\r?\n?/m, '');
    report = report.replace(/^blockers:[^\r\n]*/m, (line) => line
      .replace(/,[ \t]*tests:[ \t]*true(?=[ \t]*\})/, '')
      .replace(/[ \t]+#[ \t]*tests:[ \t]*true\b.*$/, ''));
  }
  if (role === 'reviewer' && data !== undefined && data.type !== 'proposal') {
    // Remove the built-in proposal directions from the installed prompt before adding the bug/task rule.
    roleText = roleText
      .replace(' Observable behaviour the diff adds that no scenario or rule states (a new lock, message, exit code, file or option) is a finding marked `spec: true`, even when the behaviour is right: the spec must say it before it merges.', '')
      .replace('; a `spec: true` finding in the same review wins.', '.');
    roleText += `\n\nDo not set \`spec: true\` on a bug or task: ${SPEC_FINDING_FOLLOW_UP}.`;
  } else if (role === 'reviewer') {
    roleText = roleText.replace('is a finding marked `spec: true`, even when', 'is a finding marked `spec: true` with verdict `changes`, even when');
  }
  // PIP-007/S29: only a prompt that still speaks of the re-verify ring without the C1 exception needs the sentence (as PIP-017/R6 adds only what a prompt lacks).
  if (role === 'spec-writer' && data?.type === 'proposal' && /re-verify/i.test(roleText) && !roleText.includes('Follow C1 in the brief for flagged re-verify scenarios')) {
    // PIP-007/S29: before the PIP-017/R6 checklist paragraph, which must stay the prompt's last paragraph (PIP-017/S8).
    const reverify = "Follow the brief's C1 re-verify instructions if the installed role prompt forbids any change to a flagged scenario.";
    const checklist = "Work through every item of the brief's case checklist before finishing, and report each under checklist:. If you could not verify an external fact, end blocked with a blocker marked external: true.";
    const trimmed = roleText.trimEnd();
    roleText = trimmed.endsWith(`\n\n${checklist}`)
      ? `${trimmed.slice(0, -checklist.length)}${reverify}\n\n${checklist}`
      : `${trimmed}\n\n${reverify}`;
  }
  const cli = projectCli(ws);
  const rooted = `${cli} --root ${shellQuote(worktreeSpecRoot(ws, worktree))}`;
  const brief = briefFor(ws, role, ticket, null, '', {
    edits, policy: resolved, hasWorktree: !planned || realPath(worktree) === realPath(ws.projectRoot),
  });
  const task = [
    local === null ? roleText : `${roleText.trimEnd()}\n\n${local}`,
    [
      '## Working folder',
      `- Absolute worktree: ${worktree}`,
      ...(planned ? [`- This worktree is planned; \`${cli} next --start\` creates it before delegation.`] : []),
      ...(taskFile === null ? [] : [`- Task file: \`${taskFile}\``]),
      '- Work only inside it, and give your file tools absolute paths there.',
      `- Report file: ${reportFilePath(ws, worktree, ticket, role)} is the one file outside the worktree you may write: save your final report there. Saving it does not record the stage. When the Claude Code stage hooks drive the stage, they record from the handback or final message; otherwise the main session relays the final message.`,
      '- Each shell command starts in the project root and a cd does not carry over to the next one, so never run cd, alone or joined to another command.',
      `- CLI: ${rooted} (it is relative to the project root and acts on the worktree; give every \`${cli}\` command in this task that \`--root\` option, so \`${cli} test\` means \`${rooted} test\`.`,
      `- Run the tests only through the CLI's \`test\` (\`${rooted} test\`), which runs the project's test command in the worktree. Never commit: recording the stage commits it.`,
      `- Look at the worktree's git state only as \`git -C ${shellQuote(worktree)} status\`, \`git -C ${shellQuote(worktree)} diff\` or \`git -C ${shellQuote(worktree)} log\`.`,
      '- Give any other project command the worktree through its own directory option or path argument, written after the command words its allow rule names, so that a rule such as `Bash(dart format *)` still matches the whole command.',
    ].join('\n'),
    `## Brief\n${brief.text}`,
    `## Report block\n${report}`,
  ].join('\n\n');
  return { task, brief: brief.measure };
}

function delegateTask(ws: Workspace, ticket: string, role: StageRole, worktree: string, planned = false, taskFile: string | null = null, policy?: TicketPolicy | TicketPolicyFailure | null) {
  const local = localRoleText(ws, role);
  if (local !== null && typeof local === 'object') return fail(local.error);
  return taskFor(ws, role, ticket, worktree, local, planned, taskFile, policy) ?? fail(`no valid spec/roles/${role}.md prompt`);
}

/** `gate` is null for a summary, which shows no effort, so `claude` is not run for it (CLI-007/R19). */
function delegateEntry(ws: Workspace, ticket: string, role: StageRole, worktree: string, harness: string | null, models: Workspace, gate: EffortGate | null, planned = false, policy?: TicketPolicy): { entry: DelegateEntry; brief: BriefMeasure | undefined } | Out {
  const taskFile = !planned && harness === 'claude-code' ? taskFilePath(worktreeCheckout(ws, worktree), ticket, role) : null;
  const prepared = delegateTask(ws, ticket, role, worktree, planned, taskFile, policy);
  if ('code' in prepared) return prepared;
  const { task, brief } = prepared;
  if (taskFile !== null) {
    try {
      replaceFileSync(taskFile, task, 0o600);
    } catch (error) {
      return fail(`cannot save delegated task at ${taskFile}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const selection = selectionFor(models, harness, role);
  return {
    entry: {
      role,
      worktree,
      branch: ticketBranch(ticket),
      model: selection.model,
      effort: gate?.send(selection.effort) ?? null,
      skipped: selection.skipped,
      missingModels: missingDelegationModels(models.delegation, harness),
      advance: advanceCommandFor(ws, ticket, role, worktree),
      task,
    },
    brief,
  };
}

async function workspaceAt(ws: Workspace, project: string): Promise<Workspace> {
  if (realPath(project) === realPath(ws.projectRoot)) return ws;
  const spec = resolve(project, relative(ws.projectRoot, ws.specRoot));
  return loadWorkspace(spec, null, project);
}

async function primaryWorkspace(ws: Workspace): Promise<Workspace> {
  let primaryTop = ws.ticketGit.primaryWorktree;
  let prefix = ws.ticketGit.prefix;
  if (primaryTop === null) {
    const listed = git(ws.projectRoot, ['worktree', 'list', '--porcelain', '-z']);
    if (listed.code !== 0) return ws;
    primaryTop = listed.stdout.split('\0').find((line) => line.startsWith('worktree '))?.slice('worktree '.length) ?? null;
    if (primaryTop === null) return ws;
    prefix = git(ws.projectRoot, ['rev-parse', '--show-prefix']).stdout.slice(0, -1);
  }
  const project = resolve(primaryTop, prefix);
  if (realPath(project) === realPath(ws.projectRoot)) return ws;
  const spec = resolve(project, relative(ws.projectRoot, ws.specRoot));
  return existsSync(spec) ? loadWorkspace(spec, null, project) : ws;
}

/** Locate the checkout a stage would use, without creating it. */
function stageCheckout(ws: Workspace, ticket: string): { project: string | null } | { error: string } {
  if (ws.ticketGit.current === ticket) return { project: ws.projectRoot };
  const repo = repoOf(ws);
  if (!repo) return { error: `${realPath(ws.projectRoot)} is not a git repository` };
  const existing = ws.ticketGit.worktrees.get(ticket) ?? rebasingWorktree(ws.projectRoot, ticketBranch(ticket));
  return { project: existing === undefined ? null : join(existing, repo.prefix) };
}

function syncWait(target: Workspace, models: Workspace, ticket: string, sync: SyncConflict, text: string, restart: boolean): NextEntry {
  const reason = syncReason(sync, ticket, projectCli(models), realPath(target.specRoot), realPath(target.projectRoot), restart);
  return waitEntry(ticket, reason, [{ text }]);
}

async function startEntry(ws: Workspace, ticket: string, role: StageRole, harness: string | null, models: Workspace, now: () => string, gate: EffortGate, warnings: string[], mode: 'named' | 'wave' | 'restart' | 'hook', timeout: number, deferScope = false, finished = false): Promise<NextEntry | Out> {
  try {
    const checkout = stageCheckout(ws, ticket);
    if ('error' in checkout) return fail(checkout.error);
    let { project } = checkout;
    if (project === null) {
      // Creating the branch would change the committed path evidence used for admission.
      const live = ws.tickets.tickets.find(({ id }) => id === ticket);
      if (live !== undefined) {
        const overlap = stageOverlap(ws, live, role);
        if (!overlap.ok) {
          return overlap.reason === undefined ? fail(overlap.error) : waitEntry(ticket, overlap.reason, [{ text: overlap.error }]);
        }
      }
    }
    // A checkout whose setup failed or never finished (a kill during the add) is set up again before a stage starts in it (WSP-001/R7).
    const tree = ws.ticketGit.current === ticket ? undefined : ws.ticketGit.worktrees.get(ticket);
    if (project === null || (tree !== undefined && setupUnfinished(ws.projectRoot, ticket, tree))) {
      const added = addWorktree(ws, ticket);
      if (!added.ok) return fail(added.error);
      project = added.project;
    }
    project = realPath(project);
    const target = await workspaceAt(ws, project);
    const options = {
      selectedSpec: mode === 'wave',
      deferScope,
      finished,
      prepare: (fresh: Workspace, branch: string, policy: TicketPolicy, asked: StageRole) => {
        if (asked !== role) {
          // The clash changed the role, so the checks its model had before the start are made for the implementer.
          const selection = selectionFor(models, harness, asked);
          const marked = markedWait(ticket, models, asked, selection);
          if (marked?.reason) return { error: (marked.blockers ?? []).map((b) => b.text).join('\n'), reason: marked.reason };
          if (mode === 'hook' && selection.model === null) return { error: `no ${harness ?? '(none)'} model for ${asked}` };
        }
        const prepared = delegateEntry(fresh, ticket, asked, project, harness, models, gate, false, policy);
        return 'code' in prepared ? { error: prepared.stderr.trim() } : { ...prepared, entry: { ...prepared.entry, branch } };
      },
    };
    const started = mode === 'restart' ? await restartTicketStage(target, ticket, role, now, timeout, options) : await startTicket(target, ticket, role, now, timeout, options);
    if (!started.ok) {
      if (started.noClash) {
        const error = target.tickets.tickets.some((t) => t.id === ticket && leftUnsaved(t)) ? await saveFinished(target, ticket, project) : null;
        return error === null ? { ticket, action: 'merge' } : fail(error);
      }
      if (started.sync !== undefined) return syncWait(target, models, ticket, started.sync, started.error, mode === 'restart');
      if (started.reason?.kind === 'running') {
        // The holder decides: a remove or a close that took the lock after it was read is busy, not running (CLI-009/S22).
        const path = started.ticketLockBusy ? startLockPath(target.projectRoot, ticket) : null;
        const owner = path === null ? null : lockOwner(path);
        const busy = busyCommand(owner, target.tickets.tickets.find((t) => t.id === ticket)?.data.status ?? 'open');
        if (path !== null && owner !== null && busy !== null) return busyEntry(ticket, path, busy, owner.pid);
        return await runningEntry(target, ticket, started.runningTicket, started.error, mode === 'hook' && started.ticketLockBusy ? role : undefined);
      }
      if (started.gate !== undefined && started.gate.length > 0) {
        const wait = gateWait(ticket, started.gate, started.reason);
        return started.undoWarning === undefined ? wait : { ...wait, blockers: [...started.gate, { text: started.undoWarning }] };
      }
      return started.reason === undefined ? fail(started.error) : waitEntry(ticket, started.reason, [{ text: started.error }]);
    }
    if (started.warning !== undefined) warnings.push(started.warning);
    return { ...started.entry, ticket, action: 'delegate', ...withNotes(started.notes) };
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

const withNotes = (notes: readonly TicketReason[] = []): Pick<NextEntry, 'notes'> => (notes.length === 0 ? {} : { notes });

/** Remembers why a start was refused, or that it began with overlap notes (PIP-064/R1). */
function rememberAnswer(ws: Workspace, entry: NextEntry, now: () => string): void {
  const reason = entry.notes === undefined ? entry.reason?.kind : 'noted';
  if (reason !== undefined && reason !== 'running' && reason !== 'busy') rememberStageWait(ws.projectRoot, entry.ticket, now(), reason);
}

/** The ticket's start lock is held by a remove, a close or an advance that has recorded the stage: nothing is running or starting (CLI-009/S22). */
function busyEntry(id: string, path: string, command: string, pid: number | null): NextEntry {
  return waitEntry(id, { kind: 'busy', tickets: [id] }, [{ text: `${id} is busy: ${command} (pid ${pid ?? '?'}) holds ${path}; try again once it ends` }]);
}

function waitEntry(ticket: string, reason: NextReason, blockers: NonNullable<NextEntry['blockers']> = []): NextEntry {
  return { ticket, action: 'waiting', reason, ...(blockers.length === 0 ? {} : { blockers }) };
}

function gateWait(ticket: string, blockers: readonly GateBlocker[], reason = gateReason(blockers)): NextEntry {
  const questions = blockers.filter((b) => b.kind === 'question').map(({ id, text }) => ({ id: id.split('#').at(-1) ?? id, text }));
  return { ...waitEntry(ticket, reason, blockers), ...(questions.length === 0 ? {} : { questions }) };
}

/** An informational view of the live stage, without reselecting a model or creating a worktree. */
async function runningEntry(ws: Workspace, id: string, ticket?: Ticket, diagnostic?: string, startingRole?: StageRole, preview = false): Promise<NextEntry> {
  const stage = ticket?.data.status === 'in_progress' ? ticket.data.stage : null;
  const role = stage ?? startingRole;
  const text = diagnostic ?? (role === undefined ? `${id} is already starting; do not delegate it again` : `${id} already has its ${role} stage running; do not delegate it again`);
  const wait = { ...waitEntry(id, { kind: 'running', tickets: [id] }, [{ text }]), effort: null };
  if (ticket === undefined || stage === null || !STAGE_ROLES.includes(stage)) {
    // A hook can name a starting role without claiming it has live recovery details.
    return startingRole === undefined ? wait : { ...wait, role: startingRole };
  }

  if (preview) return { ...wait, role: stage };
  const model = rememberedModel(ticket, stage, loadStageStartRecord(ws.projectRoot, id, stage)) ?? null;
  const running = { ...wait, role: stage, model };
  try {
    const expected = ticketBranch(id);
    const checkout = ws.ticketGit.worktrees.get(id) ?? (ws.ticketGit.repoTop === null ? worktreeBranches(ws.projectRoot).get(expected) : undefined);
    if (checkout === undefined) return running;
    const worktree = realPath(worktreeProjectPath(ws, id, new Map([[id, checkout]])));
    const branch = currentBranch(worktree);
    if (branch !== expected) return running;
    const target = await workspaceAt(ws, worktree);
    const live = { ...target, spec: committedGateSpec(target, id) };
    const advance = advanceCommandFor(live, id, stage, worktree);
    const current = live.tickets.tickets.find((t) => t.id === id);
    const policy = current === undefined ? null : briefTicketPolicy(live, current, ws.ticketGit.baseResolution);
    const prepared = delegateTask(live, id, stage, worktree, false, null, policy);
    return { ...running, worktree, branch, advance, ...('task' in prepared ? { task: prepared.task } : {}) };
  } catch {
    // A missing checkout or unreadable spec never turns a running stage into permission to start.
    return running;
  }
}

function terminal(ws: Workspace, ticket: Ticket): OneNext {
  const id = ticket.id;
  const state = mergeGitState(ws);
  if (state.mergedIntoBase.has(id)) return { entry: { ticket: id, action: 'done' }, code: 0 };
  const order = mergeOrderFor(ws, state)(ticket);
  if ('error' in order) return { failure: order.error, code: 1 };
  if (order.dependencies.length > 0) {
    return { entry: gateWait(id, order.dependencies, { kind: 'depends_on', tickets: order.dependencies.map((b) => b.id) }), code: 1 };
  }
  const earlier = order.after[0];
  if (earlier !== undefined) {
    return { entry: waitEntry(id, { kind: 'overlap', tickets: [earlier.id] }, [{ text: mergeHoldText(earlier) }]), code: 1 };
  }
  return { entry: { ticket: id, action: 'merge' }, code: 0 };
}

function renderEntry(entry: NextEntry, planned = false): string {
  if (entry.action === 'delegate') return renderHandoff(entry, planned);
  if (entry.action === 'merge') return `${entry.ticket}: merge\nnext: spec merge ${entry.ticket}\n`;
  if (entry.action === 'done') return `${entry.ticket}: merged\n`;
  if (entry.action === 'error') return `${entry.ticket}: error\n${(entry.blockers ?? []).map((b) => `- ${b.text}`).join('\n')}\n`;
  const details = [
    ...(entry.reason === undefined ? [] : describeWait(entry.reason, entry.blockers?.[0]?.text)),
    ...(entry.questions ?? []).map((q) => `- question ${q.id}: ${q.text}`),
    ...(entry.blockers ?? []).map((b) => `- ${b.kind ? `${b.kind} ` : ''}${b.id ? `${b.id}: ` : ''}${b.text}`),
  ];
  const current = entry.reason?.kind === 'running' && entry.task !== undefined ? `\nCurrent task (for information only; do not delegate it):\n${renderHandoff(entry)}` : '';
  return `${entry.ticket}: waiting${details.length > 0 ? `\n${details.join('\n')}` : ''}\n${current}`;
}

const noteLines = ({ notes = [] }: NextEntry): string => notes.map((note) => `${noteText(note)}\n`).join('');

function renderHandoff(entry: NextEntry, planned = false): string {
  const model = entry.model ?? (entry.action === 'waiting' ? '(none recorded)' : `(not set — choose one for ${entry.role})`);
  const location = planned ? `${entry.worktree} (planned; created only with --start)` : entry.worktree;
  return `ticket: ${entry.ticket}  role: ${entry.role}  worktree: ${location}  model: ${model}${entry.effort ? `  effort: ${entry.effort}` : ''}\n${noteLines(entry)}advance: \`${entry.advance}\`\n\n${entry.task}\n`;
}

function summarizeEntry(entry: NextEntry): NextSummary {
  return {
    ticket: entry.ticket,
    action: entry.action,
    ...(entry.role ? { role: entry.role } : {}),
    ...(entry.worktree ? { worktree: entry.worktree } : {}),
    model: entry.model ?? null,
    ...(entry.reason === undefined ? {} : { reason: entry.reason }),
    ...withNotes(entry.notes),
  };
}

function renderSummary(entry: NextEntry): string {
  return [
    `ticket: ${entry.ticket}`,
    `action: ${entry.action}`,
    `role: ${entry.role ?? '—'}`,
    `worktree: ${entry.worktree ?? '—'}`,
    `model: ${entry.model ?? '—'}`,
  ].join('  ') + '\n' + noteLines(entry) + (entry.reason === undefined ? '' : describeWait(entry.reason, entry.blockers?.[0]?.text).join('\n') + '\n');
}

function asOut(entries: readonly NextEntry[], args: Args, singular: boolean, code = 0, planned = false, summary = false): Out {
  if (args.format === 'json') return json(summary ? entries.map(summarizeEntry) : singular ? entries[0] : entries, code);
  return ok(summary
    ? entries.map(renderSummary).join('')
    : entries.map((entry) => renderEntry(entry, planned)).join('\n'), code);
}

/** One ticket's next result; `failure` is what nextFailure reports, `unmodelled` a role a stage request refuses before it starts. */
export type OneNext = { entry: NextEntry; code: number } | { failure: string; code: number } | { unmodelled: StageRole };

type NextMode = 'named' | 'restart' | 'hook' | 'preview';
type NextDecision = OneNext | { role: StageRole; models: Workspace; deferScope: boolean; finished?: boolean };

/** A ticket with no stage left that a blocked merge stage kept from being done (PIP-060/R7). */
const leftUnsaved = ({ data }: Ticket): boolean => data.status !== 'done' && data.history.some((h) => h.conflicts !== undefined);

/** A ticket with no stage left merges, unless it clashes with the base: then a merge stage runs first (PIP-060/R1). */
async function finished(ws: Workspace, ticket: Ticket, harness: string | null, mode: NextMode): Promise<NextDecision> {
  const result = terminal(ws, ticket);
  if (mode === 'preview' || !('entry' in result) || result.entry.action !== 'merge') return result;
  if (clashesWithBase(ws, ticket) === false) {
    if (!leftUnsaved(ticket)) return result;
    const checkout = stageCheckout(ws, ticket.id);
    const error = 'error' in checkout ? checkout.error : await saveFinished(ws, ticket.id, checkout.project);
    return error === null ? result : { failure: error, code: 1 };
  }
  const { gate, deferScope } = stagePreflight(ws, ticket.id, ticket);
  if (!gate?.ready) return { entry: gateWait(ticket.id, gate?.blockers ?? []), code: 1 };
  const models = await primaryWorkspace(ws);
  const selection = selectionFor(models, harness, 'implementer');
  const marked = markedWait(ticket.id, models, 'implementer', selection);
  if (marked !== null) return { entry: marked, code: 1 };
  if (mode === 'hook' && selection.model === null) return { unmodelled: 'implementer' };
  return { role: 'implementer', models, deferScope, finished: true };
}

/** Decide from the live ticket and committed gate without admitting or preparing a stage. */
async function decideNext(ws: Workspace, ticket: Ticket, harness: string | null, mode: NextMode): Promise<NextDecision> {
  const { id } = ticket;
  const restart = mode === 'restart';
  const preview = mode === 'preview';
  try {
    const { data } = ticket;
    const recorded = loadStageStartRecord(ws.projectRoot, id)?.routingBase;
    if (!restart && data.status !== 'done') {
      const path = startLockPath(ws.projectRoot, id);
      const owner = path === null ? null : lockOwner(path);
      const busy = busyCommand(owner, data.status);
      if (path !== null && owner !== null && busy !== null) return { entry: busyEntry(id, path, busy, owner.pid), code: 1 };
      if (path !== null && owner !== null) {
        const next = mode === 'hook' && (data.status === 'open' || data.status === 'blocked')
          ? nextStage(data.type, data.history, data.questions, data.lane, recorded)
          : undefined;
        const startingRole = next !== undefined && 'stage' in next ? next.stage : undefined;
        return { entry: await runningEntry(ws, id, ticket, busyTicketStart(id, path, owner.pid), startingRole, preview), code: 1 };
      }
    }
    if (restart) {
      if (data.status !== 'in_progress' || data.stage === null) return { failure: '--restart requires a ticket with an in-progress stage', code: 1 };
      if (!STAGE_ROLES.includes(data.stage)) return { failure: `the running stage ${data.stage} cannot be restarted`, code: 1 };
    } else {
      if (data.status === 'done') return await finished(ws, ticket, harness, mode);
      if (data.status === 'in_progress') return { entry: await runningEntry(ws, id, ticket, undefined, undefined, preview), code: 1 };
    }
    const preflight = preview ? null : stagePreflight(ws, id, ticket);
    const spec = preflight?.spec ?? committedGateSpec(ws, id);
    const gated = preflight === null ? gateFor(ws, id, spec, ticket)?.gate : preflight.gate;
    if (!gated?.ready) return { entry: gateWait(id, gated?.blockers ?? []), code: 1 };
    const next = nextStage(data.type, data.history, data.questions, data.lane, recorded);
    if ('blocked' in next) return { entry: waitEntry(id, { kind: 'question' }, [{ text: next.blocked }]), code: 1 };
    if (!restart && 'done' in next) return await finished(ws, ticket, harness, mode);
    const role = restart ? data.stage : 'stage' in next ? next.stage : null;
    if (role === null || !STAGE_ROLES.includes(role)) return { failure: `the stage ${role ?? '(none)'} cannot be delegated`, code: 1 };
    const models = await primaryWorkspace(ws);
    const selection = selectionFor(models, harness, role);
    const marked = markedWait(id, models, role, selection);
    if (marked !== null) return { entry: preview ? { ...marked, role } : marked, code: 1 };
    if (mode === 'hook' && selection.model === null) return { unmodelled: role };
    if (preview) {
      const checkout = stageCheckout(ws, id);
      if ('error' in checkout) return { failure: checkout.error, code: 1 };
      const target = checkout.project === null ? { ...ws, spec } : await workspaceAt(ws, realPath(checkout.project));
      const policy = resolveTicketPolicy(target, ticket);
      if ('error' in policy) return { failure: policy.error, code: 1 };
      if (checkout.project !== null) {
        const stopped = manualSync(target, id, policy.baseBranch);
        if (stopped !== null) {
          return stopped.sync === undefined ? { failure: stopped.error, code: 1 }
            : { entry: { ...syncWait(target, models, id, stopped.sync, stopped.error, false), role }, code: 1 };
        }
      }
      const overlap = stageOverlap(target, ticket, role, policy);
      if (!overlap.ok) {
        return overlap.reason === undefined ? { failure: overlap.error, code: 1 }
          : { entry: { ...waitEntry(id, overlap.reason, [{ text: overlap.error }]), role }, code: 1 };
      }
    }
    return { role, models, deferScope: preflight?.deferScope ?? false };
  } catch (err) {
    return { failure: err instanceof Error ? err.message : String(err), code: 1 };
  }
}

async function nextOne(ws: Workspace, id: string, harness: string | null, now: () => string, warnings: string[], gate: EffortGate, mode: Exclude<NextMode, 'preview'>, timeout: number): Promise<OneNext> {
  const ticket = ws.tickets.tickets.find((t) => t.id === id);
  if (!ticket) {
    const invalid = gateFor(ws, id, ws.spec, null);
    if (invalid !== null) return { entry: gateWait(id, invalid.gate.blockers), code: 1 };
    return { failure: `Unknown ${id}.`, code: 2 };
  }
  const decision = await decideNext(ws, ticket, harness, mode);
  let one: OneNext;
  if ('models' in decision) {
    const entry = await startEntry(ws, id, decision.role, harness, decision.models, now, gate, warnings, mode, timeout, decision.deferScope, decision.finished);
    one = 'code' in entry ? { failure: entry.stderr.trim(), code: entry.code } : { entry, code: entry.action === 'waiting' ? 1 : 0 };
  } else one = decision;
  if ('entry' in one && mode !== 'restart' && ticket.data.status !== 'done') rememberAnswer(ws, one.entry, now);
  return one;
}

export async function previewNext(ws: Workspace, ticket: Ticket, env: Readonly<Record<string, string | undefined>>): Promise<ShownNext> {
  const decision = await decideNext(ws, ticket, detectHarness(null, env), 'preview');
  if ('models' in decision) return { action: 'delegate', role: decision.role };
  if ('failure' in decision) return { action: 'error', blockers: [decision.failure] };
  if ('unmodelled' in decision) return { action: 'error', role: decision.unmodelled };
  const { action, role, reason, blockers } = decision.entry;
  return {
    action,
    ...(role === undefined ? {} : { role }),
    ...(reason === undefined ? {} : { reason: { kind: reason.kind, ...('tickets' in reason && reason.tickets !== undefined ? { tickets: reason.tickets } : {}) } }),
    ...(blockers === undefined ? {} : { blockers: blockers.map(({ text }) => text) }),
  };
}

export async function nextForStageRequest(ws: Workspace, id: string, now: () => string, warnings: string[], gate: EffortGate, startTimeout: string | undefined): Promise<OneNext> {
  return nextOne(ws, id, 'claude-code', now, warnings, gate, 'hook', startLockTimeout(startTimeout));
}

/** The `advance` command `spec next` names for a ticket's stage: the report path for that ticket and role (cli.Next.advance). */
function advanceCommandFor(ws: Workspace, ticket: string, role: StageRole, worktree: string): string {
  return `${projectCli(ws)} ticket advance ${ticket} --report-file ${shellQuote(reportFilePath(ws, worktree, ticket, role))}`;
}

/** One ticket starts immediately; no ID returns the plan's safe first wave, optionally starting it. */
export async function cmdNext(ws: Workspace, args: Args, env: Readonly<Record<string, string | undefined>>, now: () => string): Promise<Out> {
  if (args.restart && (args.positionals.length !== 1 || args.start)) return nextFailure(args, 'usage: spec next <TICKET> --restart');
  if (args.positionals.length > 1 || (args.start && args.positionals.length > 0)) return nextFailure(args, 'usage: spec next [<TICKET>] [--start] [--harness <name>]');
  if (args.harness !== null && args.harness.trim() === '') return nextFailure(args, '--harness needs a non-empty name');
  if (args.summary && (args.positionals.length > 0 || args.start)) return nextFailure(args, '--summary is only for listing the current safe wave');
  const harness = detectHarness(args.harness, env);
  const timeout = startLockTimeout(env.SPEC_START_LOCK_TIMEOUT_MS);
  const warnings: string[] = [];
  const gate = effortGate(env);
  const said = (out: Out): Out => {
    const notice = gate.notice();
    return withWarnings(out, notice === null ? warnings : [...warnings, notice]);
  };
  const id = args.positionals[0];
  if (id !== undefined) {
    const one = await nextOne(ws, id, harness, now, warnings, gate, args.restart ? 'restart' : 'named', timeout);
    if ('failure' in one) return nextFailure(args, one.failure, id, one.code);
    if ('unmodelled' in one) return nextFailure(args, `no ${harness ?? '(none)'} model for ${one.unmodelled}`, id, 1);
    return said(asOut([one.entry], args, true, one.code));
  }
  const models = await primaryWorkspace(ws);

  const plan = planFor(ws);
  const cap = ws.config?.maxParallel ?? null;
  const nowPlan = cap === null ? plan.now : plan.now.slice(0, cap);
  const candidates = nowPlan.filter((item) => item.stage !== null);
  // A plan also notes conflicts with tickets not in flight yet; a stage start does not (PIP-002/R9).
  const { unmerged } = depsOf(ws, mergeGitState(ws));
  const idle = new Set(ws.tickets.tickets.filter((ticket) => !inFlight(ticket, unmerged)).map((ticket) => ticket.id));
  const entries: NextEntry[] = [];
  let code = 0;
  let startWorkspace = ws;
  for (const candidate of candidates) {
    const stage = candidate.stage as Role;
    if (!STAGE_ROLES.includes(stage)) continue;
    const marked = markedWait(candidate.id, models, stage, selectionFor(models, harness, stage));
    let entry: NextEntry;
    if (marked !== null) entry = marked;
    else if (args.start) {
      const result = await startEntry(startWorkspace, candidate.id, stage, harness, models, now, gate, warnings, 'wave', timeout);
      entry = 'code' in result ? waitEntry(candidate.id, { kind: 'question' }, [{ text: result.stderr.trim() }]) : result;
      startWorkspace = await loadWorkspace(startWorkspace.specRoot, null, startWorkspace.projectRoot);
    } else {
      try {
        const project = ws.ticketGit.current === candidate.id ? ws.projectRoot : worktreeProjectPath(ws, candidate.id);
        const existing = ws.ticketGit.worktrees.has(candidate.id) ? await workspaceAt(ws, project) : ws;
        const result = delegateEntry(existing, candidate.id, stage, project, harness, models, args.summary ? null : gate, true);
        entry = 'code' in result
          ? waitEntry(candidate.id, { kind: 'question' }, [{ text: result.stderr.trim() }])
          : { ...result.entry, ticket: candidate.id, action: 'delegate', ...withNotes(candidate.notes?.filter((note) => !idle.has(note.id))) };
      } catch (err) {
        entry = waitEntry(candidate.id, { kind: 'question' }, [{ text: err instanceof Error ? err.message : String(err) }]);
      }
    }
    if (args.start) rememberAnswer(ws, entry, now);
    entries.push(entry);
    if (entry.action === 'waiting') code = 1;
  }
  return said(asOut(entries, args, false, code, !args.start, args.summary));
}

/** Puts what the starts said on stderr, one line each; stdout stays as it was. */
const withWarnings = (out: Out, warnings: readonly string[]): Out => (warnings.length === 0 ? out : { ...out, stderr: `${out.stderr}${warnings.map((w) => `${w}\n`).join('')}` });

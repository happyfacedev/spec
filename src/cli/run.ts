import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { InvalidSkillPointer, resolveProjectRoot, resolveSpecRoot } from '../io/root';
import { parseConfig } from '../core/parse/tickets';
import { PATTERNS } from '../core/ids';
import { loadWorkspace } from '../io/workspace';
import { realPath } from '../io/fs';
import { currentBranch, gitProcessEnvironment, withCommandGitCache, withGitHookEnvironment } from '../io/git';
import { gitEnvironment } from '../io/git-environment';
import { type Args, CLOSE_COMMAND, COMMANDS, HELP_USAGE, RESERVE_COMMAND, SPLIT_COMMAND, USAGE, parseArgs } from './args';
import { cmdBrief } from './brief';
import { cmdBuild, cmdFind, cmdImpact, cmdLint } from './commands';
import { cmdShow } from './show';
import { type Out, ok, usageError } from './output';
import { STAGE_HOOK_EVENTS, couldNotPrepare, isShellPayload, namesShellTool, stageRequestIn } from '../adapters/claude-code/hooks';
import { cmdHook } from './claude-code';
import { cmdInit, cmdUpgrade } from './init';
import { cmdDetect } from './detect';
import { cmdConfigSet, configSetArguments } from './config-set';
import { cmdAdvance, cmdCheckReport, cmdTest } from './report';
import { cmdArchiveTickets, cmdMigrateTickets } from './ticket-storage';
import { cmdStats } from './stats';
import { cmdSplit } from './split';
import { cmdReserve, reservationRefused } from './reservations';
import { cmdGate, cmdPlan, cmdQueue, cmdTicket, cmdTicketClose, unknownTicketCommand } from './tickets';
import { cmdConfirm, cmdGaps } from './adopt';
import { cmdLand, cmdMerge, cmdMergeStatus } from './merge';
import { cmdWorktree } from './worktree';
import { cmdNext, nextFailure } from './next';
import { BYPASS_REASON_LIMIT, cmdBypass, cmdGitHook, cmdVerifyHistory } from './enforcement';
import { VERSION } from './version';
import { withRecordedScopeCache } from './overlap';

export interface RunEnv {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly scriptPath: string | undefined;
  /** Read only by commands that take a message on stdin. */
  readonly stdin?: () => Promise<string>;
  /** ISO timestamp for ticket history. */
  readonly now?: () => string;
  /** Writes to standard error at once, for a notice that must reach the caller before the command ends. */
  readonly stderr?: (text: string) => void;
}

const NO_ROOT = 'no spec root: pass --root, set SPEC_ROOT, use a project .spec/bin/spec launcher, or run from a project with spec/config.json';
const BYPASS_USAGE = 'usage: spec bypass "<reason>" | --status | --cancel';
const PLUGIN_HINT_VERSION = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(?:-(?:[0-9]{1,4}|(?:alpha|beta|rc)(?:\.[0-9]{1,4})?))?$/;

function isNewerVersion(candidate: string, current: string): boolean {
  const parse = (version: string): number[] | null => {
    const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
    return match ? match.slice(1).map(Number) : null;
  };
  const next = parse(candidate);
  const have = parse(current);
  if (!next || !have) return false;
  for (let i = 0; i < 3; i++) {
    if ((next[i] ?? 0) !== (have[i] ?? 0)) return (next[i] ?? 0) > (have[i] ?? 0);
  }
  return false;
}

function realLauncherPath(scriptPath: string | undefined, cwd: string): string | null {
  if (!scriptPath) return null;
  try {
    return realpathSync(resolve(cwd, scriptPath));
  } catch {
    return null;
  }
}

function pluginLauncher(scriptPath: string | undefined, cwd: string): boolean {
  const launcher = realLauncherPath(scriptPath, cwd);
  return launcher !== null && existsSync(join(dirname(dirname(launcher)), '.claude-plugin/plugin.json'));
}

function configForSpec(specRoot: string) {
  const path = join(specRoot, 'config.json');
  return existsSync(path) ? parseConfig('config.json', readFileSync(path, 'utf8')).config : null;
}

function olderLayoutHook(args: Args, launcher: string, payloadText: string, fallbackCwd: string): Out | null {
  if (args.command !== 'hook') return null;
  if (args.positionals[0] !== 'claude-code' || args.positionals[1] !== 'session-start') return ok('');
  let payload: { agent?: unknown; cwd?: unknown } = {};
  try {
    const parsed: unknown = JSON.parse(payloadText);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      payload = {
        ...('agent' in parsed ? { agent: parsed.agent } : {}),
        ...('cwd' in parsed ? { cwd: parsed.cwd } : {}),
      };
    }
  } catch {
    // A missing or malformed hook payload still gets the migration line.
  }
  const cwd = typeof payload.cwd === 'string' ? payload.cwd : fallbackCwd;
  if (payload.agent === 'subagent' || currentBranch(cwd)?.startsWith('ticket/')) return ok('');
  const context = `spec here uses an older layout; ask Claude to run "${launcher}" upgrade to migrate`;
  return { stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } }) + '\n', stderr: '', code: 0 };
}

function commandReadsStdin(args: Args): boolean {
  if (args.command === 'hook') return true;
  if (args.command === 'check-report') return args.reportFile === null;
  if (args.command === 'brief') return args.stdin;
  if (args.command !== 'ticket') return false;
  if (args.positionals[0] === 'new') return args.positionals.length < 2;
  if (args.positionals[0] === 'advance') return args.reportFile === null;
  return false;
}

/** A plugin invocation uses the project's pinned CLI for every project command. */
function canDeferToProjectCli(e: RunEnv, args: Args): boolean {
  return e.env.SPEC_CLI_DELEGATED !== '1' && !args.version && args.command !== 'init' && args.command !== 'upgrade' && pluginLauncher(e.scriptPath, e.cwd);
}

function projectCli(e: RunEnv, projectRoot: string): string | null {
  const bundled = join(projectRoot, '.spec/bin/spec');
  if (!existsSync(join(projectRoot, '.spec/bin/spec.cjs'))) return null;
  try {
    if (e.scriptPath && realpathSync(resolve(e.cwd, e.scriptPath)) === realpathSync(bundled)) return null;
  } catch {
    // If either path cannot be resolved, the launcher is not the project's pinned copy.
  }

  return bundled;
}

async function deferToProjectCli(e: RunEnv, args: Args, projectRoot: string, bundled: string): Promise<Out> {
  const env = gitProcessEnvironment(projectRoot, { SPEC_CLI_DELEGATED: '1', SPEC_PLUGIN_VERSION: VERSION }, { ...process.env, ...e.env });
  if (!Object.hasOwn(e.env, 'SPEC_ROOT')) delete env.SPEC_ROOT;
  if (!Object.hasOwn(e.env, 'CLAUDE_PROJECT_DIR')) delete env.CLAUDE_PROJECT_DIR;
  const readsStdin = commandReadsStdin(args);
  const input = readsStdin && e.stdin ? await e.stdin() : undefined;
  // A hook reads the pinned CLI's stderr to decide whether to fail open (INS-016/R19), so it is captured; any other command's
  // stderr goes straight to ours as it is written, so a notice such as PIP-004/R12's reaches the caller before the command ends.
  const live = args.command !== 'hook';
  const result = spawnSync(process.execPath, [bundled, ...e.argv], {
    cwd: e.cwd,
    env,
    ...(readsStdin ? { input } : {}),
    stdio: [readsStdin ? 'pipe' : 'ignore', 'pipe', live ? 'inherit' : 'pipe'],
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const hook = args.command === 'hook' && args.positionals[0] === 'claude-code';
  // A spec stage request the pinned CLI cannot prepare is refused, never passed on as the bare request (INS-020/R17).
  const stageRequest = hook && args.positionals[1] === 'before-agent' ? stageRequestIn(input ?? '') : null;
  const refuse = (error: string): Out => {
    const refusal = couldNotPrepare(stageRequest ?? '', error);
    return { stdout: refusal.stdout, stderr: '', code: refusal.exitCode };
  };
  if (result.error || result.signal || result.status === null) {
    const detail = result.error ? result.error.message : 'the delegated process was terminated' + (result.signal ? ' by ' + result.signal : '');
    if (stageRequest !== null) return refuse(`could not run ${bundled}: ${detail}`);
    const message = 'spec: could not run ' + bundled + ': ' + detail + '\n';
    return args.command === 'hook'
      ? { stdout: '', stderr: message, code: 0 }
      : { stdout: '', stderr: message, code: 1 };
  }
  const delegated: Out = { stdout: result.stdout, stderr: live ? '' : result.stderr, code: result.status };
  if (hook && result.status !== 0 && /unknown hook event/.test(`${result.stdout}\n${result.stderr}`)) {
    return stageRequest !== null
      ? refuse("this project's pinned CLI predates the before-agent hook; run .spec/bin/spec upgrade, or drive the stage with spec next and spec ticket advance as before")
      : { stdout: '', stderr: '', code: 0 };
  }
  if (stageRequest !== null && result.status !== 0) return refuse(result.stderr.trim() || `${bundled} exited ${String(result.status)}`);
  // Anything else these hooks fail on goes ahead: exit 1 is a non-blocking error to Claude Code (INS-020/R11).
  if (hook && STAGE_HOOK_EVENTS.includes(args.positionals[1] ?? '') && result.status !== 0) return { stdout: '', stderr: result.stderr, code: 1 };
  // An older pinned CLI can fail while loading its workspace; a plain shell command still runs, an edit keeps the failure (INS-016/R19).
  if (hook && args.positionals[1] === 'before-edit' && result.status !== 0 && namesShellTool(input ?? '')) return { stdout: '', stderr: '', code: 0 };
  if (!hook || args.positionals[1] !== 'session-start') return delegated;
  const version = spawnSync(process.execPath, [bundled, '--version'], { cwd: e.cwd, env: gitEnvironment('target'), encoding: 'utf8' });
  const pinnedVersion = /^spec\s+(\S+)/.exec(version.stdout)?.[1];
  return appendPinnedUpgradeHint(delegated, args, pinnedVersion);
}

function appendContextLine(out: Out, line: string): Out {
  try {
    const value: unknown = JSON.parse(out.stdout);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
    const specific = (value as Record<string, unknown>).hookSpecificOutput;
    if (!specific || typeof specific !== 'object' || Array.isArray(specific)) return out;
    const output = specific as Record<string, unknown>;
    if (typeof output.additionalContext !== 'string') return out;
    const oldHint = /^spec plugin \S+ is newer than this project's [^:\n]+:.*upgrade[^\n]*$/m;
    output.additionalContext = oldHint.test(output.additionalContext)
      ? output.additionalContext.replace(oldHint, line)
      : output.additionalContext.replace(/\n+$/, '') + '\n' + line;
    return { ...out, stdout: JSON.stringify(value) + '\n' };
  } catch {
    return out;
  }
}

function appendPinnedUpgradeHint(out: Out, args: Args, pinnedVersion: string | undefined): Out {
  if (args.positionals[0] !== 'claude-code' || args.positionals[1] !== 'session-start' || !pinnedVersion || !isNewerVersion(VERSION, pinnedVersion)) return out;
  return appendContextLine(out, `spec plugin ${VERSION} is newer than this project's ${pinnedVersion}: edit/commit/history enforcement needs upgrade; run .spec/bin/spec upgrade`);
}

function appendPluginUpgradeHint(out: Out, args: Args, pluginVersion: string | undefined): Out {
  if (args.positionals[0] !== 'claude-code' || args.positionals[1] !== 'session-start') return out;
  if (!pluginVersion || pluginVersion.length > 25 || !PLUGIN_HINT_VERSION.test(pluginVersion) || !isNewerVersion(pluginVersion, VERSION)) return out;
  return appendContextLine(out, `spec plugin ${pluginVersion} is newer than this project's ${VERSION}: edit/commit/history enforcement needs upgrade; run .spec/bin/spec upgrade`);
}


/** Answers the shell; a failure inside the tool becomes an internal error (brief: text on stdout, exit 0). */
export function run(e: RunEnv): Promise<Out> {
  return withCommandGitCache(() => withRecordedScopeCache(() => runInCommand(e)));
}

async function runInCommand(e: RunEnv): Promise<Out> {
  // Stdin is read once, by whichever step needs it first, so the failure handler below can still see the hook payload.
  const read = e.stdin;
  let payload: Promise<string> | undefined;
  const env: RunEnv = read ? { ...e, stdin: () => (payload ??= read()) } : e;
  const args = parseArgs(e.argv);
  const command = () => runCommand(env, args);
  try {
    return await (args.command === 'hook' && args.positionals[0] === 'git'
      ? withGitHookEnvironment(e.cwd, { ...process.env, ...e.env }, command)
      : command());
  } catch (err) {
    if (args.command === 'reserve') return reservationRefused(err instanceof Error ? err.message : String(err));
    // A shell command runs whatever goes wrong in spec, from locating the spec root to loading the workspace; an edit is still stopped (INS-016/R17, INV-014).
    if (read && args.command === 'hook' && args.positionals[0] === 'claude-code' && args.positionals[1] === 'before-edit') {
      try {
        if (isShellPayload(await env.stdin?.() ?? '')) return ok('');
      } catch {
        // An unreadable payload is not known to be a shell command: the error below stands.
      }
    }
    const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
    // A stage request is refused with the error; anything else these hooks fail on goes ahead (INS-020/R11, R17).
    if (read && args.command === 'hook' && args.positionals[0] === 'claude-code' && STAGE_HOOK_EVENTS.includes(args.positionals[1] ?? '')) {
      let text = '';
      try {
        text = await env.stdin?.() ?? '';
      } catch {
        // An unreadable payload is no stage request.
      }
      const id = args.positionals[1] === 'before-agent' ? stageRequestIn(text) : null;
      const message = err instanceof Error ? err.message : String(err);
      if (id !== null) {
        const refusal = couldNotPrepare(id, message);
        return { stdout: refusal.stdout, stderr: '', code: refusal.exitCode };
      }
      return { stdout: '', stderr: `spec: internal error: ${message}\n`, code: 1 };
    }
    if (args.command === 'brief') return ok(`spec brief failed: ${detail}\n`);
    if (args.command === 'next' && args.format === 'json') return nextFailure(args, detail, args.positionals[0] ?? '', 2);
    return { stdout: '', stderr: `spec: internal error: ${detail}\n`, code: 2 };
  }
}

async function runCommand(e: RunEnv, args: Args): Promise<Out> {
  if (args.version) return ok(`spec ${VERSION}\n`);
  if (args.help || args.command === null) {
    return ok(args.command === 'bypass' ? HELP_USAGE + `\nA bypass reason may be at most ${BYPASS_REASON_LIMIT} characters after trimming (counted as Unicode code points).\n` : HELP_USAGE);
  }
  if (!COMMANDS.has(args.command)) return usageError(`unknown command ${args.command}`, HELP_USAGE);
  if (args.command === 'bypass') {
    // INS-025/R7 checks mode conflicts before root lookup or caller detection.
    if (args.bypassApprove && (args.bypassStatus || args.bypassCancel)) {
      return usageError('do not combine --approve with --status or --cancel', USAGE);
    }
    if (args.bypassStatus && args.bypassCancel) return usageError('use either --status or --cancel', USAGE);
    if (args.bypassApprove && args.positionals.length > 0) return usageError(BYPASS_USAGE, USAGE);
  }
  const isBrief = args.command === 'brief';
  // brief always exits 0 and prints problems as text: a failing injected command aborts a Claude Code skill.
  const refuse = (message: string, code: number): Out =>
    isBrief ? ok(`${message}\n\n${USAGE}`) : args.command === 'next' && args.format === 'json' ? nextFailure(args, message, args.positionals[0] ?? '', code) : usageError(message, USAGE, code);
  const closing = args.command === 'ticket' && args.positionals[0] === 'close';
  const splitting = args.command === 'split';
  const reserving = args.command === 'reserve';
  if (args.errors.length > 0) {
    const message = args.errors.join('\n');
    if (isBrief) return refuse(message, 2);
    // CLI-007/S7 promises a JSON error for the old report-option refusal on next.
    if (args.command === 'next' && args.format === 'json' && (args.report !== null || args.reportFile !== null)) {
      return nextFailure(args, `${message}\nspec next does not accept report options`);
    }
    const closeUsage = closing && args.errors.some((error) => !error.startsWith('unknown option '));
    const commandUsage = splitting ? SPLIT_COMMAND : reserving ? RESERVE_COMMAND : closeUsage ? CLOSE_COMMAND : null;
    return usageError(`${commandUsage ? `usage: ${commandUsage}\n` : ''}${message}`, USAGE);
  }
  if (splitting && (args.positionals.length < 2 || args.into === null)) {
    return usageError(`usage: ${SPLIT_COMMAND}`, USAGE);
  }
  if (reserving && args.positionals.length !== 1) return usageError(`usage: ${RESERVE_COMMAND}`, USAGE);
  if (args.command === 'merge' && args.bypassStatus && args.positionals.length > 0) return usageError('usage: spec merge --status', USAGE);
  // init creates the spec root, so it runs before one is looked for.
  if (args.command === 'init') return cmdInit(args, e.cwd, e.scriptPath);
  if (args.command === 'upgrade') return cmdUpgrade(args, e.cwd, e.scriptPath, e.env);
  if (args.command === 'detect') return cmdDetect(args, e.cwd, e.env);
  const configSet = args.command === 'config' ? configSetArguments(args) : null;
  if (configSet && 'code' in configSet) return configSet;
  if (args.command === 'ticket') {
    const unknown = unknownTicketCommand(args.positionals);
    if (unknown !== null) return unknown;
  }

  // spec hook exits 2 only to block a tool call, so a spec root it cannot use exits 1 there (INS-007/R1).
  const rootCode = args.command === 'hook' ? 1 : 2;
  let root: string | null;
  try {
    root = resolveSpecRoot({
      flag: args.root, env: e.env.SPEC_ROOT, claudeProjectDir: e.env.CLAUDE_PROJECT_DIR, scriptPath: e.scriptPath, cwd: e.cwd,
      includeSymlinkedConfig: args.command === 'config' && !args.local,
    });
  } catch (err) {
    if (err instanceof InvalidSkillPointer) return args.command === 'hook' ? ok('') : reserving ? reservationRefused(err.message) : refuse(err.message, rootCode);
    throw err;
  }
  const gitHook = args.command === 'hook' && args.positionals[0] === 'git';
  if (!root || (!gitHook && !existsSync(root))) {
    if (args.command === 'hook') return ok('');
    const message = root ? `spec root ${root} does not exist` : NO_ROOT;
    return reserving ? reservationRefused(message) : refuse(message, rootCode);
  }
  const canDefer = canDeferToProjectCli(e, args);
  if (configSet) {
    return cmdConfigSet(configSet, root, {
      now: e.now ?? (() => new Date().toISOString()),
      lockTimeout: e.env.SPEC_CONFIG_LOCK_TIMEOUT_MS,
      stderr: e.stderr,
      pinned: canDefer ? (projectRoot) => {
        const bundled = projectCli(e, projectRoot);
        return bundled === null ? null : () => deferToProjectCli(e, args, projectRoot, bundled);
      } : undefined,
    });
  }
  if (closing || args.command === 'merge' || args.command === 'land' || (args.command === 'next' && args.positionals.length === 1) || (args.command === 'hook' && args.positionals[0] === 'claude-code' && args.positionals[1] === 'before-agent')) root = realPath(root);
  const config = configForSpec(root);
  const projectRoot = resolveProjectRoot(root, config?.projectRoot);
  if (args.command === 'hook' && pluginLauncher(e.scriptPath, e.cwd) && existsSync(join(root, 'config.json')) && !existsSync(join(projectRoot, '.spec/bin/spec.cjs'))) {
    const payload = args.positionals[0] === 'claude-code' && args.positionals[1] === 'session-start' && e.stdin ? await e.stdin() : '';
    return olderLayoutHook(args, realLauncherPath(e.scriptPath, e.cwd) ?? resolve(e.cwd, 'spec'), payload, e.cwd) ?? ok('');
  }
  const bundled = canDefer ? projectCli(e, projectRoot) : null;
  if (bundled !== null) return deferToProjectCli(e, args, projectRoot, bundled);
  if (args.command === 'merge' && args.bypassStatus) return cmdMergeStatus(projectRoot);
  if (closing) return cmdTicketClose(root, projectRoot, config, args, e.cwd);
  if (args.command === 'land') return cmdLand(root, projectRoot, config, args, e.cwd, e.env, e.stderr);
  const ticketReadErrors = reserving || args.command === 'lint' || args.command === 'brief'
    || args.command === 'show' && PATTERNS.ticket.test(args.positionals[0] ?? '') ? new Map<string, string>() : undefined;
  const advancing = args.command === 'ticket' && args.positionals[0] === 'advance';
  const finishHook = args.command === 'hook' && args.positionals[0] === 'claude-code'
    && (args.positionals[1] === 'before-handback' || args.positionals[1] === 'subagent-stop');
  // Test-consuming commands read the primary checkout's local policy at their test gate.
  const skipLocal = advancing || finishHook || ['test', 'gaps', 'check-report', 'merge'].includes(args.command);
  const ws = await loadWorkspace(root, args.tickets, e.cwd, undefined, ticketReadErrors, skipLocal ? 'skip' : undefined);
  const readStdin = e.stdin ?? (() => Promise.resolve(''));
  const alreadyClosed = advancing && ws.tickets.tickets.some((t) => t.id === args.positionals[1] && t.data.status === 'absorbed');
  const input = !alreadyClosed && commandReadsStdin(args) ? await readStdin() : '';
  switch (args.command) {
    case 'brief':
      return cmdBrief(ws, args, args.stdin ? input : null);
    case 'build':
      return cmdBuild(ws, args);
    case 'lint':
      return cmdLint(ws, args, e.cwd);
    case 'show':
      return cmdShow(ws, args, e.env, ticketReadErrors);
    case 'split':
      return cmdSplit(ws, args.positionals[0] ?? '', args.positionals.slice(1), args.into ?? '');
    case 'reserve':
      return cmdReserve(ws, args.positionals[0] ?? '', args.format);
    case 'impact':
      return cmdImpact(ws, args);
    case 'gate':
      return cmdGate(ws, args);
    case 'queue':
      return cmdQueue(ws, args);
    case 'plan':
      return cmdPlan(ws, args);
    case 'stats':
      return cmdStats(ws, args);
    case 'next':
      return cmdNext(ws, args, e.env, e.now ?? (() => new Date().toISOString()));
    case 'worktree':
      return cmdWorktree(ws, args);
    case 'merge':
      return cmdMerge(ws, args, e.cwd, e.env, e.stderr);
    case 'gaps':
      return cmdGaps(ws, args, e.stderr);
    case 'confirm':
      return cmdConfirm(ws, args);
    case 'check-report':
      return cmdCheckReport(ws, args, input, e.now ?? (() => new Date().toISOString()), e.stderr);
    case 'test':
      return cmdTest(ws, args, e.stderr);
    case 'hook': {
      if (gitHook) return cmdGitHook(ws, { ...args, positionals: args.positionals.slice(1) }, e.cwd, (e.now ?? (() => new Date().toISOString()))());
      const out = await cmdHook(ws, args, input, e.env, e.now ?? (() => new Date().toISOString()));
      return appendPluginUpgradeHint(out, args, e.env.SPEC_PLUGIN_VERSION);
    }
    case 'bypass':
      if (!args.bypassApprove && !args.bypassStatus && !args.bypassCancel && args.positionals.length !== 1) {
        return usageError(BYPASS_USAGE, USAGE);
      }
      return cmdBypass(ws, args, e.env, e.now);
    case 'verify-history':
      return cmdVerifyHistory(ws, args);
    case 'migrate':
      return cmdMigrateTickets(ws, args, (e.now ?? (() => new Date().toISOString()))());
    case 'ticket':
      if (args.positionals[0] === 'archive') return cmdArchiveTickets(ws, args, (e.now ?? (() => new Date().toISOString()))());
      if (args.positionals[0] === 'advance') return cmdAdvance(ws, args, input, e.now ?? (() => new Date().toISOString()), ws.projectRoot, false, e.stderr);
      return cmdTicket(ws, args, args.positionals[0] === 'new' && args.positionals.length < 2 ? input : '', e.cwd, e.now ?? (() => new Date().toISOString()), e.env.SPEC_START_LOCK_TIMEOUT_MS);
    default:
      return cmdFind(ws, args);
  }
}

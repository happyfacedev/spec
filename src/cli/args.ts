export type Format = 'text' | 'json';

export interface Args {
  readonly command: string | null;
  readonly positionals: readonly string[];
  readonly root: string | null;
  readonly tickets: string | null;
  readonly format: Format;
  readonly into: string | null;
  readonly files: readonly string[];
  readonly ci: boolean;
  readonly depth: number | null;
  readonly base: string | null;
  readonly name: string | null;
  /** init: stack defaults to prefill the project config. */
  readonly stack: string | null;
  /** config set: write delegation under config.local.json. */
  readonly local: boolean;
  /** upgrade: source directory containing spec and spec.cjs. */
  readonly from: string | null;
  /** verify-history: the first-parent range starts after this ref. */
  readonly since: string | null;
  readonly before: string | null;
  readonly allDone: boolean;
  readonly write: boolean;
  readonly bypassStatus: boolean;
  readonly bypassCancel: boolean;
  /** bypass: issue a person's one-use approval for an agent's bypass (INS-025/R1). */
  readonly bypassApprove: boolean;
  /** brief: the whole argument text a skill was loaded with. */
  readonly query: string | null;
  /** brief: the argument text arrives on standard input. */
  readonly stdin: boolean;
  /** next: choose a harness, or infer one from the session environment. */
  readonly harness: string | null;
  /** next: start every ticket in the current plan wave. */
  readonly start: boolean;
  /** next: list safe work without task or brief text. */
  readonly summary: boolean;
  /** next: explicitly restart a stage after the session confirms its delegate stopped. */
  readonly restart: boolean;
  /** ticket advance: the final message to validate instead of the stored report. */
  readonly reportFile: string | null;
  readonly fresh: boolean;
  readonly report: string | null;
  /** ticket advance: the role's transcript (JSONL), where the harness reports the stage's model and cost. */
  readonly transcript: string | null;
  /** ticket answer: the role whose stage runs next; "" when --back had no role. */
  readonly back: string | null;
  /** ticket close: the ticket whose work made the closed one redundant. */
  readonly supersededBy: string | null;
  /** ticket close: the committed decision or commit that resolved it. */
  readonly resolvedBy: string | null;
  /** init: compare the installed role prompts with this version's, and replace them with --yes. */
  readonly updateRoles: boolean;
  /** init: opt in to project-local background agent edits. */
  readonly acceptEdits: boolean;
  readonly yes: boolean;
  /** upgrade: permit replacing a newer project CLI with an older source. */
  readonly force: boolean;
  /** ticket new: validate and gate, but save nothing. */
  readonly dryRun: boolean;
  /** gaps: skip running the tests. */
  readonly noTests: boolean;
  readonly version: boolean;
  readonly help: boolean;
  readonly errors: readonly string[];
}

export const COMMANDS = new Set(['build', 'lint', 'show', 'find', 'impact', 'split', 'reserve', 'gate', 'queue', 'plan', 'stats', 'next', 'ticket', 'worktree', 'merge', 'land', 'gaps', 'confirm', 'brief', 'check-report', 'test', 'hook', 'init', 'upgrade', 'detect', 'config', 'bypass', 'verify-history', 'migrate']);

type Option = readonly [kind: 'switch' | 'value' | 'back' | 'depth' | 'files', ...commands: string[]];

// An empty command list means global. CLI-003/R4 accepts --depth everywhere but reads it only on impact.
const OPTIONS = new Map<string, Option>([
  ['--root', ['value']],
  ['--tickets', ['value']],
  ['--format', ['value']],
  ['--help', ['switch']],
  ['-h', ['switch']],
  ['--version', ['switch']],
  ['-v', ['switch']],
  ['--depth', ['depth']],
  ['--base', ['value', 'lint', 'brief', 'verify-history']],
  ['--into', ['value', 'split']],
  ['--files', ['files', 'lint']],
  ['--ci', ['switch', 'lint', 'find']], // CLI-001/S10: find accepts and ignores it.
  ['--name', ['value', 'init', 'init --update-roles']],
  ['--stack', ['value', 'init']],
  ['--accept-edits', ['switch', 'init']],
  ['--update-roles', ['switch', 'init --update-roles']],
  ['--yes', ['switch', 'init --update-roles']],
  ['--force', ['switch', 'config set', 'upgrade']],
  ['--local', ['switch', 'config set']],
  ['--from', ['value', 'upgrade']],
  ['--query', ['value', 'brief']],
  ['--stdin', ['switch', 'brief']],
  ['--harness', ['value', 'next']],
  ['--start', ['switch', 'next']],
  ['--summary', ['switch', 'next']],
  ['--restart', ['switch', 'next']],
  ['--dry-run', ['switch', 'ticket new']],
  ['--report-file', ['value', 'ticket advance', 'check-report']],
  ['--fresh', ['switch', 'check-report', 'ticket advance']], // PIP-066: advance accepts and ignores it.
  ['--report', ['value', 'ticket advance']],
  ['--transcript', ['value', 'ticket advance']],
  ['--back', ['back', 'ticket answer']],
  ['--resolved-by', ['value', 'ticket close']],
  ['--superseded-by', ['value', 'ticket close']],
  ['--since', ['value', 'stats', 'verify-history']],
  ['--before', ['value', 'ticket archive']],
  ['--all-done', ['switch', 'ticket archive']],
  ['--write', ['switch', 'migrate tickets']],
  ['--status', ['switch', 'bypass', 'merge']],
  ['--cancel', ['switch', 'bypass']],
  ['--approve', ['switch', 'bypass']],
  // Legacy: accepted on `spec bypass "<reason>"` as a no-op that confers no authority (INS-025/R3).
  ['--approved-by-person', ['switch', 'bypass']],
  ['--no-tests', ['switch', 'gaps']],
]);

const startsOption = (word: string | undefined): boolean => word === '-h' || word?.startsWith('--') === true;

export function parseArgs(argv: readonly string[]): Args {
  const positionals: string[] = [];
  const seen: { word: string; commands: readonly string[]; error: string | null }[] = [];
  const values = new Map<string, string>();
  const switches = new Set<string>();
  const files: string[] = [];
  let back: string | null = null;
  let depthValue: string | undefined;
  let depthGiven = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    const eq = a.indexOf('=');
    const [flag, inline] = a.startsWith('--') && eq > 0 ? [a.slice(0, eq), a.slice(eq + 1)] : [a, null];
    const option = OPTIONS.get(flag);
    if (!option) {
      if (a.startsWith('--')) seen.push({ word: a, commands: [], error: `unknown option ${a}` });
      else positionals.push(a);
      continue;
    }
    const [kind, ...commands] = option;
    let error: string | null = null;
    if (kind === 'value') {
      const next = argv[i + 1];
      const closeReason = flag === '--superseded-by' || flag === '--resolved-by';
      const v = inline ?? (startsOption(next) || (closeReason && next?.startsWith('-')) ? undefined : next);
      if (inline === null && v !== undefined) i++;
      if (v === undefined || ((closeReason || flag === '--report-file') && v === '')) error = `${flag} needs a value`;
      else if ((closeReason || flag === '--into') && values.has(flag)) error = `${flag} may only be given once`;
      else values.set(flag, v);
    } else if (kind === 'back') {
      // A missing role is a usage error of `ticket answer`, reported there with its own usage line.
      const next = argv[i + 1];
      back = inline ?? (next !== undefined && !startsOption(next) ? argv[++i] ?? '' : '');
    } else if (kind === 'depth') {
      const next = argv[i + 1];
      depthValue = inline ?? (next !== undefined && !startsOption(next) ? argv[++i] : undefined);
      depthGiven = true;
    } else if (kind === 'files') {
      if (inline !== null) files.push(...inline.split(',').filter((s) => s !== ''));
      while (inline === null && i + 1 < argv.length && !startsOption(argv[i + 1])) files.push(argv[++i] ?? '');
    } else switches.add(flag);
    seen.push({ word: a, commands, error });
  }
  const command = positionals[0] ?? null;
  const updateRoles = switches.has('--update-roles');
  const scope = command === 'ticket' || command === 'config' || command === 'migrate' ? `${command} ${positionals[1] ?? ''}`
    : command === 'init' && updateRoles ? 'init --update-roles' : command;
  const errors: string[] = [];
  for (const { word, commands, error } of seen) {
    // An unregistered command should still be diagnosed as an unknown command.
    if (command !== null && COMMANDS.has(command) && scope !== null && commands.length > 0 && !commands.includes(scope)) {
      errors.push(`unknown option ${word}`);
    } else if (error !== null) errors.push(error);
  }
  const fmt = values.get('--format') ?? 'text';
  if (fmt !== 'text' && fmt !== 'json') errors.push(`--format is text or json, not ${fmt}`);
  let depth: number | null = null;
  if (depthGiven && positionals[0] === 'impact') {
    if (depthValue === undefined) errors.push('--depth needs a value');
    else {
      depth = Number(depthValue);
      if (!Number.isInteger(depth) || depth < 1) errors.push('--depth is a whole number of 1 or more');
    }
  }
  return {
    command,
    positionals: positionals.slice(1),
    root: values.get('--root') ?? null,
    tickets: values.get('--tickets') ?? null,
    format: fmt === 'json' ? 'json' : 'text',
    into: values.get('--into') ?? null,
    files,
    ci: switches.has('--ci'),
    depth,
    base: values.get('--base') ?? null,
    name: values.get('--name') ?? null,
    stack: values.get('--stack') ?? null,
    local: switches.has('--local'),
    from: values.get('--from') ?? null,
    since: values.get('--since') ?? null,
    before: values.get('--before') ?? null,
    allDone: switches.has('--all-done'),
    write: switches.has('--write'),
    bypassStatus: switches.has('--status'),
    bypassCancel: switches.has('--cancel'),
    bypassApprove: switches.has('--approve'),
    query: values.get('--query') ?? null,
    harness: values.get('--harness') ?? null,
    start: switches.has('--start'),
    summary: switches.has('--summary'),
    restart: switches.has('--restart'),
    reportFile: values.get('--report-file') ?? null,
    fresh: switches.has('--fresh'),
    report: values.get('--report') ?? null,
    transcript: values.get('--transcript') ?? null,
    supersededBy: values.get('--superseded-by') ?? null,
    resolvedBy: values.get('--resolved-by') ?? null,
    back,
    updateRoles,
    acceptEdits: switches.has('--accept-edits'),
    yes: switches.has('--yes'),
    force: switches.has('--force'),
    stdin: switches.has('--stdin'),
    dryRun: switches.has('--dry-run'),
    noTests: switches.has('--no-tests'),
    version: switches.has('--version') || switches.has('-v'),
    help: switches.has('--help') || switches.has('-h'),
    errors,
  };
}

export const SPLIT_COMMAND = 'spec split <feature> <scenario or rule IDs...> --into <new feature title>';
export const RESERVE_COMMAND = 'spec reserve <scope>';
export const CLOSE_COMMAND = 'spec ticket close <TICKET> (--superseded-by <ID> | --resolved-by <ADR-ID | commit>)';

export const USAGE = `usage: spec <command> [options]

commands:
  detect [--format json]             inspect the current repository (no spec needed)
  init <repo> --name <project> [--stack <stack>] [--accept-edits]  install spec into a repo
  config set <key> <value> [--local] [--force] update project config without reformatting it
  init <repo> --update-roles [--yes]  diff the installed role prompts against this version's
  upgrade [<repo>] [--from <dir>] [--force]  update the project's pinned .spec/bin CLI
  build                               write index.md and _generated/graph.json
  lint [--files <paths>] [--ci] [--base <ref>]  validate the spec and every ticket
  show <ID>                           one unit as stored, plus its backlinks
  find <words>                        search IDs, titles and glossary terms
  impact <ID|TICKET> [--depth n]      reach of a change
  ${RESERVE_COMMAND.slice('spec '.length).padEnd(36)}reserve a spec ID for this ticket branch
  ${SPLIT_COMMAND.slice('spec '.length)}  split scenarios and rules into a new feature
  gate <TICKET>                       ready check for one ticket
  brief <role> [<ID>] [--base <ref>]  the brief for one role and one ticket or unit
  check-report <role> <TICKET> [--report-file <path>] [--fresh] validate a finished stage (report on stdin or in the file; --fresh runs the tests again)
  test [<scenario ID|TICKET>...]      run the project's tests; one line per test
  queue                               tickets grouped as ready, waiting, blocked, in progress
  plan [<TICKET>...]                  which tickets can run in parallel now, and what waits for what
  stats [<TICKET>...] [--since <date>] stages against the minimum, blocks, reopens, refusals, answers, review rounds, finding classes and time per ticket; stages, time and cost per role
  next [<TICKET>] [--start|--restart] [--summary] [--harness <name>] prepare, list or restart a stage for the main session to delegate
  ticket new [<file.json>] [--dry-run] create a ticket with the next free ID (JSON from the file or stdin), and gate it
  ticket start <TICKET> <role>        begin a stage
  ticket advance <TICKET> [--report-file <path>|--report -] record a stage
  ticket answer <TICKET> <Q> <text>   answer one of a ticket's questions
  ticket combine <INTO> <FROM>...     fold open tickets into one; each FROM keeps its file, marked absorbed
  ${CLOSE_COMMAND.slice('spec '.length)} retire a ticket without deleting work
  worktree add|remove <TICKET>        a ticket's own git worktree; worktree list
  merge <TICKET>...                   merge done tickets when the merged result passes
  merge --status                     show the running merge, if any
  land <TICKET> [<TICKET>...]         gate and publish a batch under an approved bypass
  bypass "<reason>" | --approve | --status | --cancel open, approve, inspect or cancel a one-commit bypass
  verify-history [--since <ref>] [--base <ref>] check first-parent base history trailers
  gaps [--no-tests]                   drafts, open questions, modules without features, contracts no feature uses, scenarios without a test, tests for no scenario and code pointers not found: what /spec-init asks about
  confirm <ID>...                     a drafted unit, checked by a person, becomes ordinary spec
  hook <harness> <event>              harness adapter entry
  hook git <pre-commit|pre-merge-commit|commit-msg> Git hook entry point

options:
  --stack <name>       init defaults: flutter, dart, node, python, go, rust, other
  --accept-edits       init: set personal .claude/settings.local.json permissions.defaultMode to acceptEdits
  --local              config set: save the delegation model in ignored config.local.json
  --force              config set: allow an unknown harness; upgrade: allow downgrades
  --root <dir>         spec root (else SPEC_ROOT, launcher location, or nearest spec/config.json)
  --tickets <dir>      ticket store (else config.json tickets.dir)
  --format text|json   output format (default text)
  --harness <name>     delegation model key (else detected from the session)
  --start              start every ticket listed by spec next
  --summary            list safe work without task or brief text
  --restart            restart a stage when the session confirms no subagent is still running
  --report-file <path> ticket advance, check-report: read a subagent final message from a file
  --report -           ticket advance: read a subagent final message from stdin
  --superseded-by <ID> ticket close: the ticket whose work made it redundant
  --resolved-by <ADR-ID | commit> ticket close: the base-branch decision or commit that resolved it
  -h, --help           print the usage
  -v, --version        print the version
`;

// Help advertises new forms without changing the UsageError footer.
export const HELP_USAGE = USAGE
  .replace('  worktree add|remove', '  ticket archive [--before <date>|--all-done] move closed tickets to the archive\n  migrate tickets [--write]           preview or apply the format-3 ticket migration\n  worktree add|remove')
  .replace('one unit as stored, plus its backlinks', 'one unit as stored with backlinks, or a ticket summary')
  .replace('spec root (else SPEC_ROOT,', 'spec, repository or worktree root (else SPEC_ROOT,');

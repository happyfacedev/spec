---
id: CLI-001
title: Run a command, or print the usage
module: cli
status: active
provides: [cli.Run]
decisions: [ADR-001]
invariants: [INV-029]
questions:
  - id: Q1
    kind: preference
    text: The usage text lists `--version` but not `-v`, `--help` or `-h`, which the CLI accepts. Should the options section list them?
    default: Leave the usage text as it is.
    cites: []
    answer: 'Change requested in review (2026-10-29): List all three in the options section. Filed as a proposal; until it lands, the spec states today''s behaviour.'
    raised_by: null
  - id: Q2
    kind: preference
    text: A word starting with a single dash, such as `-x`, is taken as a command or a positional argument, so `spec -x` says "unknown command -x" rather than "unknown option -x". Should single-dash words other than `-v` and `-h` be refused as unknown options?
    default: Keep taking them as positional words.
    cites: []
    answer: 'Keep today''s behaviour (decided in review, 2026-10-29).'
    raised_by: null
---
## Intent
Every `spec` invocation starts the same way: the first word that is not an option names the command, and the options may sit anywhere on the line. With no command, or with `--help`, the CLI prints its usage and succeeds, so a person can always find out what it takes. A word that names no command is refused with the usage, before anything else is looked at.

## Behaviour
### S1: No command prints the usage
Given no spec root can be found
When the developer runs `spec` with no arguments through cli.Run
Then cli.CommandResult.exitCode is 0, cli.CommandResult.stderr is empty, and cli.CommandResult.stdout is exactly the usage text (R1):
```text
usage: spec <command> [options]

commands:
  detect [--format json]             inspect the current repository (no spec needed)
  init <repo> --name <project> [--stack <stack>] [--accept-edits]  install spec into a repo
  config set <key> <value> [--local] [--force] update project config without reformatting it
  init <repo> --update-roles [--yes]  diff the installed role prompts against this version's
  upgrade [<repo>] [--from <dir>] [--force]  update the project's pinned .spec/bin CLI
  build                               write index.md and _generated/graph.json
  lint [--files <paths>] [--ci] [--base <ref>]  validate the spec and every ticket
  show <ID>                           one unit as stored with backlinks, or a ticket summary
  find <words>                        search IDs, titles and glossary terms
  impact <ID|TICKET> [--depth n]      reach of a change
  reserve <scope>                     reserve a spec ID for this ticket branch
  split <feature> <scenario or rule IDs...> --into <new feature title>  split scenarios and rules into a new feature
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
  ticket close <TICKET> (--superseded-by <ID> | --resolved-by <ADR-ID | commit>) retire a ticket without deleting work
  ticket archive [--before <date>|--all-done] move closed tickets to the archive
  migrate tickets [--write]           preview or apply the format-3 ticket migration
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
  --root <dir>         spec, repository or worktree root (else SPEC_ROOT, launcher location, or nearest spec/config.json)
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
```

### S2: --help prints the usage and runs no command
Given the chat-mini fixture spec is the spec root
When the developer runs `spec --help lint`, giving cli.Options.help, through cli.Run
Then cli.CommandResult.stdout is exactly the usage text of S1 and cli.CommandResult.exitCode is 0 (R1)
And no lint finding is printed

### S3: -h is the same as --help
Given no spec root can be found
When the developer runs `spec -h` through cli.Run
Then cli.CommandResult.stdout is exactly the usage text of S1 and cli.CommandResult.exitCode is 0 (R1)

### S4: Help wins over a bad option
Given no spec root can be found
When the developer runs `spec --help --bogus` through cli.Run
Then cli.CommandResult.stdout is exactly the usage text of S1 and cli.CommandResult.exitCode is 0 (R1)

### S5: Options alone print the usage
Given no spec root can be found
When the developer runs `spec --format xml` through cli.Run
Then cli.CommandResult.stdout is exactly the usage text of S1 and cli.CommandResult.exitCode is 0 (R1)
And cli.CommandResult.stderr is empty

### S6: An unknown command is refused with the usage
Given no spec root can be found
When the developer runs `spec nope` through cli.Run
Then the command fails with cli.UnknownCommand
And cli.CommandResult.stderr is "unknown command nope", an empty line, then the usage text of S1
And cli.CommandResult.stdout is empty and cli.CommandResult.exitCode is 2 (R3)

### S7: An unknown command is refused before the root is looked for
Given no folder /nonexistent exists
When the developer runs `spec nope --root /nonexistent` through cli.Run
Then the command fails with cli.UnknownCommand
And cli.CommandResult.stderr starts with "unknown command nope" and does not hold "spec root" (R3)

### S8: A single-dash word is taken as the command
Given no spec root can be found
When the developer runs `spec -x` through cli.Run
Then the command fails with cli.UnknownCommand
And cli.CommandResult.stderr starts with "unknown command -x" and cli.CommandResult.exitCode is 2

### S9: Options may come before the command
Given the chat-mini fixture spec is at fixtures/chat-mini/spec
When the developer runs `spec --root fixtures/chat-mini/spec find fallback` through cli.Run
Then cli.CommandResult.stdout is the same as for `spec find fallback --root fixtures/chat-mini/spec` (R2)
And cli.CommandResult.exitCode is 0

### S10: An option the command does not use is ignored
Given the chat-mini fixture spec is the spec root
When the developer runs `spec find fallback --ci` through cli.Run
Then cli.CommandResult.stdout is the same as for `spec find fallback` and cli.CommandResult.exitCode is 0 (R2)

### S11: init runs without a spec root
Given no spec root can be found
When the developer runs `spec init` with no other arguments through cli.Run
Then the command fails with cli.UsageError, and cli.CommandResult.stderr starts with "usage: spec init <repo> --name <project>"
And cli.CommandResult.stderr does not hold "no spec root"

### S12: A report-file advance does not read stdin
Given TASK-101 has a running stage, `<report>` is a finished stage report, and stdin remains open
When the developer runs `spec ticket advance TASK-101 --report-file <report>` through cli.Run
Then cli.CommandResult returns without waiting for stdin to close and processes `<report>` (R4)

### S13: Brief without --stdin does not read stdin
Given a valid project spec and stdin remains open
When the developer runs `spec brief implementer TASK-101` through cli.Run
Then cli.CommandResult returns without waiting for stdin to close and prints the brief (R4)

### S14: Next does not read stdin
Given a valid project spec and stdin remains open
When the developer runs `spec next --summary --format json` through cli.Run
Then cli.CommandResult returns without waiting for stdin to close and prints the summary (R4)

### S15: Lint does not read stdin
Given a valid project spec and stdin remains open
When the developer runs `spec lint --ci` through cli.Run
Then cli.CommandResult returns without waiting for stdin to close and reports the lint result (R4)

### S16: A report-file check does not read stdin
Given TASK-101 has a running stage, `<report>` is a finished stage report, and stdin remains open
When the developer runs `spec check-report implementer TASK-101 --report-file <report>` through cli.Run
Then cli.CommandResult returns without waiting for stdin to close and checks `<report>` (R4)
And without `--report-file`, the same command reads the report from stdin (R4)

### S17: An unknown ticket subcommand prints only ticket usage
Given the CLI has a spec root
When the developer runs `spec ticket show PROP-180` through cli.Run
Then the command fails with cli.UnknownTicketCommand, with the first stderr line `unknown ticket command "show"; did you mean "spec show PROP-180"?` (R5)
And after a blank line stderr prints the ticket usage below once and no top-level usage; stdout is empty and the exit code is 2:
```text
usage: spec ticket new < ticket.json | spec ticket start <TICKET> <role> | spec ticket advance <TICKET> [--report-file <path>|--report -] | spec ticket answer <TICKET> <Q> <answer> | spec ticket combine <INTO> <FROM>... | spec ticket close <TICKET> (--superseded-by <ID> | --resolved-by <ADR-ID | commit>)
```
And for `spec ticket strt PROP-180 reviewer --format json` the first stderr line is `unknown ticket command "strt"; did you mean "spec ticket start PROP-180 reviewer"?` and the rest of the result is the same (R5)
And with an explicit nonexistent `--root /nonexistent`, or with no spec root to find, the same invocations still give the same result (R5)

### S18: Git commands from verify-history inherit neither handover value
Given a project with a pinned CLI and a plugin launcher that can hand commands to it
When a caller starts the pinned CLI as a process to run `spec verify-history` with cli.Run.SPEC_CLI_DELEGATED and cli.Run.SPEC_PLUGIN_VERSION set in its incoming environment
Then the Git processes the pinned CLI starts for `verify-history` receive neither variable (R6, INV-029)
And those Git processes receive neither variable when the plugin launcher starts the pinned CLI for the same command (R6, INV-029)

### S19: Overlapping session-start calls keep their own plugin versions
Given a project whose pinned CLI returns main Claude Code session-start context that contains no plugin upgrade hint
And two distinct plain major.minor.patch versions newer than the pinned CLI's version
When one direct `spec hook claude-code session-start` process is waiting for its input with cli.Run.SPEC_PLUGIN_VERSION set to the first version and a second such process completes with cli.Run.SPEC_PLUGIN_VERSION set to the other
Then each invocation's cli.CommandResult.stdout retains the session context and adds exactly one line with the hint from INS-014/S9, using its own incoming plugin version and the pinned CLI's version (R6, R7, INV-029)

### S20: Only the exact guard value prevents a repeat handover
Given the plugin launcher has a project with a resolvable spec root and a pinned CLI
When the caller runs `spec hook claude-code session-start` through cli.Run with cli.Run.SPEC_CLI_DELEGATED set to `1`
Then the plugin launcher handles the command itself without handing it to the pinned CLI (INS-014/R2, INV-029)
And with the variable unset, empty, `01` or `true`, the same launcher hands the command to the pinned CLI with the guard set to `1` (INS-014/R2)

### S21: Version, detect, init and upgrade stay with the plugin launcher
Given the plugin launcher has a project with a resolvable spec root and a pinned CLI
When the caller invokes the plugin launcher for `spec --version`, `spec detect --format json`, `spec init` or `spec upgrade` with cli.Run.SPEC_CLI_DELEGATED unset
Then the plugin launcher handles each invocation itself without handing the command to the pinned CLI (INS-014/R2)
And `--version` reports the plugin's own version
And `detect --format json` returns the plugin CLI's cli.Detection result as JSON, including when setup calls the plugin launcher as in INS-014/S7

### S22: Missing or non-newer versions leave session-start context as it was
Given the pinned CLI's `spec hook claude-code session-start` produces context with cli.Run.SPEC_PLUGIN_VERSION unset
When the caller starts the pinned CLI for the same hook with cli.Run.SPEC_PLUGIN_VERSION empty, with an uncomparable value such as a `v`-prefixed version, or with a plain version whose numeric parts are equal to or older than the pinned CLI's
Then it returns the same context and adds no plugin upgrade hint (R7)

### S23: The version cannot add a hint outside session-start context
Given cli.Run.SPEC_PLUGIN_VERSION names a version newer than the pinned CLI
When the pinned CLI runs `spec hook claude-code before-edit` or `spec verify-history` through cli.Run
Then cli.CommandResult has the same stdout, stderr and exit code as when cli.Run.SPEC_PLUGIN_VERSION is unset (R7)
And a `spec hook claude-code session-start` that is silent for a subagent still has empty stdout (R7)

### S24: The plugin replaces an existing session-start upgrade hint in place
Given the project's pinned CLI reports a version older than the plugin's
And the pinned CLI's Claude Code session-start JSON contains context lines before and after a single upgrade hint that names a different plugin version
When the plugin hands `spec hook claude-code session-start` to the pinned CLI through cli.Run
Then the returned `hookSpecificOutput.additionalContext` has exactly one upgrade hint, in the same position, with the wording from INS-014/S9 and the plugin's own version and the pinned CLI's reported version (R7)
And the preceding and following context lines are unchanged (R7)

### S25: Git hook subprocesses receive neither handover value
Given the CLI's incoming environment includes cli.Run.SPEC_CLI_DELEGATED and cli.Run.SPEC_PLUGIN_VERSION and selects a temporary Git index for the checkout
When `spec hook git pre-commit`, `spec hook git pre-merge-commit` or `spec hook git commit-msg <message-file>` runs through cli.Run
Then every Git subprocess the hook starts receives neither handover variable (R6, INV-029)
And Git operations on the checkout's index use the temporary index (INS-015/R4)

## Rules
- R1: With `--help`, `-h`, or no command, the CLI prints the usage on stdout and exits 0, whatever else the line holds. Only `--version` wins over it.
- R2: The first word that is not an option is the command, wherever the options sit; options a command does not use are accepted and ignored.
- R3: A word that names no command is refused with exit 2 before the spec root is looked for.
- R4: cli.Run reads stdin only for `hook`, `brief --stdin`, `ticket new` without a file argument, and `check-report` or `ticket advance` without `--report-file`; every other command returns without waiting for stdin to close.
- R5: Refuse an unknown `spec ticket` subcommand with cli.UnknownTicketCommand before looking for the spec root. Suggest `spec show` for exactly "show"; otherwise suggest the supported ticket subcommand with the fewest single-character insertions, deletions or substitutions, comparing case as given and breaking ties by alphabetical subcommand name. Append any remaining positional words in order, separated by spaces. Print one diagnostic line with the unknown word and the suggested invocation as JSON-quoted strings, then a blank line and the ticket usage once; never run the suggestion.
- R6: On process startup, the CLI saves its incoming environment for that invocation and removes cli.Run.SPEC_CLI_DELEGATED and cli.Run.SPEC_PLUGIN_VERSION from its process environment. Programs that inherit that process environment and Git subprocesses from `spec hook git` receive neither value. Git hooks use the Git environment for their own checkout (INS-015/R4). For a command handover, the plugin explicitly supplies both values to the pinned CLI (INS-014/R2).
- R7: The receiving CLI considers cli.Run.SPEC_PLUGIN_VERSION for the `spec hook claude-code session-start` upgrade hint only when the whole value meets CLI-010/R1. Compare the numeric major, minor and patch in that order, ignoring the prerelease suffix for comparison. A newer version adds the hint from INS-014/S9 to the hook's `hookSpecificOutput.additionalContext` string, using the complete accepted version. An absent, empty, malformed, equal or older value leaves the output unchanged. On a plugin handover of this hook, a plugin that finds an older pinned CLI uses its own version and the reported pinned version for the hint. In either case, append the hint when none is present, or replace the first existing plugin upgrade hint line in place. Other commands and hook output without a context string are unchanged.
## Out of scope
- What each command does with its own arguments: the module that owns the command
- `spec init` itself: install

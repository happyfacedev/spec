---
id: CLI-010
title: Validate the session-start hint version
module: cli
status: active
invariants: [INV-029]
---
## Intent
The session-start upgrade hint uses a caller-supplied version only when the entire value has the version format.

## Behaviour
### S1: A line break in a caller version leaves session-start output unchanged
Given a project whose main Claude Code session-start returns context with cli.Run.SPEC_PLUGIN_VERSION unset
When the caller invokes the pinned CLI directly through cli.Run for `spec hook claude-code session-start` with cli.Run.SPEC_PLUGIN_VERSION set to a newer major.minor.patch followed by a line feed, alone or with text after it
Then cli.CommandResult.stdout, cli.CommandResult.stderr and cli.CommandResult.exitCode match the invocation with the variable unset (R1, CLI-001/R7, INV-029)

### S2: Trailing text after a caller version leaves session-start output unchanged
Given a project whose main Claude Code session-start returns context with cli.Run.SPEC_PLUGIN_VERSION unset
When the caller invokes the pinned CLI directly through cli.Run for `spec hook claude-code session-start` with cli.Run.SPEC_PLUGIN_VERSION set to a newer major.minor.patch followed immediately by letters without a hyphen, or to a newer prerelease version followed by `!`
Then cli.CommandResult.stdout, cli.CommandResult.stderr and cli.CommandResult.exitCode match the invocation with the variable unset (R1, CLI-001/R7, INV-029)

### S3: Whitespace in a caller version leaves session-start output unchanged
Given a project whose main Claude Code session-start returns context with cli.Run.SPEC_PLUGIN_VERSION unset
When the caller invokes the pinned CLI directly through cli.Run for `spec hook claude-code session-start` with cli.Run.SPEC_PLUGIN_VERSION set to an otherwise valid newer version with a leading space, a trailing space or a tab within its prerelease suffix
Then cli.CommandResult.stdout, cli.CommandResult.stderr and cli.CommandResult.exitCode match the invocation with the variable unset (R1, CLI-001/R7, INV-029)

### S4: A newer prerelease version adds a single upgrade hint
Given the pinned CLI's main Claude Code session-start context contains no plugin upgrade hint
When the caller invokes the pinned CLI directly through cli.Run for `spec hook claude-code session-start` with cli.Run.SPEC_PLUGIN_VERSION set to a newer major.minor.patch with the prerelease suffix `-rc.1`
Then cli.CommandResult.stdout retains the context and appends exactly one line with the hint from INS-014/S9, including the complete prerelease version (R1, CLI-001/R7, INV-029)

## Rules
- R1: A cli.Run.SPEC_PLUGIN_VERSION value qualifies for the upgrade hint when it consists entirely of three nonempty groups of ASCII decimal digits separated by dots, optionally followed by a hyphen and a prerelease suffix. The suffix consists of one or more nonempty identifiers separated by dots, using only ASCII letters, digits and hyphens.

## Out of scope
- Plugin handover and the launcher-supplied version: INS-014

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
When the caller invokes the pinned CLI directly through cli.Run for `spec hook claude-code session-start` with cli.Run.SPEC_PLUGIN_VERSION set to a newer major.minor.patch followed by a line feed, a carriage return, a Unicode line separator (U+2028) or a Unicode paragraph separator (U+2029), alone or with text after it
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

### S5: Overlong or prose-like caller versions leave session-start output unchanged
Given a project whose pinned CLI has version `1.2.3` and whose main Claude Code session-start returns context with cli.Run.SPEC_PLUGIN_VERSION unset
When the caller invokes the pinned CLI directly through cli.Run for `spec hook claude-code session-start` with cli.Run.SPEC_PLUGIN_VERSION set to `10000.0.0`, `9999.9999.9999-alpha.10000` or `9.9.9-early-preview`
Then cli.CommandResult.stdout, cli.CommandResult.stderr and cli.CommandResult.exitCode match the invocation with the variable unset (R1, CLI-001/R7, INV-029)

## Rules
- R1: A cli.Run.SPEC_PLUGIN_VERSION value qualifies for the upgrade hint when it is at most 25 characters long and consists entirely of three groups of one to four ASCII decimal digits separated by dots, optionally followed by a hyphen and a prerelease suffix. The suffix is either one to four ASCII decimal digits or one of `alpha`, `beta` and `rc`, with an optional dot and one to four ASCII decimal digits after the name.

## Out of scope
- Plugin handover and the launcher-supplied version: INS-014

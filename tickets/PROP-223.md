---
id: PROP-223
type: proposal
title: Specify the environment variables the plugin launcher and the pinned CLI use to hand over a command
status: open
stage: null
touches: [CLI-001, INS-014]
violates: []
depends_on: []
changed: [CLI-001, CLI-001/R6, CLI-001/R7, CLI-001/S18, CLI-001/S19, CLI-001/S20, CLI-001/S21, CLI-001/S22, CLI-001/S23, CLI-001/S24, INS-014, INS-014/R2, INS-014/S8, INS-014/S9, INS-014/S11, INV-027, cli.Run, cli.Run.SPEC_CLI_DELEGATED, cli.Run.SPEC_PLUGIN_VERSION]
questions:
  - id: Q1
    kind: blocker
    text: 'The all-stage model check rejects the completed report because models/_generated/surface.json is stale after documenting the two variables. The check requires a regenerated index, but format.Config.specGlobs does not include that path and PIP-005/S2 restricts this stage to spec files. Resolve the generation and stage-scope conflict before retrying. Its changes are kept in git stash "PROP-223 spec-writer: blocked"; the next spec-writer stage gets them back.'
    default: null
    cites: [cli.Run.SPEC_CLI_DELEGATED, cli.Run.SPEC_PLUGIN_VERSION, CLI-001/R6, CLI-001/R7, INS-014/R2, INS-014/S8, INS-014/S9, format.Config.specGlobs, PIP-005/S2]
    answer: "Resolved on main by 93a8dfdc: generated indexes (surface, unowned exports, model impact) are no longer committed or checked for staleness; the surface baseline models/completeness/known-unspecified.json is now in specGlobs, so remove the entries your spec now names; the impact index is computed when needed. Rerun the stage checks; nothing generated needs refreshing."
    raised_by: spec-writer
---
Specify behaviour the code already has and no rule states, so the spec is complete. Change no code. Each item below is current behaviour; write it as rules and scenarios in the owning feature (or a new feature where none fits), and keep each scenario true of today's code.

Feature CLI-001 (run a command), with INS-014 (package as a Claude Code plugin):
- [K1] `SPEC_CLI_DELEGATED` (src/cli/run.ts:115). When the plugin's launcher hands a project command to the project's pinned `.spec/bin/spec`, it starts that CLI with `SPEC_CLI_DELEGATED=1` in its environment; a CLI that sees exactly `1` does not hand the command over again. On start the CLI takes a copy of its environment and removes the two variables of this item from the process's own environment, so programs it starts do not inherit them. INS-014/R2 says a delegated invocation 'sets a recursion guard' and INS-014/S11 says a non-plugin launcher keeps its own CLI, but no rule names the variable, its value or who sets it. Name them, and state the other conditions of the same test: no handover for `--version`, `init` or `upgrade`, and only from the plugin's launcher.
- [K1] `SPEC_PLUGIN_VERSION` (src/cli/run.ts:377). The plugin's launcher sets it, with `SPEC_CLI_DELEGATED`, to its own version when it hands a command to the pinned CLI. Only `spec hook claude-code session-start` reads it: when it is set and newer than the project CLI's version the hook output gets one more context line (`appendPluginUpgradeHint`, src/cli/run.ts:202). INS-014/S9 states the hint but not the variable, nor that nothing is added when it is unset or not newer. Check the wording too: S9 says the line is 'spec plugin <new> is newer than this project's <old>: run .spec/bin/spec upgrade', while the code writes 'spec plugin <new> is newer than this project's <old>: edit/commit/history enforcement needs upgrade; run .spec/bin/spec upgrade'. If the scenario is not true of today's code, write today's line and say so in the report.

If an item turns out to be wrong behaviour rather than unstated behaviour, do not specify it: report it as a finding.

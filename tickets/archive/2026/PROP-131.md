---
id: PROP-131
type: proposal
title: Each stage takes the first available model and effort from an ordered list
status: done
stage: null
touches: [FMT-015, INS-001, format.Config.delegation, PIP-017, CLI-007, CLI-008, INS-008, INS-014, INS-020, cli.Next.model, cli.Next.missingModels, cli.Detection.missingModels]
violates: []
depends_on: []
changed: [CLI-001/S1, CLI-007/R18, CLI-007/R19, CLI-007/S21, CLI-007/S22, CLI-007/S23, CLI-007/S24, CLI-008/R4, CLI-008/R5, CLI-008/R9, CLI-008/R13, CLI-008/S1, CLI-008/S7, CLI-008/S12, CLI-008/S39, FMT-015/R3, FMT-015/R7, FMT-015/R8, FMT-015/R9, FMT-015/S12, FMT-015/S13, FMT-015/S14, INS-008/R2, INS-008/S5, INS-008/S6, INS-008/S7, INS-014/R6, INS-014/R17, INS-014/S23, INS-014/S38, INS-020/R1, INS-020/R14, INS-020/R19, INS-020/S16, INS-020/S25, INS-020/S26, INV-017, INV-019, INV-020, PIP-017/R8, PIP-017/S10, cli.ConfigSet, cli.ConfigSet.key, cli.ConfigSet.local, cli.ConfigWrite, cli.ConfigWrite.value, cli.Detection, cli.Detection.models, cli.Next, cli.Next.effort, cli.Next.skipped, cli.NextSummary, cli.NextSummary.action, cli.RoleModel, cli.RoleModel.effort, cli.RoleModel.model, cli.RoleModel.role, cli.RoleModel.skipped, cli.SkippedModel, cli.SkippedModel.model, cli.SkippedModel.reason, format.Config, format.Config.delegation, format.Effort, format.LocalConfig, format.LocalConfig.delegation, format.LocalConfig.unavailableModels, format.ModelChoice, format.ModelChoice.effort, format.ModelChoice.model, install.AgentToolInput, install.AgentToolInput.effort]
questions:
  - id: Q1
    kind: preference
    text: What happens when no model in a role's list is available?
    default: The stage does not start; the person is told which models were tried and why each was skipped
    cites: [CLI-007]
    answer: null
    raised_by: null
  - id: Q2
    kind: preference
    text: What happens when a model that looked available is refused at launch?
    default: The stage is offered again with the next model in its list, and the skipped model and reason are reported; nothing is recorded as the role's report
    cites: [CLI-007]
    answer: null
    raised_by: null
  - id: Q3
    kind: preference
    text: Is a model on another provider's CLI allowed to run a stage from a Claude Code session?
    default: Yes, through that provider's installed and logged-in CLI in the ticket worktree, with the same task, role file scope and report checks; this narrows X139, which removed headless dispatch
    cites: [PIP-017]
    answer: "No, for now: a stage in a Claude Code session uses only Claude models (person, 2026-11-23). Claude-only lists: spec-writer opus medium; spec-review sonnet high; tester sonnet high, then haiku high; implementer opus medium, then haiku high; reviewer sonnet high. Codex and Copilot come back later."
    raised_by: null
---
People on one project have different providers. The person wants one ordered list of models per stage, shared by the project, and the first one available on this machine chosen automatically, shown at session start and used when a stage starts. Nobody is asked while some listed model is available.

The person's lists (2026-11-23), best first, model then reasoning effort:
- spec-writer: opus medium
- spec-review: gpt-6.1-sol high; sonnet 5.5 high
- tester: sonnet 5.5 high; gpt-6.1-sol high; haiku 5.5 high
- implementer: opus medium; gpt-6.1-sol high; haiku 5.5 high
- reviewer: gpt-6.1-sol high; sonnet 5.5 high
These are the defaults spec proposes at setup; a project may change them, and a person may override them locally. A project's existing single-model delegation setting keeps working and means a list of one.

A command reports, per role, the chosen model and effort and why earlier ones were skipped; session-start shows the same result briefly to the main session. The check sends no model request and is bounded in time; a failed or slow check never blocks a session. No credential is read into output.

Checked on 2026-11-23: codex-cli 0.162.0 has `codex debug models` (help: renders the raw model catalog as JSON); its local model cache lists gpt-6.1-sol with effort high; `codex login status` reports login. Claude Code 2.1.312 has `claude auth status`, but no model listing was found, so an alias there is only known to be usable when launched. Per https://code.claude.com/docs/en/sub-agents.md the Agent tool's model takes only the aliases sonnet, opus, haiku, fable, not a version, and effort can be passed per call from v2.1.292. So sonnet 5.5 and haiku 5.5 are requested as the sonnet and haiku aliases, and the version that ran is recorded when the harness reports it. Not checked: whether a PreToolUse hook may set effort through updatedInput, and whether a listed Codex model is always usable on the account. Verify before depending on either.

Copilot is not installed on the machine this was written on, so its model listing and login check are unverified: out of scope here, and a follow-up.

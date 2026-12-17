---
id: INS-007
title: Run a harness hook
module: install
status: active
provides: [install.Hook]
retired: [S5, S6, S7, S8, S9, S10]
questions:
  - id: Q1
    kind: preference
    text: "An unknown harness or event exits 2, which Claude Code treats as blocking (for PreToolUse it refuses the tool call), while unreadable input exits 1 so the session goes on. Should a misconfigured hook also exit 1?"
    default: Keep exit 2 for an unknown harness or event, as now
    cites: [INS-007/S1, INS-007/S2]
    answer: 'Decided in review (2026-10-29): exit 1 with a message, so the session goes on.'
    raised_by: null
---
## Intent
Claude Code runs `spec hook claude-code <event>` at the seven active points install.HookEvent names, with the event's payload as JSON on stdin. The entry checks the harness and the event, reads the payload, and hands it to the point that handles it. A hook without a resolvable spec root is silent and succeeds because the user-wide plugin runs in every repository.

## Behaviour
### S1: Another harness is refused
Given a repository with spec installed
When Claude Code runs `spec hook other session-start` through install.Hook
Then the command fails with install.UnknownHarness, stderr starting "unknown harness other; supported: claude-code"
And it exits 1 (R1)

### S2: An unknown event is refused
Given a repository with spec installed
When Claude Code runs `spec hook claude-code nope` through install.Hook
Then the command fails with install.UnknownHookEvent, stderr starting "unknown hook event nope; events: session-start, before-edit, after-edit, before-agent, before-handback, subagent-start, subagent-stop"
And it exits 1 (R1)

### S3: A missing event is refused
Given a repository with spec installed
When Claude Code runs `spec hook claude-code` through install.Hook
Then the command fails with install.UnknownHookEvent, stderr starting "unknown hook event (none); events:"
And it exits 1 (R1)

### S4: Input that is not JSON
Given a repository with spec installed
When Claude Code runs `spec hook claude-code after-edit` through install.Hook with "nope" on stdin
Then the command fails with install.HookInputNotJson: stderr "spec hook: the hook input is not JSON" and stdout empty
And it exits 1 (R1)

### S11: No resolvable spec root is silent
Given no spec/config.json exists above cwd, --root and SPEC_ROOT are unset, and the launcher has no older skill pointer
When Claude Code runs `spec hook claude-code session-start` through install.Hook with "{}" on stdin
Then stdout and stderr are empty
And it exits 0 (R1)

### S12: An invalid old skill pointer is silent for hooks
Given the old skill.json pointer is not valid JSON and no explicit spec root is given
When Claude Code runs `spec hook claude-code session-start` through install.Hook with "{}" on stdin
Then stdout and stderr are empty
And it exits 0 (R1)

### S13: Removed hook events are silent no-ops
Given a repository with spec installed
When Claude Code runs `spec hook claude-code before-delegate` or `before-finish` through install.Hook with "nope" on stdin
Then stdout and stderr are empty
And it exits 0 (R1)

### S14: Git hooks call the CLI entry
Given spec's Git hooks are installed or integrated as in INS-015/R10
When Git invokes pre-commit, pre-merge-commit or commit-msg
Then the hook calls the pinned CLI as `spec hook git pre-commit`, `spec hook git pre-merge-commit` or `spec hook git commit-msg <message-file>`, respectively (R2)
And a direct call with the same checkout and arguments performs the same check (R2)

### S15: An incorrect Git hook command line is refused
Given a resolvable spec root
When the user runs `spec hook git`, `spec hook git post-commit`, `spec hook git commit-msg`, `spec hook git pre-commit extra` or `spec hook git pre-merge-commit extra`
Then it reports cli.UsageError with the first line "usage: spec hook git <pre-commit|pre-merge-commit|commit-msg> [<message-file>]" and exits 2 (R2)

### S16: A Git hook returns its commit check
Given commit enforcement is on and the base branch stages "spec/core/overview.md" as its only changed path, with no pending merge, valid token or active bypass
When `spec hook git pre-commit` or `spec hook git pre-merge-commit` runs
Then stdout is empty, the hook exits 1 and stderr is 'spec refused this base-branch commit: governed paths are staged (spec/core/overview.md). Work through a ticket, or ask the person whether to open a bypass (`.spec/bin/spec bypass "<reason>"`).' (R2, INS-015/R14)
But when the same staged path is on a ticket branch, or only an ungoverned path is staged on the base in the absence of a pending merge, the hook exits 0 with empty stdout and stderr (R2, INS-015/R14)

### S17: Commit-msg writes the message file supplied by Git
Given a ticket branch has its ticket recorded in HEAD and stages a governed change
When `spec hook git commit-msg <message-file>` runs with a relative path from the hook's working directory or an absolute path
Then it appends `Spec-Ticket: <ID>` to the supplied message file unless that footer line is already present, and exits 0 with empty stdout and stderr (R2)
And on the base branch with a valid staged bypass record it adds the matching `Spec-Bypass: <ID>` footer line instead (R2, INS-015/R7)
And on the base branch when a staged bypass record fails its scope check, it leaves the message unchanged and exits 1 with the record refusal on stderr (R2, INS-015/R7)

## Rules
- R1: An unknown harness, an unknown or missing active event, or an unreadable active-hook payload exits 1 with its message on stderr; removed `before-delegate` and `before-finish` events are silent no-ops. A hook with no resolvable spec root exits 0 with empty stdout and stderr.
- R2: With a resolvable spec root, `spec hook git` accepts `pre-commit` and `pre-merge-commit` without positionals after the hook name, and `commit-msg` with a message-file argument. A missing or unrecognized hook name, a missing message file argument or extra arguments to either staged check give the usage error of S15. The staged checks use the paths Git is about to commit (INS-015/R4, INS-016/R9), and check pending pull history as in INS-016/R11. Commit-msg uses the supplied path, relative to the invocation directory if needed, and checks its footer when adding a ticket or bypass trailer. A successful check is silent and exits 0. An enforcement refusal exits 1, with empty stdout and its reason on stderr.

## Out of scope
- What each point does: INS-008, INS-010, INS-015, INS-016 and INS-020

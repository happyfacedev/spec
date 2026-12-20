---
id: TKT-013
title: Retire a running ticket or one resolved outside the pipeline
module: tickets
status: active
decisions: [ADR-081, ADR-085]
writes: [tickets.Ticket.status, tickets.Ticket.stage, tickets.Ticket.absorbed_into, tickets.Ticket.resolved_by]
invariants: [INV-012]
---
## Intent
A person can retire work as soon as it is redundant or its outcome has been settled by a base-branch decision or commit. This does not pretend a stage finished, stop a delegate, or discard work.

## Behaviour
### S1: Supersede a stage that spec next started
Given "spec next PROP-205" started a tester stage in "/work/app.worktrees/PROP-205", no subagent was launched, and "PROP-063" is done
And "PROP-205" is open in its committed base copy, and its worktree has a staged edit, an unstaged edit to a tracked file, and a new unignored file
When the person runs "spec ticket close PROP-205 --superseded-by PROP-063" on the base branch through tickets.TicketClose
Then cli.CommandResult.exitCode is 0, cli.CommandResult.stdout begins "PROP-205 absorbed into PROP-063 (closed; nothing was removed)", and cli.CommandResult.stderr has the line "a subagent may still be running tester in /work/app.worktrees/PROP-205" (R2, R4)
And the three edits are in a new stash named "spec: PROP-205 closed", no longer in the staged or unstaged changes of the worktree, and stdout identifies the new stash by name, ref and abbreviated commit, in the kept-stash format of TKT-012/R12 (R2, INV-012)
And the worktree, branch tip, old stashes and every recorded stage are kept; no blocked question, history entry or stage commit was made (R2, INV-012)
And the ticket reads tickets.Ticket.status "absorbed", tickets.Ticket.absorbed_into "PROP-063" and tickets.Ticket.stage null from both trees (R2, TKT-012/R10)
And "spec verify-history" accepts the close as in TKT-012/S11 (TKT-012/R11)

### S2: Close while the delegate may still be writing
Given "PROP-205" has its tester stage running in "/work/app.worktrees/PROP-205", "PROP-063" is done, and there is a delegate that has not stopped, and its worktree has a new unignored file, a local edit to a generated file and a local edit to a ticket question
When the person runs "spec ticket close PROP-205 --superseded-by PROP-063 --format json" on the base branch through tickets.TicketClose
Then cli.CommandResult.exitCode is 0 and cli.CommandResult.stdout is a tickets.CloseResult with tickets.CloseResult.warning "a subagent may still be running tester in /work/app.worktrees/PROP-205" and a tickets.CloseResult.stashes entry whose tickets.KeptStash.name is "spec: PROP-205 closed" (R2, R4)
And the new file is in that stash, the excluded local edits stay in the worktree, and the delegate was not stopped (R2, INV-012)
And a file the delegate writes after the stash stays in the worktree and is not in the close commit (R2, INV-012)

### S3: Retire work settled by a committed decision
Given "PROP-212" is blocked and a bypass commit on the base branch recorded decision "ADR-042" and did the work described by the ticket
When the person runs "spec ticket close PROP-212 --resolved-by ADR-042" through tickets.TicketClose
Then cli.CommandResult.exitCode is 0, cli.CommandResult.stdout starts "PROP-212 resolved by ADR-042 (closed; nothing was removed)", and no subagent warning is printed (R4)
And the base file has tickets.Ticket.status "absorbed" and tickets.Ticket.resolved_by "ADR-042" with no absorbed_into, the stage, history, body and every other byte unchanged (TKT-012/R10, INV-012)
And the newest commit has subject "PROP-212: close as resolved by ADR-042", ends with trailer "Spec-Close: PROP-212", and holds only "tickets/PROP-212.md" (R3, INS-021/R1)
And "spec verify-history" accepts both the bypass and the close, and "spec lint" reports no finding for "tickets/PROP-212.md" (R3, R7, INS-021/R1)
And neither "spec queue" nor "spec plan PROP-212" lists "PROP-212", even if its branch has an older in-progress copy, and it does not add to the queue's done count (R5, TKT-010/R6, TKT-011/R1)

### S4: Resolve a clean running stage against a base commit
Given the person knows a commit on the base branch did the work of "PROP-205", and knows its unique abbreviated object ID
And "PROP-205" has a running tester stage with no stash-eligible work in its worktree and its base file has "status: in_progress" and "stage: tester   # current role"
When the person runs "spec ticket close PROP-205 --resolved-by <abbreviated object ID> --format json" through tickets.TicketClose
Then cli.CommandResult.exitCode is 0 and the ticket has tickets.Ticket.resolved_by set to the complete object ID and tickets.Ticket.stage null, with the line "stage: null   # current role" (R1, TKT-012/R10)
And cli.CommandResult.stdout is a tickets.CloseResult with tickets.CloseResult.resolvedBy equal to the complete object ID and no absorbedInto, the worktree and branch still named, a tickets.CloseResult.warning naming the running role and worktree, and no "spec: PROP-205 closed" entry in tickets.CloseResult.stashes (R2, R4)
And "spec gate PROP-205 --format json" through tickets.Gate reports one "absorbed" blocker whose tickets.GateBlocker.id is the complete commit object ID (R5)
And "spec verify-history" accepts the close commit (R3, INS-021/R1)
But when an approved bypass authorizes a batch landing under WSP-012, each candidate closure records the complete object ID of its captured tip, reachable from the candidate itself, and "spec lint" accepts the resolved ticket file (R1, R7, WSP-012/S1)

### S5: Refuse missing, conflicting or unverifiable close reasons
Given "PROP-205" has a running stage with uncommitted work, "PROP-063" is done, "ADR-042" exists only as an uncommitted decision and "ADR-043" exists only on a ticket branch
When the person runs "spec ticket close PROP-205" through tickets.TicketClose with neither reason option, with both reason options, with a reason option missing its value, or with "--resolved-by --all"
Then each invocation fails with cli.UsageError, exit code 2 and usage for the two alternatives, and changes no ticket, stage or stash (R1)
But with "spec ticket close PROP-205 --resolved-by <value>" through tickets.TicketClose where the value is "ADR-042", "ADR-043", an unknown decision ID, "main", "HEAD", an ambiguous prefix, a non-commit object's ID, the ID of a commit only on a different branch, or "--all" supplied as "--resolved-by=--all"
Then each invocation fails with tickets.CloseRefused, exit code 1 and cli.CommandResult.stderr identifying the value and why it is not a decision or a commit on the base branch, and changes no ticket, stage, stash or worktree (R1, INV-012)

### S6: Refuse without losing the running stage's work
Given "PROP-205" has a running tester stage with staged and unstaged edits and a new unignored file, and "PROP-063" is done
When the person runs "spec ticket close PROP-205 --superseded-by PROP-063" through tickets.TicketClose while its worktree cannot be verified, the stash lock stays held, or Git refuses to make the stash
Then it fails with tickets.CloseRefused, identifies the failure, and neither closes the ticket nor clears or records the stage; the worktree and its staged changes are as they were (R2, INV-012)
But when the stash succeeds and a Git hook refuses the close commit, the command fails with tickets.CommitRefused and stderr ends "nothing was saved; the worktree is as it was" (R6)
And it puts back the base file, restores the edits and the staged state, and removes only the stash made by this attempt; the stage is still running with no new history entry (R6, INV-012)

### S7: Closing overlaps a start, report or second close
Given "PROP-205" has a running stage with uncommitted work and "PROP-063" is a valid superseding ticket
When tickets.TicketClose holds the start lock of "PROP-205" after stashing and the main session submits its report through pipeline.AdvanceTicket
Then the advance that acquires that lock after the close commits fails with pipeline.NoStageRunning, exit code 1 and stderr "PROP-205 is closed; nothing recorded" (R6)
And it does not write to the worktree, including stashing or rebuilding generated files, or change any stash, branch, report refusal count or history (R6, INV-012)
And a report-file advance already waiting for a test turn when close takes the lock also fails with pipeline.NoStageRunning when it reacquires the lock after close (R6, PIP-053/R3)
And the hook recording paths likewise cannot write to the worktree or record the report (R6, INS-020/R6, INS-020/R9)
And another close, start or restart through "spec next PROP-205 --restart" cannot proceed while close holds the ticket, and a second close after it commits is refused as already absorbed (R6, TKT-012/R13)
But in a run where the worktree is clean after stashing, when "spec worktree remove PROP-205" through workspace.RemoveWorktree arrives while close still holds the start lock, removal waits and the worktree is still there until the close ends (R6, WSP-002/R2)
Then if close succeeds and releases the lock within 15 minutes, removal succeeds; the ticket is still absorbed, and its branch and close stash are kept (R6, WSP-002/R1, INV-012)
But if the start lock is still held after 15 minutes, removal exits 1 with stderr "PROP-205 is busy (start lock held); run spec worktree remove again" and changes nothing (R6, WSP-002/R2)
But while an advance or a removal holds the start lock, the close fails immediately with tickets.CloseRefused and the retry message of TKT-012/R13, before it stashes or clears anything; a new close uses the ticket state after that operation (R6, TKT-012/R13)

### S8: Resolved does not reopen the ticket or fulfil an unrelated dependency
Given "PROP-212" was closed through tickets.TicketClose with "resolved_by: ADR-042" and "TASK-930" depends on it
When the person runs "spec gate PROP-212" and "spec gate TASK-930" through tickets.Gate
Then the first gate has exactly one blocker of kind "absorbed", id "ADR-042", text "PROP-212 was closed as resolved by ADR-042"; a stage cannot start (R5, TKT-012/R4)
And the other gate has an "unresolved" blocker with id "PROP-212", text "depends_on PROP-212, which was closed as resolved by ADR-042: update depends_on" (R5)

### S9: Resolved does not replace a done or merged outcome
Given "PROP-206" is done but unmerged and "PROP-207" was completed and merged by "spec merge"
When the person runs "spec ticket close PROP-206 --resolved-by ADR-042" and "spec ticket close PROP-207 --resolved-by ADR-042" through tickets.TicketClose with "ADR-042" committed on the base branch
Then both fail with tickets.CloseRefused and exit code 1, reporting that the ticket is done and leaving every file, branch, worktree and stash unchanged (R1, TKT-012/R9, INV-012)

### S10: Only absorbed tickets carry a single close reason
Given tickets with both reason keys, a non-absorbed ticket with tickets.Ticket.resolved_by, and an absorbed ticket whose only reason is a malformed resolved_by value
When the person runs "spec lint"
Then lint.Report.findings has an L020 error for each offending ticket, naming the conflicting keys, the non-absorbed status, or the malformed resolution respectively (R7)
And a valid absorbed ticket with a resolution does not need absorbed_into (R7, TKT-001/R12)

### S11: The superseding ticket can change while a close is in progress
Given "PROP-205" and "PROP-206" are close candidates, neither is yet absorbed, and "PROP-063" is a valid superseding ticket for "PROP-206"
When a person attempts to close "PROP-205" into "PROP-206" through tickets.TicketClose while another close is retiring "PROP-206" into "PROP-063"
Then at most one close succeeds, and the refused close leaves its ticket and worktree unchanged, with no new stash (R6, TKT-012/R9, INV-012)

### S12: An alternate checkout layout does not change which work is kept
Given "release" is the configured base branch, the files store is in "work items" inside the repository, and an in-progress ticket's linked worktree has an absolute path containing spaces
When the person uses the installed launcher on "release" and calls tickets.TicketClose with the spec root given as a relative path, as its absolute path, or through a symlink to that same in-repository root
Then each invocation in an otherwise identical checkout closes the same ticket, reports its actual worktree and preserves its eligible edits from that worktree, not from the base checkout (R2, TKT-012/R11, TKT-012/R14, INV-012)
But running from a checkout on a different branch, or using a files-store path that resolves outside the repository, is refused and neither tree changes (TKT-012/R11, TKT-012/R14, INV-012)

### S13: Close a running ticket whose branch is not checked out
Given "ticket/PROP-205" holds the running tester stage of "PROP-205" and no worktree has that branch checked out
And "PROP-063" is done
When the person runs "spec ticket close PROP-205 --superseded-by PROP-063" through tickets.TicketClose
Then it closes the ticket, keeps the branch and creates no stash (R2, INV-012)
And stderr warns "a subagent may still be running tester on ticket/PROP-205 (no worktree)", or with "--format json" tickets.CloseResult.warning has that text and tickets.CloseResult.worktree is null (R4)

### S14: Do not close while a merge is running
Given "PROP-205" has a running tester stage with work to stash, and "PROP-063" is a valid superseding ticket
When a merge of a different ticket is running its tests under the repository merge lock and the person runs "spec ticket close PROP-205 --superseded-by PROP-063" through tickets.TicketClose
Then it fails with tickets.CloseRefused, exit code 1 and stderr "a merge is running; run the close again when it ends" (R6)
And the close changes neither the base tip nor the ticket, its worktree or its stashes (R6, INV-012)

### S15: A conflicting rollback never overwrites later work
Given a close has stashed the running stage's work and Git refuses its close commit
And the delegate has since written a conflicting edit
When the close attempts to restore its stash through tickets.TicketClose
Then it restores the base ticket file, does not overwrite the conflicting edit or drop the stash, and names the stash by object ID, telling the person to restore its work before advancing (R6, INV-012)
And an attempt to record the stage through pipeline.AdvanceTicket fails with pipeline.RecordFailed naming that stash and does not check or record the report (R6)

## Rules
- R1: Exactly one of `--superseded-by` and `--resolved-by` is required. Refuse invalid option combinations or missing arguments as usage errors. Check eligibility (TKT-012/R9, TKT-012/R11, TKT-012/R14) and the reason before making a stash or changing any state. A resolution is a decision unit by ID at the committed base tip, or a Git commit by full object ID or unambiguous abbreviated object ID reachable from that tip; record the decision ID or complete commit object ID, not an abbreviation or mutable ref. An option-shaped value as its own word (`--resolved-by --all`) is a usage error, exit 2; inline (`--resolved-by=--all`) it is a close refusal, exit 1. For a bypass-authorized landing, WSP-012/R3 supplies the closure checks and judges reachability against the candidate.
- R2: For either reason, first preserve a running stage's stash-eligible tracked and new unignored work under the repository stash lock with the same scope as PIP-008/R9's blocked-stage stash, with one exception: generated files stay untouched instead of being put back as HEAD has them. Use stash name "spec: <ID> closed"; do not stash when there are no eligible edits or no tree has the ticket branch checked out. If a checked-out worktree cannot be verified or the stash fails, do not close. The close ends the running stage without recording a stage, adding a question, changing its stage start record (PIP-025/R2) or stopping a delegate. Later writes stay in the worktree (INV-012).
- R3: A resolved close commits only the base ticket file, with subject "<ID>: close as resolved by <RESOLUTION>" and trailer "Spec-Close: <ID>". The installed hooks and history check apply INS-021/R1.
- R4: A resolved close starts text output with "<ID> resolved by <RESOLUTION> (closed; nothing was removed)" and uses the kept-work lines of TKT-012/R12. Either reason lists a new close stash like any kept stash, with its name, ref and abbreviated commit. Text stderr for a successful running close has the line "a subagent may still be running <role> in <worktree>", even with no stash or delegate. Where no tree has the branch checked out, use "a subagent may still be running <role> on <branch> (no worktree)". JSON carries that text as tickets.CloseResult.warning. Neither output includes the warning for a ticket with no running stage.
- R5: A resolved ticket is absorbed for live-state selection, queue, plan and stage eligibility. Its own gate, as well as gates and close advice that reach it through absorbed_into (TKT-012/R4, TKT-012/R9), say "closed as resolved by <resolution>", whether the resolution is a decision or a commit. It is not a done and merged dependency, and there is no replacement ticket; the caller must update the dependency.
- R6: Close holds the ticket's start lock (PIP-002/R7) from preflight through stash and commit or rollback; other closes, starts and restarts cannot proceed for that ticket meanwhile. The close refuses immediately if anything holds that lock, including advance, start, restart or removal (TKT-012/R13). Removal, unlike close, waits up to 15 minutes for the start lock before taking its worktree lock (WSP-002/R2). Advance, including advance through the hooks, takes that same lock before checking the live ticket or acting on a report, and holds it through recording and all worktree writes, with the report-file test-turn wait governed by PIP-053/R3. On a closed ticket it refuses without checking or consuming the report, stashing or rebuilding. Close also takes the repository merge lock (WSP-006/R7, WSP-011/R4) before changing anything and holds it through commit or rollback; it refuses immediately when a merge holds that lock. Recheck evidence and eligibility against the actual parent of the close commit. On failure after a stash, undo the close's edits and pop exactly its own stash, restoring the staged state. If Git cannot restore without overwriting later work, leave the stash and later work intact, report the stash object ID instead of claiming restoration. While a close stash for a still-running ticket remains, advance refuses to check or record a report and names the stash for recovery before the stage can advance.
- R7: Lint accepts resolved_by on an absorbed ticket in place of absorbed_into, never alongside it; resolved_by is invalid on any other status or when it is neither a decision ID nor a complete Git object ID. Legacy absorbed tickets still use absorbed_into and its existing lint rules (TKT-001/R12). Git ancestry and committed decision existence are checked at standalone close and its history verification (INS-021/R1), not by ticket schema lint. A bypass-authorized landing checks reachability against its candidate under WSP-012/R3. Use `--resolved-by` only once every checkout's pinned CLI supports it (as for the build lane in TKT-001/R14).

## Out of scope
- Stopping a delegate; the person decides when to close and what to do with later edits.
- Determining whether the cited decision or commit actually does the work; the person choosing the reason decides that.

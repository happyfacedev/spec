---
id: CLI-009
title: Report and resume stage waits
module: cli
status: active
decisions: [ADR-077]
invariants: [INV-017, INV-022]
---
## Intent
A session can tell why a stage has not started, resume a sync that needs a person and see a running stage's current delegate entry without starting it again. The recovery commands follow the official Git manuals for [global options](https://git-scm.com/docs/git#_options), [merge](https://git-scm.com/docs/git-merge#_options), [rebase](https://git-scm.com/docs/git-rebase#_options), [cherry-pick](https://git-scm.com/docs/git-cherry-pick#_options), [revert](https://git-scm.com/docs/git-revert#_options), [am](https://git-scm.com/docs/git-am#_options), [add](https://git-scm.com/docs/git-add#_options), [commit](https://git-scm.com/docs/git-commit#_options), [restore](https://git-scm.com/docs/git-restore#_options), [rm](https://git-scm.com/docs/git-rm), [diff](https://git-scm.com/docs/git-diff), and [revision names](https://git-scm.com/docs/gitrevisions).
## Behaviour
### S1: A dependency waits until its ticket is merged
Given "TASK-101" depends on "TASK-102" and "TASK-103"; the former is running and the latter is done but not merged
When the main session runs "spec next TASK-101 --format json"
Then cli.Next.action is "waiting", cli.Next.reason.kind is "depends_on", cli.Next.reason.tickets contains "TASK-102" and "TASK-103", and the exit code is 1 (R1)
And merging only "TASK-103" removes that ID from cli.Next.reason.tickets, not "TASK-102", and no stage of "TASK-101" starts (R1)
And with only dependency blockers, the text answer identifies "depends_on" and the tickets it waits on (R1)
And if the ticket is behind the base and touches a unit the base just added, the dependency wait still comes first, even if a sync would conflict or all supported models are unavailable. The branch stays at its pre-sync commit (R1, PIP-002/R1)
But when "TASK-101" also has an open blocker "Q3", cli.Next.reason.kind is "question" and the reason names both "TASK-101#Q3" and the remaining dependency (R1)

### S2: An overlap with an earlier ticket is a wait
Given "PROP-201" is running its tester stage in its own worktree with usable first-start evidence, and has a conflicting footprint with "PROP-202", which has not started and does not depend on it
When the main session runs "spec next PROP-202 --format json"
Then cli.Next.action is "waiting", cli.Next.reason.kind is "overlap", cli.Next.reason.tickets names "PROP-201", and cli.Next.blockers explains the overlap; no stage of "PROP-202" starts (R1, PIP-002/R2)
And the text answer identifies the same wait and ticket, and the Claude Code stage request denies delegation and names that conflicting ticket (R1, INS-020/R3)
But with a preflight blocker question, the answer is "question". With only an unlanded dependency it is "depends_on". With no preflight blocker and all of the role's supported models marked unavailable it is "models-unavailable". None starts a stage (R1)
And with no gate or model wait but with uncommitted changes and neither an in-progress Git operation nor unmerged paths, cli.Next.reason.kind is "question", not "overlap", and no stage starts; marking all models unavailable again takes precedence over those changes (R1)
And after those changes and model marks are cleared, overlap still takes precedence over a base sync that would conflict (R1)
And if the behind-base branch's only gate issue is a touches ID added on the base, overlap still wins. If all supported models are marked unavailable, "models-unavailable" wins. Neither attempt syncs (R1, PIP-002/R1)
But if "PROP-202" started before "PROP-201" and is ready for a later stage, the overlap does not hold it back when that stage changes no files or "PROP-201" runs a read-only stage; if both stages may change files, it still reports the "overlap" wait naming "PROP-201" (R1, PIP-002/R2)

### S3: The named ticket's branch supplies its spec
Given "PROP-201" finished its spec-writer stage and its ticket names a feature committed on "ticket/PROP-201", checked out in a worktree, that is absent from the base and another ticket's branch
When the session runs "spec next PROP-201 --format json" from the main checkout, from that other ticket's checkout, or with the named ticket's spec root supplied by a relative, absolute or symlinked "--root" path, in separate copies of the same state
Then it receives the next stage's delegate entry for the same absolute worktree and the new feature is resolved in the task, without changing the caller's checkout (R3)
And an equivalent Claude Code request for "spec:PROP-201" with a configured model also starts that stage and resolves the same feature (R3, INV-022)
But from the main checkout, standalone "spec gate PROP-201" still reports the missing feature; "spec next" with no ID, "--summary" or "--start" still omits the ticket when that feature is missing from the caller's spec (R3, CLI-007/R3, TKT-008/S1)

### S4: Branch gate failures use the ticket spec
Given a ticket still names a unit removed on its committed branch but active in the caller's checkout
When the main session runs "spec next PROP-201 --format json" from the caller's checkout
Then it waits with cli.Next.reason.kind "question" and cli.Next.blockers identifying the removed unit, even if a sync is needed and all models are unavailable. A draft also blocks before sync with its draft diagnostic (R1, R3, INV-022)
And a malformed or absorbed ticket on a behind-base branch reports its schema or absorption blocker before attempting any conflicting sync (R1, PIP-002/R1)
And when the checked-out branch already holds the base tip, any unresolved ID or scope gap also waits with "question" ahead of a models-unavailable wait (R1, R3)
But if the committed spec cannot be read in preflight, cli.Next.action is "error" with the failing spec named, no reason object, and nothing starts (R1, R3)
And if the spec is readable in preflight but becomes unreadable during the deferred gate after a clean sync, the same error exits 1 after returning the branch to its pre-sync commit under PIP-002/R6. There is no stage, question or delegation (R1, R3)
And the direct `spec ticket start` in the same post-sync case exits 1 with the failing spec named on stderr and the same undo (PIP-002/R6)

### S5: A running answer rebuilds the current entry without starting again
Given "TASK-101" has an "implementer" stage started by "spec next" with model "opus", and its worktree contains stage edits and it has a kept report
And the base moved so its current brief differs from the one at start, Git shows the ticket's worktree at a new path, and the local model selection has changed
When the session runs "spec next TASK-101 --format json" without "--restart" from the main checkout or the ticket worktree
Then cli.Next.action is "waiting", the exit code is 1, and cli.Next.reason has kind "running" and names "TASK-101" (R1, R2)
And cli.Next.ticket and cli.Next.role name "TASK-101" and "implementer", cli.Next.worktree and cli.Next.branch match Git, the brief in cli.Next.task is built for "implementer" from the ticket branch's committed spec, and cli.Next.advance is the command CLI-007/R14 gives for that same live state; text output gives the same current task and advance command (R2)
And cli.Next.model is "opus" from the stage start record, not the current model selection, and cli.Next.effort is null (R2, INV-017)
And the stage, start record, worktree, kept report and refusal count do not change; an open blocker question or a newly marked model does not replace the "running" reason, and a Claude Code request still denies a repeated delegation (R1, R2, INV-022)

### S6: Concurrent calls cannot delegate the same stage twice
Given "TASK-101" is ready to start
When a second "spec next TASK-101 --format json" runs while the first is starting it
Then only one call starts and returns a delegate action, and the other returns waiting with cli.Next.reason.kind "running" and names "TASK-101", without waiting for its per-ticket lock (R1, R2, PIP-002/R7)
And once the stage is running, recovery shows its rebuilt entry without starting it again (R2)

### S7: A direct start also has a rebuilt running entry
Given "TASK-101" has an in-progress "implementer" stage started directly by "spec ticket start TASK-101 implementer" and has no model recorded for that start
When the main session runs "spec next TASK-101 --format json"
Then cli.Next.action is "waiting" with cli.Next.reason.kind "running", cli.Next.ticket and cli.Next.role name "TASK-101" and "implementer", and cli.Next.worktree and cli.Next.branch match Git (R2)
And cli.Next.task uses the brief from "spec brief implementer TASK-101" and cli.Next.advance follows CLI-007/R14 on that same live state (R2)
And cli.Next.model is null (R2, INV-017)
And nothing starts or changes (R2, INV-022)

### S8: A restart's sync conflict gives the exact steps to resume in the right worktree
Given "TASK-101" has a running "implementer" stage that is not a merge stage, no subagent is running it, and its branch and "main" changed the same lines of "src/one.ts" and "src/two words.ts"
And its checkout is "/work/chat trees/TASK-101"
When the main session runs "spec next TASK-101 --restart --format json"
Then cli.Next.action is "waiting", cli.Next.reason.kind is "sync-conflict", cli.Next.reason.paths names both paths, and cli.Next.reason.worktree is "/work/chat trees/TASK-101" (R1, R4)
And cli.Next.reason.commands contains in order "git -C '/work/chat trees/TASK-101' merge --no-ff --no-commit 'refs/heads/main'", "git -C '/work/chat trees/TASK-101' --literal-pathspecs add -A -- 'src/one.ts' 'src/two words.ts'", "git -C '/work/chat trees/TASK-101' commit -m 'TASK-101: sync with main' -m 'Spec-Ticket: TASK-101'", and, in a pinned project, ".spec/bin/spec next TASK-101 --restart" (R4, INV-022)
And text output names the same paths and commands, says to resolve the conflicts before staging, and says to run the last command from the project root (R4)
And the automatic merge aborts, the branch stays at its previous commit, and no stage or question is created; tickets.Ticket.status and tickets.Ticket.stage are unchanged, and neither cli.Next.questions nor cli.NextReason.questions is present (R4, PIP-002/R6)
When a person runs the commands, resolving both conflicts before staging and then committing
Then the last command restarts the same stage on that merge commit if "main" has not moved, without a ticket answer or a second sync commit (R4)
But retrying before the merge starts simply tries the sync again; retrying during the manual merge returns "sync-conflict", lists the paths still unmerged and, once there are none, directs the person to commit; neither retry delegates nor disrupts a manual merge (R4)
And committing on another branch or merely copying the sync message and trailer does not let a start skip the normal Git sync check (R4, INV-022)
But an ambiguous renumbering after a clean sync merge also gives a "sync-conflict" wait, listing the files with ambiguous references rather than Git's unmerged paths (R1, PIP-035/S3)

### S9: Unknown tickets are errors, not waits
Given "TASK-999" does not exist
When the main session runs "spec next TASK-999 --format json" or "spec next TASK-999" in text
Then JSON returns cli.Next.action "error", cli.Next.blockers has the text "Unknown TASK-999.", and cli.Next.reason is absent; text reports "Unknown TASK-999." as a usage error (R1, CLI-007/R7)
And either call exits 2 and changes nothing (R1)

### S10: A wave starts a merge stage, and a restart takes a mixed conflict to a person
Given "TASK-101" is between stages with the conflicts in S8, "spec/index.md" conflicts too, and it and an unrelated ready ticket are both in the safe wave
When the session runs "spec next --start --format json"
Then both entries have action "delegate", the one for "TASK-101" being its merge stage, and the exit code is 0 (R1, R4, CLI-007/R3, PIP-060/R1)
When the same three paths instead conflict on the restart in S8
Then cli.Next.reason.paths lists all three conflicting paths, cli.NextReason.generatedPaths lists only "spec/index.md", and the final command restarts only "TASK-101" (R4, R5)
And the commands include "git -C '/work/chat trees/TASK-101' --literal-pathspecs restore --source='MERGE_HEAD' --staged --worktree -- 'spec/index.md'", then, after source resolution, ".spec/bin/spec --root '/work/chat trees/TASK-101/spec' build", and stage the rebuilt index before committing; the person does not merge the index by hand (R5, PIP-002/R6)
But when that file is the only conflict, the stage starts without a manual wait and its sync commit has the rebuilt index (PIP-002/R6)

### S11: The ticket branch can supply its spec even without a checkout
Given the committed branch in S3 still exists but its worktree has been removed
When the session runs "spec next PROP-201 --format json" from the main checkout
Then the branch's committed feature resolves, the stage starts in a worktree for the existing branch, and the task includes the feature (R3)
But when no ticket branch exists, the same request uses the selected project spec and waits on the missing feature, without creating a branch or worktree (R3, INV-022)
And for the ticket in PIP-002/S35 with its checkout removed, the behind-base branch is checked out before the deferred checks. If the base also includes "SET-002" in the ticket's touches, the request syncs and returns "delegate" with "SET-002" resolved (R1, R3)
But if the base adds the feature and the ticket still touches only the contract, the result is the scope wait in S23. The new worktree stays on the pre-sync tip of the ticket branch and no stage starts (R1, R3, PIP-002/R6)
And a direct start from the main checkout starts on the synced ticket branch when touches includes "SET-002". On the scope refusal it undoes the sync and keeps the ticket branch checked out, as in S27 (PIP-002/R6)
But when an unlanded dependency blocks that ticket, the dependency wait leaves it without a checkout and its branch is untouched (R1, PIP-002/R1)

### S12: A newer base tip still goes through the start checks
Given the person has committed the merge in S8 on the ticket branch, and "main" then adds a commit that touches a different source file
When the session runs "spec next TASK-101 --restart --format json"
Then the stage restarts only after the newer base tip is synced and the person's original merge is still in the ticket branch's history (R4, PIP-002/R6)
But if the newer base tip conflicts with that merge, the result is a new "sync-conflict" wait naming the new conflicting paths (R4)
And if the ticket now has an unrelated open blocker question, the answer is "question" and no sync or stage starts, whether or not the manual merge has been committed (R1, R4, INV-022)
And an existing sync blocker question raised by an older version's start remains a gate question; a clean manual merge does not silently answer it (R1, R4, INV-022)

### S13: Rebuild a running entry after a wave start
Given "spec next --start --format json" has started "TASK-101" in its "implementer" stage and an unrelated ticket, and the brief built from the committed ticket branch for "TASK-101" differs from its brief at the start
And the ticket worktree has an uncommitted spec edit that would change its working-copy brief
When a session requests "spec next TASK-101 --format json" while both stages are still running
Then cli.Next.action is "waiting" with cli.Next.reason.kind "running", cli.Next.ticket and cli.Next.role name "TASK-101" and "implementer", and cli.Next.worktree and cli.Next.branch match Git for "TASK-101", not for the other ticket (R2)
And the brief in cli.Next.task is built for "implementer" from the ticket branch's committed spec and does not include the uncommitted edit (R2)
And cli.Next.advance is the command CLI-007/R14 gives for that same live state, and cli.Next.model comes from the "TASK-101" stage start record (R2)
And neither stage is restarted or changed (R2, INV-022)

### S14: Sync recovery uses the launcher installed in a pointer-layout project
Given the mixed conflict on a restart in S10 occurs in a project with the old "skill.json" pointer and ".claude/skills/spec/scripts/spec", and without ".spec/bin/spec.cjs"
When the session requests "spec next TASK-101 --restart --format json"
Then cli.Next.reason.commands includes ".claude/skills/spec/scripts/spec --root '/work/chat trees/TASK-101/spec' build" and ends with ".claude/skills/spec/scripts/spec next TASK-101 --restart", both to run from the project root (R4, R5, PIP-017/S20)

### S15: Project-generated conflicts are not hand-merged in a mixed sync
Given the two source conflicts in S8, and "src/generated/assets.ts" also conflicts and format.Config.generated names it
When the session requests "spec next TASK-101 --restart --format json"
Then cli.Next.reason.paths lists all three paths and cli.NextReason.generatedPaths lists only "src/generated/assets.ts"; the commands take the generated path from the incoming base and never ask the person to edit it (R5, PIP-002/R6, WSP-009/R1)
And when format.GeneratedConfig.command is set, the instructions place it after the source resolution and any spec rebuild, run it from the ticket's project folder, and stage its generated outputs before committing; with no command, the base copy is committed (R5, WSP-009/R2)
But when the base deleted another configured generated path, "src/generated/old.ts", that the ticket branch modified, the recovery commands use "git -C '/work/chat trees/TASK-101' --literal-pathspecs rm -- 'src/generated/old.ts'" instead of restore, whether or not a rebuild command is configured (R5)
And any format.GeneratedConfig.command runs after the removal; if the rebuild recreates "src/generated/old.ts" from the merged sources, the rebuilt file is staged and committed, otherwise the deletion is committed (R5)
And a failed rebuild is not a resolution to commit (R5)

### S16: A refused restart resumes only as a restart
Given an in-progress "implementer" stage for "TASK-101" with edits including a new file set aside by an explicit restart whose sync conflicts with the base, and the session has confirmed that no subagent is running it
When the main session receives the restart's "sync-conflict" wait
Then the final command in cli.Next.reason.commands retains "--restart"; the running role and kept report have not changed, and there is no new question (R4, CLI-007/R10, CLI-007/R11)
When the person starts the manual merge in the ticket worktree and the session reruns the printed restart command with "--format json" before the merge is committed
Then cli.Next.action is "waiting", cli.Next.reason.kind is "sync-conflict" and cli.NextReason.paths lists exactly the paths still unmerged; with unmerged paths but no "MERGE_HEAD" the same wait lists those paths, and with all resolutions staged but "MERGE_HEAD" still present the wait has an empty path list (R1, R4)
And each retry leaves the worktree, index and "MERGE_HEAD" unchanged and adds no stash entry (R1, R4, CLI-007/R10)
When the person commits the manual merge and the session asks for "spec next TASK-101"
Then it still reports "running" without delegation; the printed restart command, run instead, restarts the role and restores its work if the stash applies cleanly (R2, R4)
But if the stashed edits conflict with the committed merge, the restart returns a "question" wait, the ticket is blocked with a new blocker question, nothing is delegated, and the entire stash, including its new file, is kept (R4, PIP-002/R5)

### S17: Sync commands preserve non-ASCII names and quote apostrophes
Given the source-only sync conflict in S8, but the conflicting path "src/two words.ts" is instead "src/owner's café.ts", and the base branch is "owner's-base"
When the session requests "spec next TASK-101 --restart --format json"
Then the merge command quotes the fully qualified base ref and the staging command quotes the literal path, escaping each apostrophe with the exact POSIX sequence in R4 (R4, INV-022)
And cli.NextReason.paths and the text answer name "src/owner's café.ts" without Git's display quoting or octal escapes, and a POSIX shell reads the printed path and ref each as one argument with the exact original name (R4, INV-022)

### S18: A running answer shows only a bounded model from the current start
Given "TASK-101" has a running "implementer" stage started by "spec next" with model "worker-model", and its stage start record names the running role and has "entries" equal to the ticket's history count
When the session runs "spec next TASK-101 --format json"
Then cli.Next.model is "worker-model" and the stage and its start record do not change (R2, INV-017)
But a model outside PIP-025/R3's bounds, or a record from an earlier start whose "entries" differs from the ticket's history count, gives null for cli.Next.model (R2, INV-017)

### S19: A fully staged manual merge prints commit then restart
Given the manual merge in S16 is in progress with all resolutions staged in a pinned project, with base branch "main" and ticket worktree "/work/owner's worktrees/TASK-101"
When the main session reruns ".spec/bin/spec next TASK-101 --restart" in text and JSON
Then cli.NextReason.commands is exactly `git -C '/work/owner'\''s worktrees/TASK-101' commit -m 'TASK-101: sync with main' -m 'Spec-Ticket: TASK-101'` followed by `.spec/bin/spec next TASK-101 --restart`, and the text wait prints the same commands in that order (R4, INV-022)

### S20: Restart waits for a stopped rebase, cherry-pick, revert or am
Given "TASK-101" has a running "implementer" stage in the pinned project with its worktree at "/work/owner's worktrees/TASK-101", and the main session has confirmed no subagent is running
And in separate cases a rebase using either Git backend, a cherry-pick, a revert or a `git am` has stopped on a conflict in "src/owner's café.ts" in that worktree
And the worktree also contains the stage's own uncommitted edit to "src/stage.ts"
When the main session runs ".spec/bin/spec next TASK-101 --restart" from the project root in text and JSON while the operation is stopped, with HEAD detached in the ticket worktree during either rebase
Then it exits 1 with cli.Next.action "waiting", cli.Next.reason.kind "sync-conflict", cli.NextReason.worktree naming that worktree, and cli.NextReason.paths listing the still-unmerged path without Git display quoting (R1, R4)
And cli.NextReason.commands is exactly `git -C '/work/owner'\''s worktrees/TASK-101' <operation> --continue`, `git -C '/work/owner'\''s worktrees/TASK-101' <operation> --abort`, then `.spec/bin/spec next TASK-101 --restart`, with `<operation>` set to `rebase`, `cherry-pick`, `revert` or `am` as applicable; the text wait prints the same commands in that order, with the first two as alternatives and the last to run from the project root (R4, INV-022)
And after the person stages the resolution but before continuing or aborting, a second restart gives the same wait and commands with cli.NextReason.paths empty (R1, R4)
And neither request stashes anything or changes the worktree, index, Git operation, running stage, stage start record or kept report, and neither delegates or creates a ticket question (R1, R4, CLI-007/R10, INV-022)
And a close from the base checkout or an advance recording a blocked report while the same operation is stopped names that operation and the same ticket worktree in its refusal and leaves the stage and work intact (R1, TKT-012/S20, PIP-008/S21)
But if Git fails when checking the worktree's operation state, the restart returns cli.Next.action "error", not a wait, and still stashes and starts nothing (R1, CLI-007/R10)

### S21: An ordinary next waits for the same stopped Git operations
Given "TASK-101" has no stage running and is otherwise ready for its next stage, with the worktree and separate stopped-operation cases in S20
When the main session runs ".spec/bin/spec next TASK-101" from the project root in text and JSON, before and after staging the resolution in each case
Then it exits 1 with cli.Next.action "waiting" and cli.Next.reason.kind "sync-conflict", not "question", and cli.NextReason.worktree and cli.NextReason.paths match the corresponding state in S20 (R1, R4)
And cli.NextReason.commands is exactly the continue and abort commands from S20 for that operation, in that order, followed by `.spec/bin/spec next TASK-101`; text prints the same alternatives and the plain retry (R4, INV-022)
And no stage starts or question is created, and the worktree, index, Git operation and stash are unchanged (R1, R4, INV-022)

### S22: A remove, a close or a recording advance holding the ticket's lock is busy, not running
Given "TASK-101" is open with no stage started or running, and "spec worktree remove TASK-101" holds its per-ticket start lock "/work/chat/.git/spec/start/TASK-101.lock" as process 4242
When the main session runs "spec next TASK-101 --format json"
Then cli.Next.action is "waiting", the exit code is 1, cli.Next.reason.kind is "busy" and cli.NextReason.tickets contains "TASK-101" (R1)
And cli.Next.blockers has the text "TASK-101 is busy: spec worktree remove (pid 4242) holds /work/chat/.git/spec/start/TASK-101.lock; try again once it ends", the text answer shows the kind and the same ticket, and a Claude Code stage request for "spec:TASK-101" is denied with that text and does not call the ticket running (R1, INS-020/R3)
And the call does not wait for the lock; no stage starts, no question is created, and tickets.Ticket.status and tickets.Ticket.stage are unchanged (R1, INV-022)
But when process 4242 holds the same lock for "spec ticket close TASK-101", the blocker text is "TASK-101 is busy: spec ticket close (pid 4242) holds /work/chat/.git/spec/start/TASK-101.lock; try again once it ends"; a start, a restart or a holder that names no command still gives "running" as in S6 (R1, R2, PIP-002/R7)
And when "spec ticket advance TASK-101" holds the lock and "TASK-101" is open or blocked, because the advance has already recorded its stage, the ordinary request and the entry in "spec next --start --format json" are each "waiting" with cli.Next.reason.kind "busy" and the text "TASK-101 is busy: spec ticket advance (pid 4242) holds /work/chat/.git/spec/start/TASK-101.lock; try again once it ends" (R1)
But while that advance holds the lock and "TASK-101" is still in progress, with its stage not yet recorded, the answer is "running" as in S6 (R1, R2)
And "spec next TASK-101 --restart --format json" while "TASK-101" has a running stage and a close holds the lock, and the entry for "TASK-101" in "spec next --start --format json" while a remove holds it, are each "waiting" with cli.Next.reason.kind "busy" and the same text, and nothing is stashed, started or recorded (R1, CLI-007/R3, CLI-007/R10)
But when "TASK-101" is done and merged while a remove or the advance that recorded its last stage holds the lock, "spec next TASK-101" gives its done answer, not "busy" (R1)

### S23: Next can repair a scope gap introduced on the base
Given the ticket, existing worktree and new feature in PIP-002/S35, with a model available for a Claude Code stage request
When the main session runs `spec next PROP-201 --format json` from the main checkout
Then cli.Next.action is "waiting", cli.Next.reason.kind is "question", and cli.Next.blockers contains the "scope_gap" with text "SET-002 writes settings.ApiKey: add SET-002 to touches in /work/chat trees/PROP-201/tickets/PROP-201.md" (R1, TKT-008/R5)
And no stage starts or new question is written, and the text output and an equivalent Claude Code stage request show the same blocker in separate runs from the same state (R1, INV-022)
When the developer adds "SET-002" to touches at the named path without committing and the session retries
Then `spec next PROP-201` in text or JSON, or the equivalent Claude Code stage request, starts the spec-writer in that worktree on the synced branch and the task includes "SET-002" (R1, R3, PIP-002/R6)
And the edit remains uncommitted. With the committed touches alone the same synced spec would still give the original scope gap (R3, TKT-008/R5)
But adding an ID absent from both branches instead leaves the ticket waiting with a blocker of kind "unresolved" for that ID, and no stage starts (R1, TKT-008/R1)

### S24: A sync conflict takes precedence over a stale scope refusal
Given the ticket in S23 already names "SET-002" in touches, has no open blocker question, and its branch and "main" have changed the same line of "src/app.ts"
When the session runs `spec next PROP-201 --format json`
Then cli.Next.action is "delegate" for the merge stage, whose pipeline.StageRecord.conflicts names only "src/app.ts" (R1, PIP-060/R1)
And the answer contains no scope or unresolved-unit blocker, no question is created, and the branch stays at its pre-sync commit with the merge in progress (R1, PIP-060/R1)
And with the direct-start conflict of PIP-002/S25, an ID in touches that only the base defines also leaves the sync conflict first, and the start is refused with that scenario's text (PIP-002/R1, PIP-002/R6)

### S25: A question introduced by sync holds admission
Given the ticket and clean sync in S23, with "SET-002" already in touches
And "SET-002" on the base has an open blocker question "Q1", absent from the ticket branch
When the session runs `spec next PROP-201 --format json`
Then cli.Next.action is "waiting" with cli.Next.reason.kind "question" and cli.NextReason.questions contains "SET-002#Q1" (R1, TKT-007/R2)
And no stage starts, no ticket question is created, and the branch returns to its pre-sync commit (R1, PIP-002/R6)

### S26: The base advances while start waits for admission
Given the ticket in S23 with "SET-002" already in touches and no gate blocker
When `spec next PROP-201 --format json` or `spec ticket start PROP-201 spec-writer` syncs and passes the gate, and another ticket lands on "main" before admission while the ticket branch stays at the sync commit in its worktree with no intervening edits
Then the branch lacks the new base tip and the command exits 1. Next returns cli.Next.action "error", no cli.Next.reason, and "main moved before admission; run it again" in cli.Next.blockers. Direct start writes that same diagnostic to stderr (R1, PIP-002/R6, PIP-002/R7)
And the ticket branch returns to its pre-sync commit, the new base tip remains on "main", and there is no running mark or delegation (PIP-002/R6, INV-022)
When the session retries from that state with no further base move or blocker
Then it syncs the new base tip and starts the spec-writer with exit 0. Next returns "delegate" and direct start reports "PROP-201: stage spec-writer on ticket/PROP-201" (R1, PIP-002/R6)

### S27: The checkout after a refused start
Given the ticket in PIP-002/S35 with no checkout of "ticket/PROP-201" and "main" checked out at "/work/chat"
When the developer runs `spec ticket start PROP-201 spec-writer` through pipeline.StartStage with the original touches
Then the scope gap refuses the start with pipeline.StageRefused and stderr includes "SET-002 writes settings.ApiKey: add SET-002 to touches in /work/chat/tickets/PROP-201.md". The tree stays on "ticket/PROP-201" at its pre-sync commit and no stage starts (PIP-002/R6, TKT-008/R5)
When the developer starts instead with "SET-002" already in touches and the base moves before admission as in S26
Then the sync is undone and the tree returns to "main". In a separate attempt where the base stays put and the repository-lock wait times out, the direct start also undoes the sync and returns to "main" (PIP-002/R6, PIP-002/R7)

## Rules
- R1: A single-ticket wait exits 1 and returns cli.Next.action "waiting" with cli.Next.reason; unknown tickets, unreadable specs and Git failures are errors, not waits. For an ordinary request, an already running or concurrently starting stage reports "running" first, and a ticket that is not done and whose per-ticket lock a remove or a close holds, or an advance holds once the ticket is no longer in progress, reports "busy" first (S22). Otherwise report the first wait reached: the pre-sync gate, then any review-round hold ("question"), then all supported models marked unavailable ("models-unavailable"), then an in-progress Git operation or unmerged paths as defined below ("sync-conflict"), then other human-action start blockers such as uncommitted changes ("question"), then an overlap ("overlap") only for a file-changing stage if a conflicting ticket is running a file-changing stage or an earlier-started conflicting ticket is running any stage (PIP-002/R2), then a conflict in a restart's automatic base sync or an ambiguous renumbering at sync ("sync-conflict"), then any deferred gate checks (PIP-002/R1). On any other start a sync conflict in a file that is not generated is no wait: it starts a merge stage (PIP-060/R1), unless PIP-060/R9 leaves it to a person ("sync-conflict"). The merge that a running merge stage holds is that stage's work, not a stopped operation, so its restart, the recording of its report and a close of its ticket follow PIP-060/R7 and PIP-060/R8. The same gate split applies to a named start, an equivalent Claude Code stage request, and explicit restart. An open blocker or external question found in the preflight still holds the start before sync. An unreadable spec during the deferred checks is an error after the guarded undo in PIP-002/R6. If the branch lacks the current base tip at admission, return an error with the retry diagnostic in PIP-002/R6. A gate wait is "depends_on" if it blocks only on unlanded dependencies, otherwise "question". For an ambiguous renumbering use the recovery and file paths from PIP-035/R2 instead of the Git-conflict recovery in R4. For a done ticket that cannot merge ahead of an earlier overlap, return "overlap" instead of the merge action, naming the earlier ticket in cli.Next.reason.tickets (PIP-027/R1, CLI-007/R5). If required first-start evidence is still missing or unreadable after the fallback in PIP-002/R2, report an error, not a wait. A gate wait includes all open question IDs and outstanding dependency IDs it found. A valid explicit restart is not a "running" lookup (CLI-007/R12). Its preflight gate runs before review rounds and models (CLI-007/R15, CLI-007/R18). For either request, check the ticket worktree's Git directory. A stopped am has `rebase-apply/applying`; a stopped rebase has `rebase-merge/` or `rebase-apply/` without `applying`. When rebase detaches the worktree's HEAD, use the branch Git records in `rebase-merge/head-name` or `rebase-apply/head-name` to identify the ticket's worktree ([Git's operation-state check](https://github.com/git/git/blob/v2.52.0/wt-status.c#L1611-L1634)). A stopped cherry-pick has `CHERRY_PICK_HEAD` and a stopped revert has `REVERT_HEAD`. These states count even with no unmerged paths, as does a manual merge with `MERGE_HEAD`; unmerged paths alone still count. Return the "sync-conflict" wait with the paths (R4) without stashing or changing the operation. Before a command sets aside a ticket's work in a stash, it must verify that the ticket's worktree has no stopped Git operation as defined above. This check applies at the point where work would be set aside, even if all conflicts are staged or the only edits are to generated files. Use the actual worktree Git identifies for the ticket, including during a detached rebase. If the worktree or its operation state cannot be verified, refuse with the reason. On a stopped operation, refuse before changing the worktree, index, Git operation or stash. A restart reports its existing sync-conflict wait (R4). Close and advance exit 1 with empty stdout in either output format. On stderr they name the operation and the absolute ticket worktree, then give `git -C <worktree> <operation> --continue` after resolving and staging any remaining conflicts, and `git -C <worktree> <operation> --abort` as the alternative, quoting the worktree as in R4. Retry the original command after the operation ends (PIP-008/S21, TKT-012/S20). Only if that check finds no operation or unmerged paths does a restart stash the stage's own uncommitted changes before the remaining start checks (CLI-007/R10). A gate refusal before sync leaves the worktree and stash untouched. A refusal after sync uses PIP-002/R6 and keeps saved stage work. An ordinary request that loses a start race for the same ticket returns "running" (R2). A busy per-ticket lock or a repository start-lock timeout also returns "waiting" with cli.Next.reason.kind "running" and the lock diagnostic in cli.Next.blockers (PIP-002/R7); do not delegate or invent a running stage. A per-ticket lock held by `spec worktree remove` (WSP-002/R2), `spec ticket close` (TKT-012/R13), or `spec ticket advance` once the ticket leaves "in_progress", gives cli.Next.reason.kind "busy" with cli.Next.reason.tickets naming the ticket. Its cli.Next.blockers text is "<ID> is busy: <command> (pid <n>) holds <path>; try again once it ends", with `<command>` "spec worktree remove", "spec ticket close" or "spec ticket advance", the absolute lock path and "?" for an unknown PID (S22). A lock held by an advance while the ticket is still in progress, an unnamed holder or any other holder gives "running" as in S6. This applies to an ordinary request, an explicit restart (CLI-007/R10), and a ticket's entry in a wave start (CLI-007/R3). A request that read the lock as free and then found a remove or close holding it answers "busy" for that holder. A done ticket keeps its terminal answer. The answer does not wait for the lock, starts nothing and changes no state. Retain the diagnostics. Wave mode only adds reasons to the existing waiting entries, including "question" for a per-entry preparation failure not otherwise classified (CLI-007/R3). Text shows the kind and who or what it waits on.
- R2: A request for a running stage rebuilds its delegate entry as a start would, without starting a stage, delegating or changing state. It uses the live ticket and role, the brief built for that role from the ticket branch's committed spec (R3), Git's current worktree and branch, and an advance command derived as CLI-007/R14 and PIP-017/R4 say. The restart task uses that same committed spec rule (CLI-007/R10). Neither task includes uncommitted spec work; the working-copy view of `spec brief` may differ while spec edits are uncommitted. It does not store a handoff file. The running answer shows the model from the stage start record (PIP-025/R2), not from current model selection. The record must name the live role and its "entries" must equal the ticket's history count; a different count means an earlier start. cli.Next.model is null if the record does not match or the model is missing or outside PIP-025/R3's bounds (INV-017). cli.Next.effort is always null on a running answer. The task is the current task and may differ from the one at start if the base moved. It is for information only: the main session never passes it to an Agent call while the stage's subagent may still be running (INV-022). Re-delegation is only through the restart in CLI-007/R10; this rule never authorizes a hand-written Agent call, even after a confirmed stop. If the entry cannot be rebuilt, including when Git no longer has the worktree, the wait names the running role when known and does not invent missing fields or create a worktree. A request that races a start obeys PIP-002/R7.
- R3: A named `spec next`, with or without `--restart`, and an equivalent Claude Code stage request use the ticket branch's committed spec for gate units, including status and scope. The ticket's own touches, questions and answers come from the live ticket file in its checkout, including uncommitted edits. With no checkout, read the live ticket available before checkout and use the existing branch's committed spec for the preflight in PIP-002/R1. With no ticket branch, the full initial gate uses the selected project spec. The deferred checks use the committed spec after checkout and any sync, and the live ticket there. An unreadable branch spec is an error. Standalone `spec gate <ID>` and the no-ID wave plan, including `--start` and `--summary`, keep using the selected spec root (TKT-008, CLI-007/R3). Wave starts still recheck selected tickets in their own worktrees (PIP-002/R1).
- R4: When the restart of a stage other than a merge stage meets a non-generated sync conflict, or any start meets one that PIP-060/R9 leaves to a person, `spec next` reads the conflicting paths NUL-separated from Git (`git diff --name-only --diff-filter=U -z`) before aborting its automatic merge. It creates no ticket question or new blocked state (PIP-002/R6). It gives every conflicting path without Git display quoting, the absolute ticket checkout, and the ordered commands to merge the fully qualified base branch ref without committing, stage the resolved literal paths after the person resolves the source conflicts, commit with the sync message and exactly one ticket trailer, and rerun the request from the project root using the installed launcher (PIP-017/R2). Quote every printed path and ref with POSIX single quotes, replacing an embedded apostrophe with `'\''`; a literal Git path is not a pattern. A retry from a clean checkout runs the usual stage-start checks and rechecks sync from Git ancestry; no special merge record or ticket answer is used. Existing questions from older starts still go through the gate as written. If a person's manual merge of the base is in progress, on a restart or any other start, the wait lists only paths still unmerged, does not issue a second merge command, and keeps the merge untouched, without starting a stage before commit. If the base branch advances, state and sync checks use its new tip. A restart's sync wait names the same `--restart` request to retry; the running role and kept report stay as they were (CLI-007/R10, CLI-007/R11). For a stopped rebase, cherry-pick, revert or am, list only the paths still unmerged, if any. Instead of the merge instructions, give `git -C <worktree> <operation> --continue` (after the person resolves and stages any conflicts), then `git -C <worktree> <operation> --abort` as the alternative, quoting the worktree as above. The final command retries the original request, with `--restart` only if it was a restart, after either alternative. After the person commits the manual merge, that restart restores the set-aside edits. If they do not apply cleanly, it blocks the ticket with a question and keeps the stash whole (PIP-002/R5), returning a "question" wait instead of a delegate entry.
- R5: On a mix of source and generated conflicts, the wait lists all conflicts in cli.NextReason.paths and only the generated conflicts in cli.NextReason.generatedPaths. The manual commands take the incoming base version for generated conflicts instead of asking the person to merge them; when the incoming base deleted a generated path, use `git rm -- <path>` with literal path handling whether or not a rebuild command is configured. After source resolution and the removals, rebuild the spec's outputs using the launcher in R4, then run format.GeneratedConfig.command in the ticket's project folder if a path it governs conflicted (PIP-002/R6, WSP-009/R2). The rebuild's output from the merged sources is authoritative, including any path it recreates. The commands stage only the resolved sources and sync-generated outputs, and direct the person not to commit if a rebuild fails. Generated-only conflicts still take the automatic path.

## Out of scope
- Which tickets overlap and which other waits the gate checks: tickets and pipeline
- The stage that resolves a clash with the base: PIP-060
- Deciding conflict resolutions or running the recovery commands for a person

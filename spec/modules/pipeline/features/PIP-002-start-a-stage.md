---
id: PIP-002
title: Start a stage on the ticket's branch
module: pipeline
status: active
writes: [tickets.Ticket.status, tickets.Ticket.stage]
provides: [pipeline.StartStage]
invariants: [INV-003]
decisions: [ADR-002, ADR-030, ADR-077, ADR-081, ADR-091]
questions:
  - id: Q1
    kind: preference
    text: "`spec ticket start` can be called by any session or harness; should it stay open to every caller?"
    default: Yes, any caller may start a stage, as the code does today
    cites: [PIP-002/S1]
    answer: 'Keep today''s behaviour (decided in review, 2026-10-29).'
    raised_by: null
  - id: Q2
    kind: preference
    text: After a third "changes" verdict, answering the stage-limit blocker passes the gate, but the history still holds three rounds, so every start is refused with "is blocked" and no command lets the ticket go on. How should a person resume such a ticket?
    default: As today, it stays refused until a person edits its history by hand
    cites: [PIP-002/S8, PIP-001/R3]
    answer: 'Change requested in review (2026-10-29): Answering the question grants one more review round. Filed as a proposal; until it lands, the spec states today''s behaviour.'
    raised_by: null
---
## Intent
A stage begins only when the ticket may start and the role is next in its pipeline. Starting checks the ticket, brings its branch up to the base and checks any deferred scope before admission. Admission marks the stage running for `check-report` and `ticket advance`, then restores the stage's saved work. A refusal after sync undoes the sync when safe and leaves saved stage work in its stash.
## Behaviour
### S1: Start the first stage of a new ticket
Given a git repository on "main" with no uncommitted changes, and a proposal "PROP-201" that the gate passes, with tickets.Ticket.status "open" and tickets.Ticket.stage null
When the developer runs `spec ticket start PROP-201 spec-writer --format json` through pipeline.StartStage
Then stdout is the pipeline.StageStarted {"ticket": "PROP-201", "branch": "ticket/PROP-201", "created": true, "stage": "spec-writer", "status": "in_progress"} and the exit code is 0
And the current branch is "ticket/PROP-201", created from "main"
And in the ticket file only tickets.Ticket.status changed, to "in_progress", and tickets.Ticket.stage, to "spec-writer"; the body is unchanged

### S2: Text output
Given the same repository and ticket as S1
When the developer runs `spec ticket start PROP-201 spec-writer` through pipeline.StartStage
Then stdout is "PROP-201: stage spec-writer on ticket/PROP-201 (created from main)"

### S3: Starting the running stage again changes nothing
Given "PROP-201" already has its "spec-writer" stage running on "ticket/PROP-201", which is checked out
When the developer runs `spec ticket start PROP-201 spec-writer --format json` through pipeline.StartStage
Then the exit code is 0 and pipeline.StageStarted.created is false (R1)

### S4: An existing branch is checked out, not created
Given the branch "ticket/BUG-301" exists from an earlier stage and the tree is on "main"
When the developer runs `spec ticket start BUG-301 implementer` through pipeline.StartStage
Then the current branch is "ticket/BUG-301" and stdout is "BUG-301: stage implementer on ticket/BUG-301"

### S5: The gate refuses the ticket
Given a ticket "PROP-206" with an unanswered blocker question, so the gate refuses it
When the developer runs `spec ticket start PROP-206 spec-writer` through pipeline.StartStage
Then it fails with pipeline.StageRefused and stderr "PROP-206 is not ready; spec gate PROP-206 lists the blockers. Nothing starts while a blocker is open." (R1)

### S6: A done ticket
Given a ticket "TASK-103" with tickets.Ticket.status "done"
When the developer runs `spec ticket start TASK-103 reviewer` through pipeline.StartStage
Then it fails with pipeline.StageRefused and stderr "TASK-103 is done"

### S7: A role out of order
Given a proposal "PROP-202" with an empty history
When the developer runs `spec ticket start PROP-202 implementer` through pipeline.StartStage
Then it fails with pipeline.StageRefused and stderr "the next stage of PROP-202 is spec-writer, not implementer" (R1)

### S8: Answering the review-round question grants one more round
Given a task whose reviewer has asked for changes 3 times, and whose one tickets.Question has `raised_by` "overseer" and text "the reviewer asked for changes 3 times; a person must decide. How should TASK-101 proceed?", has been answered, so the gate passes
When the developer runs `spec ticket start TASK-101 implementer --format json` through pipeline.StartStage
Then stdout is the pipeline.StageStarted {"ticket": "TASK-101", "branch": "ticket/TASK-101", "created": false, "stage": "implementer", "status": "in_progress"} and the exit code is 0 (R8)

### S29: Each further round needs its own answer
Given a task whose reviewer has asked for changes 4 times, and whose only answered blocker question with `raised_by` "overseer" about the review rounds is one, so the gate passes
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then it fails with pipeline.StageRefused and stderr "TASK-101 is blocked: the reviewer asked for changes 4 times; a person must decide" (R8)
And tickets.Ticket.status and tickets.Ticket.stage are as they were

### S9: An unknown role
Given any ticket "TASK-101"
When the developer runs `spec ticket start TASK-101 boss` through pipeline.StartStage
Then it fails with pipeline.UnknownRole: stderr "Unknown role boss. Roles: spec-writer, spec-review, tester, implementer, reviewer" and the exit code is 2

### S10: An unknown ticket
Given the tickets hold "TASK-101" and no "TASK-109"
When the developer runs `spec ticket start TASK-109 implementer` through pipeline.StartStage
Then it fails with tickets.UnknownTicket: stderr starts "Unknown TASK-109." followed by the closest ticket ID as "Did you mean <ID>?", and the exit code is 2

### S11: Wrong number of arguments
Given any spec
When the developer runs `spec ticket start TASK-101` through pipeline.StartStage
Then it fails with cli.UsageError: the first stderr line is the ticket usage line of CLI-001/S17 and the exit code is 2

### S12: Not a git repository
Given the project root is not a git repository
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then it fails with pipeline.StageRefused and stderr "<project root> is not a git repository"

### S13: The branch is checked out in another worktree
Given "ticket/TASK-101" is checked out in the workspace.Worktree.path "/work/chat.worktrees/TASK-101", not in this tree
When the developer runs `spec ticket start TASK-101 implementer` in the main tree through pipeline.StartStage
Then it fails with pipeline.StageRefused and stderr "ticket/TASK-101 is checked out in /work/chat.worktrees/TASK-101; run the stages of TASK-101 there" (R2)

### S14: Another ticket's stage is running in this tree
Given this tree is on "ticket/PROP-201", whose "spec-writer" stage is running
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then it fails with pipeline.StageRefused and stderr "PROP-201 has its spec-writer stage running in this tree; wait for it to finish and run spec ticket advance PROP-201 first, or give TASK-101 its own worktree (spec worktree add TASK-101)" (R2)

### S15: A conflicting running ticket gives a note, not a refusal
Given "PROP-201" is running tester in its own worktree after a recorded spec stage that edits the text of "providers.ProviderId", and "PROP-202" is otherwise ready in another worktree and names "providers.ProviderId" in touches
When the developer runs `spec ticket start PROP-202 spec-writer` through pipeline.StartStage
Then the exit code is 0 and pipeline.StageStarted.stage is "spec-writer", while "PROP-201" is still running its tester (R2)
And `spec next PROP-202 --format json`, run instead, returns cli.Next.action "delegate" with cli.Next.notes holding only id "PROP-201", reason "both change providers.ProviderId", and its text output has the line "will merge with PROP-201: both change providers.ProviderId" (R9)

### S16: Uncommitted work outside the tickets folder
Given the tree is on another branch and "src/scratch.ts" is uncommitted
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then it fails with pipeline.StageRefused and stderr "cannot switch to ticket/TASK-101: uncommitted changes in src/scratch.ts"
And the current branch is unchanged (R3)

### S17: An uncommitted ticket file does not stop the switch
Given the tree is on "main" and only "tickets/TASK-102.md" is uncommitted, because a person answered one of its questions
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then the exit code is 0 and the current branch is "ticket/TASK-101" (R3)

### S18: A stage that blocked gets its work back
Given "TASK-101" has its "implementer" stage blocked and answered, its checkout has no uncommitted changes outside the tickets folder, and "git stash list" holds "TASK-101 implementer: blocked", which holds the change to "src/app.ts" and a new file "src/extra.ts"
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then the exit code is 0, the current branch is "ticket/TASK-101", and after admission "src/app.ts" and the new "src/extra.ts" are uncommitted in the tree as they were stashed (R4, R7)
And "git stash list" no longer holds "TASK-101 implementer: blocked"
And when format.Config.generated has a format.GeneratedConfig.command, it ran once after the stash was applied, and what it wrote is uncommitted with them (R4)

### S19: Only the same stage on the same ticket restores
Given "git stash list" holds "TASK-101 implementer: blocked" and "TASK-102 implementer: blocked"
When the developer runs `spec ticket start TASK-101 tester` through pipeline.StartStage, after an answer sent the ticket back to "tester"
Then the tree has no restored changes and both stashes remain (R4)
And a later `spec ticket start TASK-101 implementer` restores only "TASK-101 implementer: blocked" (R4)
And on "PROP-215", which has left the build lane with "PROP-215 build: blocked" in "git stash list", the start of its "implementer" stage restores nothing from it, while on a ticket still in that lane the build stage's start restores its own (R4, PIP-021/R11)

### S20: Nothing was stashed
Given "TASK-101" has its "implementer" stage ready to start and "git stash list" holds no entry named "TASK-101 implementer: blocked"
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then the exit code is 0 and the tree holds no uncommitted change other than the ticket file (R4)

### S21: Uncommitted work on the ticket's own branch
Given this tree already has "ticket/TASK-101" checked out, so no switch happens, and "src/scratch.ts" is uncommitted
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then it fails with pipeline.StageRefused and stderr "cannot start the implementer stage of TASK-101: uncommitted changes in src/scratch.ts; commit or remove them first" (R3, INV-003)
And the ticket file and "src/scratch.ts" are as they were

### S22: A stash that does not apply blocks the ticket
Given "TASK-101" has an answered implementer blocker and "git stash list" holds "TASK-101 implementer: blocked", which changes a line of "src/app.ts" that "ticket/TASK-101" has since changed too, and holds the new file "src/extra.ts"
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then it fails with pipeline.StageRefused, and stderr starts "git stash ''TASK-101 implementer: blocked'' does not apply to ticket/TASK-101: it conflicts in src/app.ts. It also holds new files that only git stash show --include-untracked lists: src/extra.ts." (R5)
And "git stash list" still holds "TASK-101 implementer: blocked", with "src/app.ts" and "src/extra.ts" both in it (R5)
And "src/app.ts" is as the branch has it, "src/extra.ts" is not in the tree, and nothing outside the tickets folder is uncommitted
And the start withdraws its running mark and start record: tickets.Ticket.status is "blocked", tickets.Ticket.stage is null, the history is unchanged, and the new tickets.Question is a blocker raised by "implementer" whose text starts as stderr does (R5)
But a stash with no new files gives the question and stderr no "It also holds" sentence (R5)

### S23: A branch behind the base is synced before the stage starts
Given "ticket/TASK-101" is clean and ready for implementer, does not hold the tip of "main", and the two branches changed different files
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then the stage is admitted after the sync, the exit code is 0, and the newest commit of "ticket/TASK-101" is "TASK-101: sync with main", which holds the tip of "main" (R6, R7)
And that commit's message ends in the one trailer line "Spec-Ticket: TASK-101", whether or not spec's git hooks are installed, and only the ticket file is uncommitted (R6)
But a second start, on a branch that holds the tip of "main", adds no commit
And in a separate start with a proposal whose new ID collides with one on the base, a start that passes admission sees the original base unit and the replacement ID after the separate CLI commit; a start refused at admission instead keeps neither commit on the ticket branch (R6, PIP-035/S1, PIP-035/S5)
But when `spec next TASK-101` creates a worktree for the behind-base branch, resolves a touched unit introduced by the sync, and then times out waiting for the repository lock, the worktree stays on the ticket branch at its pre-sync commit and no stage starts (R6, R7)
But when a direct start instead switches the primary checkout from another ticket branch and gives the PIP-046/S6 could-not-run outcome after a clean sync, it undoes that sync and returns the checkout to the previous branch (R6, PIP-046/R1)

### S24: Generated files that conflict in the sync are rebuilt
Given "ticket/TASK-101" and "main" both changed "spec/index.md", and nothing else conflicts
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then the exit code is 0, the sync is committed as "TASK-101: sync with main", and "spec/index.md" is what "spec build" writes from the merged spec (R6)
And when "src/generated/assets.ts", which format.Config.generated names, conflicts too, the sync rebuilds it as WSP-009 says, and the exit code is 0 (R6)
And when format.Config.generated names it with no format.GeneratedConfig.command, or an old `generatedGlobs` names it, the sync commit holds the "src/generated/assets.ts" of "main", nothing is rebuilt, and the exit code is 0 (R6); when a feature file that merges by unit conflicts too, the exit code is also 0 and the sync commit holds both sides' changes to that file (R6, PIP-035/R8)

### S25: Any other conflict in the sync refuses a direct start
Given "ticket/TASK-101" and "main" both changed one line of "src/conversation/export.ts"
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then it fails with pipeline.StageRefused and stderr "syncing ticket/TASK-101 with main conflicts in src/conversation/export.ts; run spec next TASK-101. ticket/TASK-101 is as it was." (R6)
And "ticket/TASK-101" is at the commit it had, no merge is in progress, and nothing is uncommitted
And tickets.Ticket.status, tickets.Ticket.stage and tickets.Ticket.history are unchanged, and no tickets.Question is added (R6)
But when the start is requested through "spec next TASK-101" from the original state, it starts a stage that resolves the conflict (R6, PIP-060/S10)
### S26: Two starts of one ticket at once
Given "TASK-101" is open, and two runs of `spec ticket start TASK-101 implementer` have both read it before either changed anything
When both go on through pipeline.StartStage
Then exactly one exits 0. If the other finds the per-ticket start lock held, it fails at once with pipeline.StageRefused and stderr "another start of TASK-101 (pid <n>) holds <path>; try again once it ends". If it acquires the lock after the winner has started, it fails with stderr "TASK-101 already has its implementer stage running; it started after this command read the ticket" (R7)
And tickets.Ticket.status is "in_progress" with tickets.Ticket.stage "implementer", set once
But the per-ticket start lock left by a process that has ended is taken over, and the start goes on
And when many processes find that lock at once, they take it over one at a time: no two ever hold it together (R7, ADR-002)

### S27: The stage's own stash is dropped, though another entry was pushed meanwhile
Given "git stash list" holds "TASK-101 implementer: blocked" at "stash@{0}"
When `spec ticket start TASK-101 implementer` applies it through pipeline.StartStage, and another entry is pushed on top before the drop, so the stage's entry is now "stash@{1}"
Then the stage's entry is the one dropped, and "git stash list" still holds the other one (R4)

### S28: Another ticket's edit never rides in the sync
Given this tree has "ticket/TASK-101" checked out, the branch lacks the tip of "main", and "tickets/TASK-102.md" holds an uncommitted edit a person made
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then the branch is synced, the commit "TASK-101: sync with main" holds only what "main" brought, and the edit is still uncommitted in "tickets/TASK-102.md" (R6)
But when that edit is staged, it fails with pipeline.StageRefused and stderr "cannot sync ticket/TASK-101 with main: staged changes in tickets/TASK-102.md; commit or unstage them first", the branch is at the commit it had, and the edit stays staged (R6)

### S30: Answering the spec-review round question grants one more spec round
Given a proposal "PROP-201" whose spec review has asked for changes 3 times, and whose blocker question with `raised_by` "overseer" and text "the spec-review asked for changes 3 times; a person must decide. How should PROP-201 proceed?" has been answered, so the gate passes
When the developer runs `spec ticket start PROP-201 spec-writer` through pipeline.StartStage
Then the exit code is 0 and pipeline.StageStarted.stage is "spec-writer" (R8)
But with a fourth spec-review "changes" and still one such answered question, `spec ticket start PROP-201 spec-writer` fails with pipeline.StageRefused and stderr "PROP-201 is blocked: the spec-review asked for changes 4 times; a person must decide" (R8)
And an answered question about the reviewer's rounds grants no spec-review round, nor the other way round, and one answered before the spec review's latest "approve" grants none after it: the third "changes" since then blocks again with "3 times" (R8, PIP-001/R7)

### S31: A spec review in progress holds the tester back
Given "PROP-201" has its "spec-review" stage running on "ticket/PROP-201", after a done "spec-writer" stage
When the developer runs `spec ticket start PROP-201 tester` through pipeline.StartStage
Then it fails with pipeline.StageRefused and stderr "the next stage of PROP-201 is spec-review, not tester" (R1)
And tickets.Ticket.stage is still "spec-review"

### S32: A review and a conflicting file-changing stage run side by side
Given "TASK-101" and "PROP-201" both touch "providers.ProviderId", and "TASK-101" started first and has a recorded "implementer" stage with a usable start time and no stage running
And "PROP-201" started its "spec-writer" stage later, in its own worktree while "TASK-101" was idle
When the developer runs `spec ticket start TASK-101 reviewer` through pipeline.StartStage
Then the exit code is 0 and pipeline.StageStarted.stage is "reviewer" (R2)
And once "PROP-201" records its spec-writer stage with a committed edit to "providers.ProviderId" and its spec review approves, while "TASK-101" is still running its "reviewer" stage, `spec ticket start PROP-201 tester` starts the tester too (R2)

### S33: Before its spec stage, a ticket's footprint is what it touches
Given "TASK-102", which works on "CNV-002" and "conversation.Message.meta", is running its "implementer" stage
And the proposal "PROP-205", with no recorded stage, touches only "CNV-001", which reads "conversation.Message.content", which "CNV-002" reads or writes too
When the developer runs `spec ticket start PROP-205 spec-writer` through pipeline.StartStage
Then the exit code is 0 and pipeline.StageStarted.stage is "spec-writer"; `spec next PROP-205 --format json`, run instead, starts it with no cli.Next.notes (R2, R9, TKT-011/R9)
And when "PROP-202", which touches only "SET-001", is running its first spec-writer stage, a second proposal with no recorded stage that touches only "SET-001" starts its spec-writer in its own worktree through either command; the first stage keeps running (R2, TKT-011/R3)

### S34: A follow-up waits for conflicting done work to land
Given the earlier tester and later done branch in PIP-027/S19 and a ready worktree with no other wait
When the developer requests the tester through pipeline.StartStage or `spec next PROP-148 --format json` from the same initial state
Then the direct start fails with pipeline.StageRefused and next returns cli.Next.action "waiting" with cli.Next.reason.kind "overlap"; the diagnostic is "PROP-193 is done; merge ticket/PROP-193 first" and the tester stays pending (R2)
But when the later branch is still idle between stages, or after it lands on the base branch, the same request starts the tester (R2, R6)
### S35: A direct start checks scope on the synced branch
Given "PROP-201" touches only "settings.ApiKey" and its branch is checked out at "/work/chat trees/PROP-201" and can sync cleanly with "main", which added "SET-002" that writes that contract
When the developer runs `spec ticket start PROP-201 spec-writer` through pipeline.StartStage, first with the original scope and then after adding "SET-002" to touches in the worktree's ticket file without committing
Then the first call fails with pipeline.StageRefused and stderr includes "SET-002 writes settings.ApiKey: add SET-002 to touches in /work/chat trees/PROP-201/tickets/PROP-201.md", and returns the branch to its pre-sync commit without starting a stage. The retry starts on the synced branch with the scope edit still uncommitted (R1, R6, TKT-008/R5)
## Rules
- R1: The role must be next in the ticket's pipeline. Starting the stage already running succeeds without changes. Before checkout or sync, check absorbed and schema blockers, unlanded dependencies, removed or drafted units already visible on the branch, and open blocker or external questions visible on the ticket and its scope (TKT-007/R2). If the ticket branch is absent, use the full initial gate on the selected spec. If the branch already holds the base tip and is checked out, use the full gate before the remaining start checks. Otherwise, when an existing branch needs a checkout or sync, defer unresolved IDs and scope gaps until after the start prerequisites, checkout and any required sync. Run those checks against the committed ticket spec before admission, including removed units, drafts or open questions newly visible there. A direct start reads the ticket's touches, questions and answers from the live ticket file in the checkout, including uncommitted edits. A sync brought on by a base move after preflight also triggers those checks. A failed sync ends the attempt (CLI-009/R1, CLI-009/R3). A direct start refused for a scope gap includes that blocker's text (TKT-008/R5).
- R2: One working tree runs one ticket at a time; a ticket's stages run in the tree that has its branch checked out. Only a stage that may change files (spec-writer, tester or implementer, including build) waits on an overlap, and only for done work: a file-changing follow-up to a recorded stage waits for a later-started conflicting ticket that is done with a recorded stage on an unmerged branch and whose explicit dependencies have landed (PIP-027/S19, PIP-027/S20). The wait says "<ID> is done; merge ticket/<ID> first", naming the done ticket, with reason kind "overlap" in `spec next`. A conflicting ticket that is running, idle or blocked never refuses a start, so two overlapping file-changing stages may run at once, each in its own worktree; R9 gives a note instead. The start and `spec next` use the same direct spec-unit and committed code or test path overlaps as `spec plan` (TKT-011/R2, TKT-011/R3, TKT-011/R9), including the same fallback for an unreadable recorded spec diff (PIP-031/R1). Required committed path evidence follows PIP-045/R1. Reach alone never refuses a stage, even when either ticket has yet to record its spec stage. Order by first stage start, then by ticket ID when tied. The start is the first recorded stage's time less its duration (INV-017); if that entry has no duration, use its recorded time (PIP-027/S17). If that evidence is unusable for either ticket in a pair whose done ticket could hold the start, refuse the file-changing start with "<ID>: first-stage start evidence is unavailable", naming the ticket whose evidence is unavailable (PIP-027/S8). A spec-review or reviewer skips only the overlap check (PIP-027); all other start checks still apply. `spec next` reports an overlap refusal with reason kind "overlap" (CLI-009/R1).
- R3: A stage starts only on a tree with no uncommitted change outside the tickets folder and the paths its worktree's setup made, whether or not the start switches branches; ticket files may be uncommitted, as a person answering a question leaves them. So every change at the end of the stage is the stage's own.
- R4: `spec ticket advance` stashes a blocked stage's uncommitted changes, new files included, as "<ID> <role>: blocked" (PIP-008). After the branch is checked out, synced and admitted under the repository start lock (R7), that role's stash on that ticket is applied to the tree, its new files included, and dropped on success, and the project's own generated files are rebuilt as WSP-009/R6 says; no other stash is touched. A restore conflict after admission follows R5, not the admission undo in R6. A build stage's stash has its own name, and only a build stage restores it (PIP-021/R11). A start refused at admission leaves the blocked stage's saved work in its stash. Every change spec makes to the stash list (stashing a blocked stage, restoring it, the stash of `--restart`) runs under one repository-wide lock, and an entry is dropped only once its position is checked to still hold it, so an entry pushed meanwhile by anything else is never dropped in its place.
- R5: A stash that does not apply is kept whole, its new files included: every path it touched is put back as the branch has it, the ticket is blocked with a blocker question raised by the role that names the stash and the files that conflict, and the start is refused. Withdraw the running mark and the start record from this attempt: the ticket ends blocked with no running stage, the history is unchanged, any sync commit from this attempt is kept, and the first recorded stage gives its timing under R2 (PIP-027/S13). When the stash holds new files, which `git stash show` does not list, the question also names each of them, so a person who applies it by hand loses none.
- R6: When the ticket's branch does not hold the tip of the base branch, the start merges the base into it as "<ID>: sync with <base>", with exactly one trailer line "Spec-Ticket: <ID>" (INS-016/R12), before the deferred gate checks and admission (R1), so the stage runs with the base's role prompts, config and pinned CLI. Colliding additions are renumbered in a separate CLI commit under PIP-035. An ambiguous reference refuses the start and the diagnostic names the ID: a direct start blocks the ticket with a blocker question and `spec next` reports a manual wait (PIP-035/R2). Conflicts only in generated files (the spec's `index.md` and `_generated/`, the project-pinned `.spec/bin/` CLI, the legacy skill bundle, and the project's own that format.Config.generated names, an old `generatedGlobs` among them) take the base's side and are rebuilt from the merged source, the project's own as WSP-009 says. Conflicts in spec files are merged by unit when PIP-035/R8 allows; any other conflict refuses a direct `spec ticket start`, which aborts the automatic merge, leaves the ticket as it was and says "syncing ticket/<ID> with <base> conflicts in <files>; run spec next <ID>. ticket/<ID> is as it was." A start through `spec next` (including a Claude Code stage request) starts a merge stage instead (PIP-060/R1). A restart of another running stage, or a clash that PIP-060/R9 leaves to a person, reports the manual sync wait, without writing a question or changing the ticket status or stage (CLI-009/R4, CLI-009/R5). The sync commit holds only the merge: an unstaged edit stays uncommitted, and a staged change refuses the sync, naming the files, with nothing changed. At admission, refuse if the ticket branch lacks the current base tip, with "<base> moved before admission; run it again" (CLI-009/S26). If the gate or admission refuses after a sync, the synced spec cannot be read, or an ambiguous reference prevents renumbering after a clean sync merge (PIP-035/R2), undo only this start's work. The same applies if the base moves between this start's merge and renumber commit (PIP-035/R3). Do so only while the ticket branch is still checked out in its worktree and at this attempt's sync commit, or its renumber commit if one was made. Run `git reset --keep <pre-sync commit>` there (ADR-002) to return the branch and working files to their pre-sync state, dropping both this attempt's sync and renumber commits when both exist (PIP-035/R3). An otherwise clean tree is clean again; unrelated uncommitted changes are kept. Uncommitted edits made after the sync to files it changed prevent the undo rather than being overwritten. If the undo cannot run, keep the work and append "Could not undo the sync of <branch>; its work was kept." to the diagnostic (PIP-027/S12). A worktree created by `spec next` stays. If a direct start switched branches, it attempts to restore the previous branch only on a refusal at admission for a moved base, on a repository-lock timeout (R7), or when PIP-046/R1 gives the could-not-run outcome because the previous branch was a ticket branch. It attempts the switch after any sync undo and only while the checkout is still on the ticket branch (CLI-009/S27). A sync conflict (S25), stash conflict (R5), scope gap, unresolved unit or unreadable synced spec leaves the ticket branch checked out for recovery.
- R7: One start of a ticket runs at a time, in any tree, under "spec/start/<ID>.lock" in the common Git directory; a lock whose process has ended is taken over, atomically: of the processes that find it, only the one holding the lock's takeover guard removes it, so no two ever hold the lock at once (ADR-002). If the per-ticket lock is busy, refuse at once, as close does (TKT-012/R13), with "another start of <ID> (pid <n>) holds <path>; try again once it ends", naming the absolute lock path and using "?" if the holder's PID is unknown. After acquiring it, read the ticket again and refuse if the stage started since the first read. Every stage start takes the per-ticket lock first, then the single repository-wide "spec/start.lock" in the common Git directory, with the same dead-owner takeover rule. Wait up to 60 seconds for the repository lock. Any process may set `SPEC_START_LOCK_TIMEOUT_MS` to a positive whole number of milliseconds below 60,000. It only lowers the wait limit, never bypasses the lock; other values are ignored. On timeout, refuse with "another stage start (pid <n>) holds <path>; try again once it ends", using the absolute lock path and "?" if the holder's PID is unknown; no stage starts, the ticket, stash and start record are left as they were, and any sync is undone as in R6. The checkout follows R6, and a worktree created for the attempt stays (PIP-027/S11, PIP-027/S16, CLI-009/S27). A `spec next` request refused by a busy per-ticket lock or a repository-lock timeout reports a "running" wait with that diagnostic (CLI-009/R1). Hold the repository lock only for admission, not during sync, stash restoration or the stage itself: verify the ticket branch is still checked out in its tree, check the live overlap again, and, if admitted, mark the stage running (PIP-027/S7). If the branch is no longer checked out there, refuse with "<branch> is no longer checked out in this tree; try again" (PIP-027/S12).
- R8: A start is refused as blocked when the reviewer's "changes" in the current count (PIP-001/R3) exceed 2 plus the rounds granted in it. Each answered blocker question whose `raised_by` value is "overseer" and that asks about the review rounds ("the reviewer asked for changes <n> times; a person must decide…") grants one round, in the count it was asked in: each "changes" past the second in any other count, an earlier one or that of a merge stage's review (PIP-060/R5), has used up one answer. So answering that question grants exactly one more review round (the implementer, then the reviewer), and a further "changes" blocks the ticket on a new question that needs its own answer. The spec review's rounds are held the same way, apart: its "changes" count against the answered "overseer" blocker questions that start "the spec-review asked for changes ", and one answer grants one more spec round (the spec-writer, then the spec review).
- R9: A stage that may change files gets one note, and no wait, for each conflicting ticket that it does not wait for and that is running or has a recorded stage on a branch not merged into the base, whether that ticket is open, blocked or done. The note holds the ticket and the overlap reason of TKT-011/R2, and text prints it as "will merge with <ID>: <reason>", such as "will merge with PROP-201: both change providers.ProviderId". `spec next` gives the notes, in ticket ID order, on every "delegate" entry it lists or starts, `--summary` included, and `spec plan` gives them under TKT-011/R5. A note changes no wave, action or exit code, so whoever reads it before a start can still choose to hold the stage. Overlap evidence that cannot be read for such a ticket gives no note and refuses nothing (PIP-045/R1). If the two tickets' edits clash, the one that lands second meets the clash at its next sync, which goes to the merge stage (R6, PIP-060/R1).
## Out of scope
- What the gate checks, and when two tickets conflict (tickets)
- Creating a ticket's worktree (workspace)
- The ticket file's write, and committing it: the ticket store (tickets); with the files store the change stays uncommitted until `ticket advance`

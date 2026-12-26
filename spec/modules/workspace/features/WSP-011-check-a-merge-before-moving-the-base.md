---
id: WSP-011
title: Check a merge before moving the base and show its progress
module: workspace
status: active
decisions: [ADR-048, ADR-081, ADR-086]
provides: [workspace.MergeStatus]
invariants: [INV-002, INV-011, INV-024]
---
## Intent
No other work can see an unchecked merge on the base branch. A caller can see why a merge is taking time and knows how to recover if its worktree is removed.

## Behaviour
### S1: Only the tested commit lands
Given done ticket "TASK-101" has tip T, "main" has tip B, and the two tips can merge
And the base revision's format.Config.checkCommands is `["sh check-a.sh", {"command":"sh check-p.sh","stages":"protocol","protocolGlobs":["locks/**"]}, {"command":"sh check-i.sh","stages":"intent","protocolGlobs":["locks/**"]}, "sh check-b.sh"]`, format.Config.testCommand is set, and the candidate changes "locks/x"
When "spec merge TASK-101 --format json" runs through workspace.Merge and the tests pause before passing
Then the candidate commit has B as first parent and T as second parent, with exactly one "Spec-Ticket: TASK-101" trailer (R1, INS-016/R12)
And lint, "sh check-a.sh", "sh check-p.sh", "sh check-b.sh" and the full test command run once each in that order in the temporary project's checkout of the merged result (R2)
And the format.ProtocolCheckCommand "sh check-p.sh" receives B in "SPEC_CHECK_BASE" (R2, PIP-036/R4)
And "sh check-i.sh" is skipped even though its glob matches (R2, PIP-036/R9)
And while the tests are paused, "main" and its checkout still show B, and a second ticket syncing with "main" through pipeline.StartStage gets B and not the candidate (INV-002)
And after the tests pass, "main" and its checkout show that same candidate, "spec verify-history" accepts the merge, and neither the temporary ref nor worktree remains (R1, INV-002)
And stdout is only the workspace.MergeResult JSON list and the exit code is 0 (R5)
And a bypass-authorized landing under WSP-012 gates its temporary multi-parent candidate and publishes that same commit with a bypass trailer and no ticket completion trailer (R1, R2, INV-002, WSP-012/S1)

### S2: A ticket cannot remove a configured command from its own gate
Given the base revision's format.Config.checkCommands is ["sh check-a.sh", "sh check-b.sh"]
And done ticket "TASK-101" removes that list from its config and changes "check-a.sh" from a passing script to one that prints "check broke" and exits 1
When "spec merge TASK-101" runs through workspace.Merge
Then the base's command "sh check-a.sh" runs the candidate's copy and the merge fails with workspace.MergedCheckFails, stdout is "TASK-101: not merged, check failed: sh check-a.sh (check broke); ticket/TASK-101 stays unmerged", and the exit code is 1 (R2)
And "sh check-b.sh" and the tests do not run, the temporary ref and worktree are gone, and the base branch never moves (R1, INV-002)

### S3: A failed or interrupted gate leaves no candidate behind
Given a gate command for done ticket "TASK-101" creates a local file in the temporary worktree
When "spec merge TASK-101" runs through workspace.Merge and a test fails on both runs, or the caller interrupts the merge during the tests before publication
Then the tests that fail yield workspace.MergedTestsFail and a nonzero exit, and the interruption also ends the run without a successful merge (R1)
And in either case the base branch never moves, the ticket's own worktree remains, and the temporary ref, worktree and merge lock are gone when the command ends (R1, INV-002)
And a generated rebuild failure or a lint error also leaves no temporary ref or worktree and never moves the base branch (R1, INV-002)
And a named failure left unresolved from a finished first full run still reopens an unchanged ticket under WSP-010; partial results, a diagnostic rerun or interruption of the merge alone never supply evidence to reopen it (WSP-010/R2, WSP-010/R6)

### S4: A base advance at publication gets one fresh gate
Given done ticket "TASK-101" changes a different file from the next commit a person will make on "main", which changes a gate command in the config
And format.LocalConfig.maxWorkers is 2 in the primary checkout
When "spec merge TASK-101" runs through workspace.Merge and "main" advances and the local worker limit changes to 3 just as the first passing candidate would be published
Then the first candidate does not land, its temporary ref and worktree are removed, and the retry makes a new candidate whose first parent is the new base tip (R3, INV-002)
And the retry runs lint, the new base revision's format.Config.checkCommands and format.Config.testCommand on the new merged result, with neither candidate appearing on "main" during those checks (R2, R3)
And the test command on each candidate receives pipeline.TestRunSettings.SPEC_TEST_MAX_WORKERS equal to "2" (R2, PIP-054/R1, PIP-054/R2)
And if the base then stays put and the retry passes, only the second candidate lands and no temporary ref or worktree remains (R1, R3)

### S5: A second base advance requiring a fresh gate refuses the merge
Given done ticket "TASK-101" would pass the gate on either candidate
When "spec merge TASK-101" runs through workspace.Merge and another process advances "main" with a change outside the ticket directory during the tests of each attempt
Then merging "TASK-101" fails with workspace.MergeBaseMoved, stdout is "TASK-101: not merged, main moved while testing; run spec merge TASK-101 again", and the exit code is 1 (R3)
And no third attempt runs, the two other commits stay on "main", neither candidate ever lands, and neither attempt leaves a temporary ref or worktree (R1, R3, INV-002)

### S6: Passing tests do not give permission to overwrite a new edit
Given a done ticket changes "src/app.ts", which is clean in the checkout of "main"
When "spec merge TASK-101" runs through workspace.Merge and someone edits and stages "src/app.ts" in the base checkout while the candidate's tests run
Then even if the candidate passes, merging fails with workspace.BaseBranchDirty and stdout is "TASK-101: not merged, main has uncommitted changes: src/app.ts" (WSP-007/R4)
And the edit is still staged with the same content, the base branch never moves, and the temporary ref and worktree are gone (R1, INV-002)
But if someone instead creates an untracked file at a generated path while the tests run and format.Config.afterMerge would write there, the passing candidate is still refused with workspace.BaseBranchDirty, afterMerge does not run, and that file is unchanged (WSP-007/R4, INV-002)

### S7: Worktree setup and checks use the temporary project root
Given the project is "apps/my app" in repository "/work/mono", and format.Config.worktreeSetup links the base project's dependencies into a worktree using "SPEC_MAIN_ROOT"
And the attempt's base revision sets format.Config.mergeTestTimeout to 1200, while the candidate changes it to 60
When "spec merge TASK-101" runs through workspace.Merge with the same base spec root reached by an absolute path, a relative path or a symlink
Then the temporary checkout is "/work/mono.worktrees/.spec-merge-TASK-101-<pid>" beside the repository, in the same folder as workspace.Worktree.path (R1)
And setup runs in "apps/my app" of the temporary worktree, with "SPEC_MAIN_ROOT" pointing to the original base project's root and "SPEC_TICKET" set to "TASK-101"; lint and the check and test commands see the temporary project's merged files (R2)
And in each case the test command sees pipeline.TestRunSettings.SPEC_TEST_TIMEOUT_MS "1200000" when the caller supplied no lower limit; if it reaches that limit, merge exits 1 with workspace.MergedTestsFail and starts no second test command (R2, PIP-034/R1, PIP-034/S8)
And the merge commit does not hold the dependency link or other local setup output, and removing the temporary worktree leaves the original dependencies and the ticket's setup record alone (R1, R2)
And with format.Config.worktrees set to "scratch/trees", the temporary checkout instead lives in "/work/mono/apps/my app/scratch/trees" alongside the ticket worktrees (R1)
But a setup command that cannot run or exits nonzero refuses with workspace.SetupFailed, runs no gate, and leaves no temporary ref, temporary worktree or ticket setup record from this attempt (R1, R2)

### S8: A waiting merge says who holds the lock
Given "spec merge TASK-101" with pid "4242" holds the repository's merge lock during a long test
When "spec merge TASK-102" runs through workspace.Merge while that lock is held for more than two minutes
Then while it waits its stderr shows "TASK-102: waiting for merge lock held by TASK-101 (<elapsed>s)" after the first full minute and again after each full minute, where elapsed is the holder's time with the lock, in whole seconds (R4)
And "TASK-102" does not start a candidate until it acquires the lock, and then uses the base tip at that time (R4)
But if the holder keeps the lock for the default wait limit, the waiter fails with workspace.MergeLockTimeout, stdout "TASK-102: not merged, another merge (TASK-101, pid 4242) held the lock for at least 30 minutes; run spec merge TASK-102 again", and exit code 1 (R4)
And with "SPEC_MERGE_LOCK_TIMEOUT_MS" set to "100", the same refusal says "at least 100 ms" instead of "at least 30 minutes"; a value above 30 minutes or not a positive whole number leaves the default in force (R4, INV-024)
And a timed-out waiter never runs a gate or changes the holder's merge (R4, INV-024)

### S9: Gate steps are printed when they start
Given a done ticket has two commands in format.Config.checkCommands, then a long test that fails and is run once more
When "spec merge TASK-101 --format json" runs through workspace.Merge
Then stderr shows "[<elapsed>s] TASK-101: lint", "[<elapsed>s] TASK-101: check: <first command>", "[<elapsed>s] TASK-101: check: <second command>" and "[<elapsed>s] TASK-101: tests", as each step starts rather than at the end, and the rerun announces "tests" again (R5)
And elapsed is nonnegative whole seconds since this ticket acquired the merge lock and never goes backwards during that ticket's attempts (R5)
And a check command with a carriage return, ESC, DEL or U+009B in its text still has a one-line notice with those characters escaped (R5)
And stdout is only the workspace.MergeResult JSON list (R5)

### S10: Status works from another worktree during a merge
Given "TASK-101" is in the "tests" step, which started at time T, with another merge waiting for its lock
When "spec merge --status" runs through workspace.MergeStatus in another worktree of the same repository
Then stdout is "merge running: TASK-101, tests since <T in UTC>" and the exit code is 0 before the tests finish, with no change to either merge (R6)
And when the first merge enters cleanup, status shows "cleanup" and its start time, not "tests" or the waiting ticket (R6)
And once neither merge is running, status prints "no merge running" and exits 0 (R6)

### S11: A legacy or unverifiable status cannot act as a merge
Given a running merge using an older CLI holds the lock with only a process number and no progress details
When "spec merge --status" runs through workspace.MergeStatus
Then stdout is "merge running: ticket, step and start time unknown", and the exit code is 0 (R6)
And a waiting merge still waits and reports the holder's ticket and elapsed time as unknown rather than inventing them (R4, INV-024)
But progress details with an invalid ticket, step or time are not printed as supplied, never run as a command and never let a candidate bypass its gate (INV-024)
And once the lock's owner is confirmed gone, status says "no merge running"; the next merge can take over the lock and removes only verified abandoned merge artifacts, never a ticket worktree or an unrelated ref (R1, R6, INV-024)

### S12: Status does not take a ticket argument
When "spec merge --status TASK-101" runs through workspace.MergeStatus
Then it fails immediately with cli.UsageError, stderr starting "usage: spec merge --status", stdout empty and exit code 2 (R6)
And it does not start a merge or take the merge lock (R6)
But when the selected project root is not in a Git repository, "spec merge --status" fails with workspace.NotARepository rather than reporting an idle repository (R6)

### S13: A caller in a removed worktree gets a way back
Given the caller's working directory is "/work/app.worktrees/TASK-101/src", the ticket's clean worktree is "/work/app.worktrees/TASK-101", and the selected base project is "/work/app"
When "spec merge TASK-101 --root /work/app/spec --format json" runs through workspace.Merge, selecting the base checkout, and removes that worktree
Then stderr's last line is "your working directory /work/app.worktrees/TASK-101/src was removed; cd /work/app", stdout is only the workspace.MergeResult JSON list and the exit code is 0 (R7)
And a caller at the worktree root or in a subfolder reached by a symlink gets the warning naming its resolved working directory (R7)
And the warning is also printed after an already-merged refusal removes a leftover worktree (WSP-007/R1), without changing that refusal's result (R7)
But there is no warning if the caller is outside the removed directory, including a sibling whose name only starts with the same path, or if the worktree was kept (R7)

### S14: A publication that cannot update the checkout does not move the base
Given "main" is at commit B in the base checkout and a done ticket "TASK-101" adds "docs/plan.md"
When "spec merge TASK-101" runs through workspace.Merge and all gates pass, but after the final cleanliness check an untracked "docs/plan.md" appears in the base checkout before Git updates it
Then publication fails with workspace.BaseBranchDirty, stdout is "TASK-101: not merged, main has uncommitted changes: docs/plan.md", and the exit code is 1 (R3, WSP-007/R4)
And "main" never moves from B, the file is unchanged and untracked, and the temporary ref and worktree are removed (R1, INV-002)

### S15: Switching the checkout during tests refuses publication
Given the base checkout is on "main" and the candidate for "TASK-101" would pass
When "spec merge TASK-101" runs through workspace.Merge and someone checks out "scratch" in the base checkout while the candidate's tests run
Then publication refuses with workspace.NotOnBaseBranch, stdout is "TASK-101: not merged, the base checkout has scratch checked out, not main; check out main and run spec merge TASK-101 again", and the exit code is 1 (R3)
And neither branch moves, "scratch" is still checked out, and there is no retry (R3, INV-002)

### S16: A later merge cleans abandoned scratch without touching other worktrees
Given merge process "4242" for "TASK-101" is testing its candidate in "/work/app.worktrees/.spec-merge-TASK-101-4242", at "refs/spec/merge/TASK-101/4242"
And the ticket's own worktree and an unrelated worktree both exist
When that merge is killed during the tests and a later "spec merge TASK-102" through workspace.Merge takes over the dead lock
Then it uses "lsof +D /work/app.worktrees/.spec-merge-TASK-101-4242" to check for processes; if it lists none without an inspection error, it uses "git worktree remove --force" on that checkout and deletes its ref, without touching unrelated or ticket worktrees or refs (R1, INV-024)
But if lsof lists the orphaned test process, is unavailable or reports an inspection error, it keeps both artifacts; a later merge that acquires the lock without taking it over still checks the artifacts and removes them when the check lists no process and reports no error (R1, INV-024)
And if a later attempt for "TASK-101" uses pid "4242" and that temporary checkout is still kept, it refuses with workspace.PublishRefused naming "/work/app.worktrees/.spec-merge-TASK-101-4242", without removing or reusing it (R1)

### S17: A named failure in the retry reopens the ticket
Given done ticket "TASK-101" passes the first attempt's full gate and someone advances "main" before publication
When "spec merge TASK-101" through workspace.Merge retries on that new base and the retry's full run and its test rerun both fail "restores a draft"
Then the merge is refused with workspace.MergedTestsFail and says "next: implementer", tickets.Ticket.status is "open", and tickets.Ticket.history ends with the implementer reopening that lists "restores a draft" in pipeline.StageRecord.mergeFailures (R2, R3, WSP-010/R2)
And neither candidate lands and the other commit remains on "main" (R3, INV-002)

### S18: Local gate edits do not change what lands
Given the candidate for done ticket "TASK-101" tracks "src/app.ts" and a command in format.Config.checkCommands changes that file and passes
When "spec merge TASK-101" runs through workspace.Merge and the full tests pass
Then the tests see "src/app.ts" as committed in the candidate, not the check's local edit, and the base branch receives that exact candidate commit (R2, R3, INV-002)
And the local edit does not appear in the base checkout or in a commit, and the temporary worktree is removed (R1, R2)

### S19: The gate and publication use the rebuilt generated file
Given format.Config.generated names "src/generated/**", and its format.GeneratedConfig.command rebuilds "src/generated/assets.ts" from the merged sources
And the generated file conflicts, neither parent's copy is the rebuilt one, and enforcement hooks are installed
When "spec merge TASK-101" runs through workspace.Merge for the done ticket
Then the candidate is one merge commit with the attempt's base tip as first parent and the ticket tip as second; it uses the one-time merge-purpose commit token and contains the rebuilt "src/generated/assets.ts" before the first gate step (R1, R2, INS-016/R1)
And lint and the full tests run on the rebuilt file in the temporary checkout (R2, WSP-009/R2, INV-002)
And when the gate passes, the same commit lands and the base checkout has the rebuilt file (R3)

### S20: A successful Git command is not enough to verify publication
Given the gate for "TASK-101" passed on "main" at old tip B
When "spec merge TASK-101" through workspace.Merge fast-forwards "main" to the candidate and the checkout switches to "scratch" at tip S before spec verifies publication
Then merging fails with workspace.PublishRefused and exit 1, reporting "scratch" at S and that the found base tip is the candidate (R3)
And it prints "git -C <checkout> checkout main" and "git -C <checkout> reset --keep <old tip>" with B as the old tip, but runs neither command, makes no retry and does not run format.Config.afterMerge (R3)
But if the checkout switched to "scratch" between recheck and fast-forward, and Git advanced "scratch" to the candidate but left "main" at B, the refusal reports B as the found base tip and prints the read-only "git -C <checkout> log --oneline <old tip>..<found tip>" with B for both tips, never a reset (R3)
And if HEAD still names "main" but its found tip is not the candidate, the refusal reports that tip and prints the read-only log from B to that tip, never a reset (R3)

### S21: Another Git refusal to fast-forward is reported
Given all gates pass for "TASK-101", the base tip is still the candidate's first parent, and the caller's message locale is not "C"
When "spec merge TASK-101" through workspace.Merge reaches publication and Git refuses for a reason other than blocking tracked changes or an untracked collision
Then it refuses with workspace.PublishRefused and exit 1, naming the last line of Git's stderr in the "C" locale, and neither retries nor runs format.Config.afterMerge (R3)
And the base tip is unchanged and the temporary checkout and ref are removed (R1, INV-002)

### S22: Preflight classifies checkout state left by an interrupted publication
Given the interrupted publication state is set up directly: no merge or Git process is running, the base tip is still the old tip, and the base checkout has tracked changes and no Git index lock
When the caller runs "spec merge --status" through workspace.MergeStatus and then requests "spec merge TASK-101" through workspace.Merge
Then status reports "no merge running" with exit 0, and merge preflight refuses with workspace.BaseBranchDirty without starting a gate or rolling back the checkout (R3, R6, WSP-007/R4)
But with a leftover "/work/app/.git/index.lock" in that same state, preflight refuses with workspace.PublishRefused, names that path, and says to remove it once no Git process runs; it does not remove the lock or start a gate (R3)

### S23: Two merges wait for load without holding the merge lock
Given "TASK-101" and "TASK-102" are done, and the base branch config sets format.Config.testLoad with a load-wait cap longer than the merge-lock wait limit; load stays above a threshold through both load-wait deadlines
When "spec merge TASK-102" through workspace.Merge starts while "spec merge TASK-101" is still waiting for load
Then both can wait for load at the same time: neither has the merge lock or a test turn, no gate starts, and "TASK-102" prints load-wait notices rather than lock-wait notices or a lock timeout (R4, R8, PIP-009/R6)
And if "TASK-101" is testing with the lock when "TASK-102" reaches its load-wait deadline, only then does "TASK-102" start waiting for the lock with its full lock-wait limit, printing "TASK-102: waiting for merge lock held by TASK-101 (<elapsed>s)" after the first full minute if still waiting (R4, R8)
And if the first publishes and releases the lock in time, the second checks the new base tip and runs the required gate without a further load wait, even if its tests need a rerun or the base moves again (R2, R3, R8, INV-002)
And if the first invocation loses its pipeline.TestRunTurn during the test command and reports a failure eligible for a gate rerun, the merge takes a new turn for the rerun with no load wait while the lock is held, even when load is above a threshold (R2, R8, PIP-039/R2)
And a bypass-authorized landing that expects to gate qualifying open tickets also waits for load before taking the merge lock when load is above the applicable threshold (R8, WSP-012/R1, WSP-012/R2)

### S24: A merge that already knows it will not test skips the load wait
Given the committed base config sets format.Config.testLoad and load stays above a configured threshold, "TASK-999" does not exist, and "TASK-101" is already merged with cleanup left as in WSP-007/S13
And the primary checkout's format.LocalConfig has an unknown key
When the caller runs `spec merge` through workspace.Merge for either ticket
Then the merge proceeds without waiting for load or printing either load-wait line, takes no test turn, and starts no test command; the ordinary refusals are workspace.TicketNotFound and workspace.AlreadyMerged, respectively, and stderr has no local config diagnostic (R8, PIP-054/R3, WSP-007/S8, WSP-007/S13)
And for "TASK-101" it still performs the ordinary cleanup under the merge lock (R8, WSP-007/S13)
But with no test command configured, it refuses as in WSP-007/S17, with no local config diagnostic, load wait, load-wait line, test turn or test command (R8, PIP-054/R3)

### S25: Ticket archive commits made during tests land without another test run
Given "TASK-101" is done, its candidate passes, and the base uses the default format.Config.tickets and format.Config.checkCache
When "spec merge TASK-101" runs through workspace.Merge and someone archives closed ticket records into "tickets/archive/2026" while the full test command runs
Then the merge includes the archive commit as its first parent and the tested ticket tip as its second parent, and retains the checked files outside "tickets" (R1, R9, INV-002)
And lint and the configured merge checks pass on the replacement, the full test command runs once overall, the archive is still present in the published tree, the exit code is 0, and the temporary refs and worktrees are removed (R1, R2, R9)
And if another archive advances the base before publication, the merge includes both archive commits and still runs the full test command only once (R3, R9)
And if the archive happens during the fresh gate after a change outside "tickets" as in S4, it is included without a third full test run or workspace.MergeBaseMoved (R3, R9)
But a blocking staged edit in the base checkout still refuses with workspace.BaseBranchDirty and preserves the edit and the archive (R3, WSP-007/R4, INV-002)

### S26: Unverified ticket-only changes require a fresh gate
Given the passing candidate and ordinary merge of S25
When the base advances during testing with an archive plus a change to "tickets-old/setup.ts" or to the committed spec config, or moves to a tip that does not descend from the tested base
Then the first passing test result cannot authorize publication, and only the fresh gate of S4 can authorize merging on that tip (R3, R9, INV-002)
And the same holds if the net changed paths cannot be read (R3, R9, INV-002)
And an archive-only advance still requires a fresh gate when the tested base revision sets format.Config.checkCache to "strict" or its format.Config.tickets has no eligible file directory (R3, R9, INV-002)

### S27: An extra merge candidate trailer stops the gate
Given the two Git hook variants of INS-026/S7 add `Signed-off-by: Alice` to the merge candidate for "TASK-101", with "main" at B and "ticket/TASK-101" at T
When the user requests "spec merge TASK-101" through workspace.Merge
Then both variants exit 1 before lint, the configured checks or the full test command start (R1, INS-026/R5)
And "main" stays at B, "ticket/TASK-101" stays at T, and the attempt's temporary ref and checkout are removed (R1, INV-002)

## Rules
- R8: Before requesting the merge lock or the test turn, check whether this ticket is headed for a test gate. If what is already known means it will refuse or run no tests, skip reading the machine policy and skip the load wait. For an ordinary merge this includes a missing test command, an unknown ticket, a ticket that is not done or has no branch, and an already-merged ticket that may need cleanup (WSP-007). For a landing use batch eligibility (WSP-012/R1 and R2). Otherwise validate the machine policy under PIP-054/R3 and use the effective load policy in PIP-054/R2 for the load check and wait in PIP-009/R6, using the then-current base branch tip for the shared fallback. This preliminary decision only controls waiting; it does not replace authoritative checks or cleanup under the lock. A merge running under a valid parent test turn does not wait for load (PIP-009/R3, PIP-009/R6). Start the lock-wait limit only when requesting the lock. After acquiring it, read the base again as usual; if it changed before or during the lock wait, do not repeat the load wait. Count any pre-lock load wait in pipeline.TestRun.loadWaitSeconds only for that ticket's first test invocation. There is no load wait with the merge lock held, including before a gate rerun or a fresh gate on a moved base. The tested candidate, gate config, test turn and publication still follow the ordinary merge rules (R2, R3, R4, INV-002).
- R1: Each attempt uses the temporary Git ref `refs/spec/merge/<ID>/<pid>` and a linked worktree named `.spec-merge-<ID>-<pid>` in the same folder as ticket worktrees (workspace.Worktree.path): the folder format.Config.worktrees names relative to the project root, or `<repo>.worktrees` beside the repository. The PID is the merge process ID. An ordinary merge candidate has the attempt's base tip as first parent and the ticket tip as second, the normal merge message and exactly one "Spec-Ticket: <ID>" trailer (WSP-006/S1, INS-016/R12). A bypass-authorized landing candidate can have more than two parents and follows WSP-012/R2 and R3 for its parents, trailer and closures. Check the candidate's committed message across the whole selected footer under INS-026/R5 before starting the gate. No gate, conflict or rebuild writes the candidate to the base checkout or branch. On success, refusal, retry or a handled interruption, remove that attempt's own temporary checkout with `git worktree remove --force <worktree>` and delete its temporary ref. Every merge holding the lock checks for leftovers, even when it did not take over a dead merge's lock. Remove only remnants that match these names and belong to a dead merge process. An orphaned test may still use the worktree (PIP-009/R3): verify unused with `lsof +D <worktree>` and remove only if it lists no process and reports no inspection error (INV-024). A silent no-match exit counts as an empty listing, not an inspection error. A listing, an unavailable command or an inspection failure leaves both artifacts until a later merge holding the lock verifies they are unused. If a kept worktree has the name needed for the attempt, refuse with workspace.PublishRefused naming that checkout rather than removing or reusing it. This cleanup never removes a ticket or unrelated worktree or ref
- R2: The attempt's base revision fixes the base test limit (format.Config.mergeTestTimeout or its fallback format.Config.testTimeout, PIP-034/R1), format.Config.flakyRerun and the settings for format.Config.worktreeSetup, format.Config.checkCommands and format.Config.testCommand. The gate runs against the candidate's files, including its scripts and runner configuration. Review guards changes to those files; format.Config.protectedGlobs can bar stage changes to them (INV-002, INV-003). Run setup in the temporary project's root with the original base project's root as SPEC_MAIN_ROOT and the ticket ID as SPEC_TICKET, without recording it as ticket setup. Apply the existing generated-file rules there (WSP-006/R2 and WSP-009): a rebuild runs in the candidate's project root once per attempt when required, and a failing rebuild discards the candidate without touching the base checkout. Include the rebuilt output in the same merge commit from R1 before the first gate step, not in a child commit. An ordinary completion commit uses the spec-owned one-time merge-purpose commit token (INS-015/S4, INS-015/S19, INS-016/R3). A landing follows WSP-012/R3 for bypass evidence. If the commit hook refuses the candidate, discard it without running the gate. For each format.StageCheckCommand and each format.ProtocolCheckCommand with stages "protocol", set `SPEC_CHECK_BASE` to the attempt’s base commit (PIP-006/R13, PIP-036/R4). Gate the candidate there in this order: spec lint, each merge-eligible check command once in order, then the full test command. Protocol entries run even when no path matches their stage globs (PIP-036/R4). Skip entries with stages "intent" (PIP-036/R9). Stop at a failed gate step. The first test run, its gate rerun and any reopening follow WSP-010, without any base rollback. A test command that reaches its limit gives no results and does not retry; a timeout on the first run also starts no diagnostic rerun (PIP-034/R2, WSP-010/R1). A failed or unavailable check command refuses the merge. The gate requests a repository-wide test turn with merge priority and applies the turn and worker limits in PIP-054/R2, taking any shared turn limit from the attempt's base revision (PIP-009/R3, PIP-039/R1). Its notices use the merge's base-checkout location, and a lost turn requires a new admission under PIP-039/R2. Each gate step starts with the candidate's tracked files. Discard local modifications to tracked files before the gate rerun, the next gate step or publication. Publish the checked commit unchanged except for the replacement allowed in R9. Local modifications and message rewrites never land (WSP-006/R5)
- R3: Run the Git calls for preflight, publication and verification with `LC_ALL=C`, so refusal classification and named paths do not depend on the caller's locale. At preflight, a leftover Git index lock for the base checkout (normally `.git/index.lock`) refuses with workspace.PublishRefused naming the file and advising removal only once no Git process runs. Immediately before publication, recheck that the base checkout's HEAD still names the base branch, that the checkout is clean as WSP-007/R4 requires and that the base tip is still the candidate's first parent. A checkout on another branch or detached HEAD refuses with workspace.NotOnBaseBranch and does not retry. Publish with one `git merge --ff-only <candidate>` in the base checkout ([Git: `git merge --ff-only`](https://git-scm.com/docs/git-merge#Documentation/git-merge.txt---ff-only)). If Git refuses, read the base branch tip again: a tip other than the first parent is a moved base; if the tip still matches and Git reports blocking local changes or the checkout recheck finds them (WSP-007/R4), report workspace.BaseBranchDirty. For any other Git refusal report workspace.PublishRefused. On a moved base, whether found before the command or after Git refuses, discard the candidate and repeat preflight and the full gate once on the new base under the same lock, except for a qualifying ticket-only advance under R9. A second move that requires a fresh full gate refuses with workspace.MergeBaseMoved. A failed gate does not try to publish. After Git succeeds, verify that HEAD still names the base branch and its tip is exactly the candidate; otherwise stop with workspace.PublishRefused, show the found checkout branch and tip and the separately read base branch tip. Print checkout and reset recovery commands only if the found base tip is the candidate; otherwise print only the read-only log command for the range from the old tip to the found base tip. Run none of these commands. The gap between the HEAD recheck and the fast-forward is accepted: a checkout switch in that gap can make Git advance the switched branch. A kill during the Git call can leave a changed checkout under the old tip. Spec does not roll either back. Once the killed merge is gone, status shows "no merge running" and the next preflight reports workspace.PublishRefused for a leftover index lock, or workspace.BaseBranchDirty for a dirty checkout without that lock. Only verified publication proceeds to ticket cleanup and format.Config.afterMerge (WSP-006/R6 and R8)
- R4: Keep the repository-wide merge lock and atomic stale-lock takeover (WSP-006/R7). Wait at most 30 minutes to acquire it. Any process can set `SPEC_MERGE_LOCK_TIMEOUT_MS`; a positive whole number of milliseconds below the default lowers only the wait limit, like the settings in INV-016. Other values leave the limit unchanged. No value grants the lock or skips the gate (INV-024). While waiting, print one notice to stderr after each full minute, naming the current holder's ticket and how long it has held the lock, not how long the waiter has waited. If details are unavailable, use "unknown" for the ticket and "unknown duration" in place of "<elapsed>s". If the holder stays beyond the limit, refuse with workspace.MergeLockTimeout. Status queries never wait for this lock
- R5: Announce each gate step on stderr at its start, also on a retry and a test rerun. Render each step as one line; escape C0 (U+0000 to U+001F), DEL (U+007F) and C1 (U+0080 to U+009F) in a displayed check command. Show whole seconds elapsed since this ticket got the lock; keep stdout reserved for the existing text or JSON results
- R6: Status is a read-only text query in any checkout of the selected repository. It reports the live holder's current ticket, step and the step's start time in UTC ISO 8601, or "no merge running" when there is no live holder. It shows the unknown-details line when those details cannot be verified for a live holder. Outside the gate, the step is "preparing", "publishing", "cleanup" or "afterMerge". A repository status succeeds with exit code 0, even while a merge is running. It takes no ticket argument
- R7: Use the caller's absolute working directory as resolved before cleanup, separately from the selected project root. When this command actually removes an enclosing ticket worktree, print the recovery line on stderr at the end and preserve the result and exit code. Compare directory ancestry, not a textual prefix, resolving symlinks and respecting the repository's file-system case rules

- R9: For ordinary merge only, a passing full test result from this invocation may carry forward when the tested base revision is an ancestor of the new tip. Read format.Config.tickets and format.Config.checkCache from the tested base revision. Require the "tickets-excluded" policy and an eligible configured file ticket directory under the limits of PIP-008/R12. Compare the net changed paths from the tested base revision to the new tip using literal repository-relative paths. Every changed path must be strictly inside that directory and refer to a regular file wherever it exists in either revision. A net change to the committed spec config is outside the eligible directory and requires the full gate. Prepare a replacement on the new base with the same tested ticket tip under R1 and R2. Before reusing the result, require the same test policy and identical candidate content outside that directory, including generated files, and pass lint and configured merge checks on the replacement. If any required evidence is unreadable or eligibility cannot be verified, follow the full gate under R3. A qualifying replacement takes no new test turn and uses none of the full-gate retry allowance. Recheck each advance in the same way, keep the merge lock through publication and do the ordinary checkout, cleanliness and publication verification on the replacement (R3, R4, WSP-007/R4, INV-002).

## Out of scope
- Changing which tickets qualify, or changing the ticket cleanup or afterMerge result (WSP-006, WSP-007)
- The window between publication and format.Config.afterMerge is accepted: no further untracked-file check is made, so afterMerge may overwrite a new file at a path it rebuilds.
- Changing how Git handles an ignored file at a path the candidate adds (WSP-007/R4).
- Repairing ticket branches that already contain a merge an older CLI subsequently undid on the base.

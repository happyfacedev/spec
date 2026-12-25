---
id: WSP-009
title: Rebuild a project's own generated files when they conflict
module: workspace
status: active
invariants: [INV-002, INV-012, INV-028]
---
## Intent
A project may build some of its files from others, for example a source file generated from templates by its build. Two tickets that change the templates then conflict in that file, although nothing there needs a person. When the project names those files in `spec/config.json`, `spec merge` and the sync at a stage's start take one side of such a conflict; when it also names the command that builds them, they run it, so the files are built from the merged source before lint and the tests see them. A blocked stage's stash leaves those files out for the same reason: while the ticket waits, the sync rebuilds them on the branch, so a stashed copy could only conflict. The stage gets its other work back, new files included, and the command rebuilds the generated files from it. The project's pinned CLI under `.spec/bin/`, which a merge already treats as generated, is left out of the stash the same way, whether or not the project names any generated files.

## Behaviour
### S1: A merge rebuilds the project's generated files that conflict
Given format.Config.generated is {"globs": ["src/generated/**"], "command": "npm run build --silent"}, which writes "src/generated/assets.ts" from "templates/"
And "main" and "ticket/TASK-113" both changed "templates/reviewer.md" and "src/generated/assets.ts", and only "src/generated/assets.ts" conflicts
When "spec merge TASK-113" runs through workspace.Merge
Then format.GeneratedConfig.command ran once, before the tests, and the merge commit holds the "src/generated/assets.ts" it wrote from the merged "templates/" (R1, R2)
And stdout is "TASK-113: merged (<abbreviated HEAD>, generated files rebuilt)" and the exit code is 0
But without format.Config.generated, merging "TASK-113" fails with workspace.MergeConflict, stdout "TASK-113: not merged, merging ticket/TASK-113 conflicts in src/generated/assets.ts; run spec next TASK-113" (R1)

### S2: A merge whose generated files do not rebuild
Given format.Config.generated names "src/generated/**", only "src/generated/assets.ts" conflicts, and format.GeneratedConfig.command prints "build a", "build b", "build c", "build d" and exits 1
When "spec merge TASK-113" runs through workspace.Merge
Then merging "TASK-113" fails with workspace.GeneratedRebuildFails, stdout "TASK-113: not merged, the generated files do not rebuild: build b | build c | build d" (R3)
And the candidate is discarded, "main" never moves, no merge is in progress, and the tests did not run (INV-002, R3)

### S3: The sync at a stage's start rebuilds them too
Given format.Config.generated is {"globs": ["src/generated/**"], "command": "npm run build --silent"}, and "ticket/TASK-101" and "main" both changed "templates/reviewer.md" and "src/generated/assets.ts", and only "src/generated/assets.ts" conflicts
When the developer runs `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then the exit code is 0, and the commit "TASK-101: sync with main" holds the "src/generated/assets.ts" format.GeneratedConfig.command wrote from the merged "templates/" (R1, R2)
And only the ticket file is uncommitted
But when format.GeneratedConfig.command exits 1 with last line "build failed", it fails with pipeline.StageRefused and stderr "syncing ticket/TASK-101 with main: the generated files do not rebuild: build failed", "ticket/TASK-101" is at the commit it had, no merge is in progress, and the ticket is as it was (R3)

### S4: Without a command, a conflict takes one side and nothing is rebuilt
Given format.Config.generated is {"globs": ["src/generated/**"]}, with no format.GeneratedConfig.command
And "main" and "ticket/TASK-113" both changed "templates/reviewer.md" and "src/generated/assets.ts", and only "src/generated/assets.ts" conflicts
When "spec merge TASK-113" runs through workspace.Merge
Then the merge commit holds the "src/generated/assets.ts" of "ticket/TASK-113", and no command ran (R1, R2)
And stdout is "TASK-113: merged (<abbreviated HEAD>, generated files rebuilt)" and the exit code is 0
And the same holds when config.json instead holds `"generatedGlobs": ["src/generated/**"]` and no `generated` (R4)
But when format.Config.generated is {"globs": ["src/generated/**"], "command": "npm run build --silent"} and `generatedGlobs` is ["plugin/generated/**"], and only "plugin/generated/app.js" conflicts, the merge keeps the "plugin/generated/app.js" of "ticket/TASK-113" and format.GeneratedConfig.command does not run (R4)

### S5: A blocked stage's stash comes back without its generated files
Given format.Config.generated is {"globs": ["gen/**"], "command": "sh build.sh"}, which writes "gen/bundle.js" from "templates/"
And "TASK-101" is in its "implementer" stage, and "src/app.ts", "templates/a.txt" and "gen/bundle.js" are changed and "src/extra.ts" is new, all uncommitted
When its blocked report is recorded through pipeline.AdvanceTicket
Then stdout's last line is "stash: TASK-101 implementer: blocked", and that stash holds "src/app.ts", "templates/a.txt" and the new "src/extra.ts", but not "gen/bundle.js" (R5)
And nothing is left uncommitted outside the tickets folder, "gen/bundle.js" included (R5)
And when "main" then changes "templates/b.txt" and "gen/bundle.js", and `spec ticket start TASK-101 implementer` runs through pipeline.StartStage once the question is answered, the exit code is 0 and the stash is dropped (R6)
And "src/app.ts", "templates/a.txt" and "src/extra.ts" are uncommitted as they were stashed, and "gen/bundle.js" is what format.GeneratedConfig.command wrote from them and the synced "templates/b.txt" (R6)
But without format.GeneratedConfig.command, "gen/bundle.js" is as "ticket/TASK-101" has it after the sync, and nothing runs (R6)

### S6: A restore whose generated files do not rebuild, and a stash made before
Given format.Config.generated is {"globs": ["gen/**"], "command": "sh build.sh"}, and "git stash list" holds "TASK-101 implementer: blocked" with "src/app.ts" and the new "src/extra.ts"
When format.GeneratedConfig.command exits 1 with last line "build failed" after the stash is applied by `spec ticket start TASK-101 implementer` through pipeline.StartStage
Then the exit code is 0, and stderr is "TASK-101: the generated files do not rebuild after the stash: build failed; they are as ticket/TASK-101 has them" (R6)
And "src/app.ts" and "src/extra.ts" are uncommitted as they were stashed, "gen/bundle.js" is as "ticket/TASK-101" has it, and the stash is dropped (R6)
But when the stash was made by an earlier version and also holds "gen/bundle.js", which "ticket/TASK-101" has since changed, the start does not conflict: "gen/bundle.js" is rebuilt as S5 shows, and the other files come back (R6)

### S7: A blocked stage's stash leaves out the pinned CLI
Given format.Config.generated is not set, and ".spec/bin/spec.cjs" is tracked
And "TASK-101" is in its "implementer" stage, and "src/app.ts" and ".spec/bin/spec.cjs" are changed, all uncommitted
When its blocked report is recorded through pipeline.AdvanceTicket
Then that stash holds "src/app.ts" but not ".spec/bin/spec.cjs", and nothing is left uncommitted outside the tickets folder, ".spec/bin/spec.cjs" included (R5)
And when "main" then changes ".spec/bin/spec.cjs", and `spec ticket start TASK-101 implementer` runs through pipeline.StartStage once the question is answered, the exit code is 0, the stash is dropped, "src/app.ts" is uncommitted as it was stashed, and ".spec/bin/spec.cjs" is as "ticket/TASK-101" has it after the sync (R6)
But when the stash was made by an earlier version and also holds ".spec/bin/spec.cjs", which "main" has since changed, the start does not conflict: ".spec/bin/spec.cjs" is as "ticket/TASK-101" has it, and "src/app.ts" comes back (R6)

### S8: Two stage checks serialize rebuilds in one checkout
Given an implementer has changed a source file and submitted a structurally valid done report, and a generated file has different staged and working copies
And format.GeneratedConfig.command reads the staged contents using Git, then rewrites and stages the generated file
And one pipeline.CheckReport holds the checkout's generated-files lock while the command is still running
When a second pipeline.CheckReport for the same report reaches the generated-files check in that checkout
Then the second check waits until the first has compared and restored its output, and each reports the generated file as stale and names the command to run (R7, R8)
And both commands see the original staged contents, both restore the working copy, and neither changes what is staged in the real index (R8, INV-028)

### S9: A stage check cannot acquire the rebuild lock in time
Given an implementer has changed a source file, has a structurally valid done report and has a configured format.GeneratedConfig.command
And a live process holds the checkout's generated-files lock throughout the ten-minute wait
When pipeline.CheckReport checks the done report
Then the exit code is 1 and the problems include "could not check generated files: another rebuild is running; run <command>", with the configured format.GeneratedConfig.command in place of "<command>" (R7)
And the waiting check runs no generator, test or check command and leaves the existing lock alone (R7, INV-028)

### S10: A failing generator's output and staging are discarded by the check
Given an implementer has changed a source file and has a structurally valid done report, and a generated file has different staged and working copies
And format.GeneratedConfig.command rewrites and stages that file, prints "build-broke" and exits 1
When the done report is submitted through pipeline.CheckReport or pipeline.AdvanceTicket
Then the report is refused with the problem "generated command failed: build-broke; run <command>", with the actual command in place of "<command>" (R8)
And the generated file has its previous working content and the index retains its original staged content when the generated-files check ends (R8, INV-028)

### S11: A close stash preserves excluded staged edits in a linked worktree
Given a running ticket eligible for close has a linked worktree with a staged source edit and a staged generated edit, both tracked
When the running ticket is closed from the base checkout through tickets.TicketClose
Then the close stash's index contains the staged source edit and the generated file as it was at the worktree's HEAD (R9, INV-012, INV-028)
And the worktree's real index retains the staged generated edit and has the source file as it was at HEAD (R9)
And the generated edit's working copy stays as it was and the index lock is gone (R9)

### S12: A concurrent Git index update prevents a filtered close stash
Given a running ticket eligible for close has a linked worktree with a staged source edit and a staged generated edit, both tracked
And another Git writer holds that worktree's index lock
When tickets.TicketClose tries to stash the source edit while the other writer still holds the lock
Then it fails with tickets.CloseRefused, and stderr starts with "git could not stash the stage's changes: " and includes the reason the index lock could not be created (R9)
And the ticket and its running stage remain as they were, only the other writer owns the lock, and the close leaves the staged edits and stash list as they were (R9, INV-012, INV-028)

### S13: A stage check takes over a lock left by a process that ended
Given an implementer has changed a source file and has a structurally valid done report
And a previous generated-files check ended before restoring a generated file or releasing its lock
And format.GeneratedConfig.command will rewrite that file to different contents
When pipeline.CheckReport checks the done report in that checkout
Then the check takes over the abandoned lock without waiting for the deadline, runs the command, and reports "generated files are stale: <paths>; run <command>" for the file the new run changed (R7, R8)
And it restores the contents left by the previous check, preserves the real index's staging, and releases the lock (R7, R8, INV-028)

### S14: A stage check refuses when it cannot prepare, compare or restore generated files
Given an implementer has changed a source file and has a structurally valid done report
And format.GeneratedConfig.command rewrites a generated file when run
When pipeline.CheckReport checks the report and Git cannot identify the checkout's administrative directory
Then the check exits 1 with the problem "could not check generated files; run <command>" and the generator does not run (R8)
But when preparing the temporary index fails with an error, its problem is "could not check generated files: <error>; run <command>" and the generator does not run (R8)
But when the check runs the generator and cannot capture the resulting tree, its problem is "could not compare generated files after running <command>" (R8)
But when it captures the resulting tree and Git cannot compare it with the original, its problem is "could not compare generated files after running <command>: <Git's stderr>" (R8)
But when Git identifies a changed generated file and cannot restore it, its problem is "could not restore generated files after running <command>: <Git's stderr>" (R8)
And in each case the check exits 1, names the configured command, runs no test or check command, preserves the real index's staging, and releases any rebuild lock it acquired (R7, R8, INV-028)

### S15: A filtered close refuses when Git cannot read or prepare its index
Given a running ticket eligible for close has a linked worktree with a staged source edit and a staged generated edit, both tracked
When tickets.TicketClose cannot list the staged paths while preparing the close stash
Then it fails with tickets.CloseRefused and stderr is "git could not read the stash index: <Git's stderr>" (R9)
But when the list succeeds and Git refuses to reset paths in a copy used for the filtered stash, stderr is "git could not stash the stage's changes: <Git's stderr>" (R9)
And both refusals exit 1, keep the ticket and running stage as they were, preserve the worktree's staged and working contents and the stash list, and leave no index lock owned by the close (R9, INV-012, INV-028)

### S16: A filtered close with no new stash leaves the real index in place
Given a running ticket eligible for close has a linked worktree with a staged source edit and a staged generated edit, both tracked
And the stash list already contains an entry named for that ticket's close
When tickets.TicketClose tries to stash the source edit and Git's stash push exits 0 without output or a new stash entry
Then the close fails with tickets.CloseRefused, exits 1 and prints "git could not stash the stage's changes: no close stash was created" on stderr (R9)
And the worktree's real index stays in place with both edits staged, and the close releases its index lock (R9, INV-012, INV-028)
And the ticket, its running stage and the stash list remain as they were (R9, INV-012)

## Rules
- R1: A file that format.GeneratedConfig.globs matches is generated, as the spec's own generated files are (WSP-006/R2, PIP-002/R6), whether or not format.GeneratedConfig.command is set: a conflict in it takes the side being merged in, the ticket's branch in a merge and the base branch in a sync, and is never resolved by hand. Without format.Config.generated such a conflict is handled as any other is (WSP-006/R2, PIP-060/R1)
- R2: When such a file conflicted and format.GeneratedConfig.command is set, the command runs once in the project root, after the spec's own files are rebuilt and before lint and the tests, and the merge commit or the sync commit holds what it wrote to the files the globs match. When none of them conflicted, or no command is set, nothing runs and the side taken stands
- R3: A command that exits non-zero discards the merge candidate without moving the base branch and refuses with workspace.GeneratedRebuildFails. In a sync it aborts the sync and refuses the start with pipeline.StageRefused, "syncing ticket/<ID> with <base>: the generated files do not rebuild: <its last three lines of output, joined by " | ">", leaving the branch and the ticket as they were
- R4: An old config's `generatedGlobs` is read as more format.GeneratedConfig.globs without a command (FMT-002/R9): a conflict in its paths takes one side as R1 says, and the command runs only when a file the `generated` globs match conflicted
- R5: When a blocked stage's changes are stashed (PIP-008/R9), the stash leaves out every file a generated glob matches, an old `generatedGlobs` among them, and every file under `.spec/bin/`, tracked or new, and those files are put back as the branch's HEAD has them, so nothing is left uncommitted. The stash keeps everything else, new files included
- R6: When the stage's stash is applied at its next start (PIP-002/R4), a file in it that a generated glob matches or that is under `.spec/bin/`, in a stash made by an earlier version, is put back as the branch has it and never conflicts. Then, when format.GeneratedConfig.command is set, it runs once in the project root, and its output stays uncommitted with the rest of the stage's work. A command that exits non-zero refuses nothing: the generated files are put back as the branch has them, the restored files stay, the stash is dropped, the start succeeds, and stderr is "<ID>: the generated files do not rebuild after the stash: <its last three lines of output, joined by " | ">; they are as ticket/<ID> has them". When no stash was applied, or no command is set, nothing runs

- R7: The stage generated-files check (PIP-005/R8) holds "spec/generated-stage.lock" in the checkout's Git administrative directory (".git/spec/generated-stage.lock" for the primary checkout) from before it takes its first comparison snapshot until after it compares and restores the outputs. Checks in the same checkout therefore run one at a time. Each check waits up to 10 minutes for the lock. If it is still held at the deadline, the check reports "could not check generated files: another rebuild is running; run <command>" and runs no generator, test or check command. The caller follows its ordinary report refusal or hand-off rules (PIP-008/R13, PIP-018/R3, INS-020/R7). A check takes over a lock whose owning process has ended without waiting for the deadline. The new check compares against its own starting snapshot and restores its changes to that snapshot, including any outputs left by the ended check. A failed check releases a lock it acquired.
- R8: The stage generated-files check finds the checkout's real Git index (".git/index" for the primary checkout) using Git. It gives the configured command a temporary GIT_INDEX_FILE seeded with a copy of that index when one exists. It compares the tracked and unignored working tree after the command, even when the command failed. It restores changed generated outputs to their earlier working contents, recreates deleted outputs and removes new outputs, then discards the temporary index. The staging in the real index stays as it was. Stale outputs report "generated files are stale: <paths>; run <command>". A failed command reports "generated command failed: <detail>; run <command>", using its last three nonblank output lines joined by " | " when available. PIP-005/R8 governs changes outside the permitted outputs. If Git cannot identify the checkout or its index, or the check cannot capture the original tree, the check refuses with "could not check generated files; run <command>". An error preparing the temporary index reports "could not check generated files: <error>; run <command>". If the check cannot capture the resulting tree, it refuses with "could not compare generated files after running <command>". If Git fails to compare the trees or restore the outputs, it refuses with "could not compare generated files after running <command>: <Git's stderr>" or "could not restore generated files after running <command>: <Git's stderr>", respectively, with Git's stderr trimmed. These failures stop the report check before its check and test commands.
- R9: When closing a running ticket needs a stash and some staged edits are excluded (TKT-013), the close exclusively creates "<index>.lock" beside the worktree's real Git index. It uses two copies of that index. The copy used for the stash resets excluded paths to the worktree's HEAD. The copy for the worktree resets the stashed paths to HEAD and retains the excluded staging. The close installs the worktree's filtered copy by renaming the lock over the real index only after a successful Git stash push and confirmation that this push created a new close stash entry. A failure to read staged paths reports "git could not read the stash index: <Git's message>". If the close cannot acquire the index lock, prepare the copies or establish that a stash was made, it refuses with "git could not stash the stage's changes: <reason>". The reason is "no close stash was created" when Git exits 0 without output and the push creates no new entry. Failure to acquire the lock leaves the real index and pre-existing lock alone. If preparation or the stash command fails, or the close cannot establish that the push created a new close stash entry, it leaves the real index in place and releases the lock it acquired. A later close failure after the stash is handled under TKT-013/R6.

## Out of scope
- What a merge refused for any other conflict leaves untouched (WSP-006)
- When the sync runs (PIP-002) and how any other sync conflict is resolved (PIP-060)
- When a stage is stashed and restored, and how a stash that does not apply blocks the ticket (PIP-008, PIP-002)

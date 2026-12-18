---
id: TKT-014
title: Archive closed tickets from the command line
module: tickets
status: active
---
## Intent
Move closed tickets and their logs out of the active store and report which IDs moved. TKT-003/R7 and TKT-003/R8 define the archive paths, eligibility, and the archive commit.

## Behaviour
### S1: Invalid archive arguments
Given a project with a resolvable spec root
When the developer runs `spec ticket archive extra`, `spec ticket archive --all-done --before 2026-12-17` or `spec ticket archive --before 2026-02-29` through cli.Run
Then each gives cli.UsageError with cli.UsageError.message "usage: spec ticket archive [--before YYYY-MM-DD|--all-done]", a blank line and the general CLI usage on stderr, empty stdout and exit 2 (R1, CLI-005/R2)
But when the developer runs `spec ticket archive --before`, the first stderr line is "--before needs a value" and the rest of the response has the same form (R1)

### S2: Archive requires a file store
Given tickets.StoreConfig uses a tickets.CommandStore
When the developer runs `spec ticket archive`
Then stderr is "ticket archive requires a file ticket store" followed by a newline, stdout is empty and the exit code is 1 (R2)

### S3: Archive runs from the base branch
Given the file ticket folder is inside its Git repository, the configured base branch is "main", and the project is on another branch
When the developer runs `spec ticket archive --format json`
Then stderr is "run spec ticket archive from main" followed by a newline, stdout is empty and the exit code is 1 (R2)
And no ticket files move
But with "main" checked out, an eligible absorbed ticket and format.Config.baseBranch naming "origin/main", with only the remote-tracking ref of that name at the "main" tip, stderr is the configuration diagnostic from WSP-007/R6 for "origin/main" followed by a newline, stdout is empty and the exit code is 1. No file, index or ref changes (R2, WSP-004/R2)

### S4: The merge lock is already held
Given the file ticket folder is inside its Git repository, the project is on its base branch, and "TASK-101" is eligible to archive
And a merge in the same repository is holding its merge lock
When the developer runs `spec ticket archive --all-done`
Then without waiting, stderr is "another merge or ticket archive is running" followed by a newline, stdout is empty and the exit code is 1 (R3)
And the command moves no ticket files and makes no archive commit

### S5: No first commit
Given a Git repository on its configured base branch has no commits
And its file store inside the repository contains an eligible closed ticket
When the developer runs `spec ticket archive`
Then stderr is "archive requires committed tickets" followed by a newline, stdout is empty and the exit code is 1 (R4)
And the ticket files stay in the active store

### S6: A ticket to be archived has uncommitted changes
Given a Git repository on its base branch has committed the definition and log of an eligible closed ticket
And the log has a valid uncommitted edit
When the developer runs `spec ticket archive`
Then stderr is "commit changes to the tickets being archived first" followed by a newline, stdout is empty and the exit code is 1 (R4)
And the active definition and edited log stay in place and the branch does not advance

### S7: A failed archive commit is rolled back
Given a clean Git repository on its base branch has an eligible closed ticket with a committed definition and event log
And its pre-commit hook rejects the archive commit and writes "archive denied" followed by a newline to stderr
When the developer runs `spec ticket archive`
Then stderr is "archive denied" followed by a newline, stdout is empty and the exit code is 1 (R5)
And the original definition and log are back at their active paths with the same bytes, no archived copies remain, the index is unchanged and the base branch has not advanced (R5)
But when the hook rejects the commit silently, stderr is "git could not commit the archive" followed by a newline and the rollback is the same (R5)

### S8: The result names the archived tickets
Given two identical clean copies of a file-store project on the base branch, in each of which only `tickets/alpha-old/TASK-101.md` and `tickets/alpha/TASK-102.md` are eligible to archive
When the developer runs `spec ticket archive --all-done` in the first copy and `spec ticket archive --format json` in the second
Then the first stdout is "Archived 2 ticket(s): TASK-102, TASK-101" followed by a newline
And the second stdout parses to an object equal to `{"archived":["TASK-102","TASK-101"]}`
And both commands exit 0 with empty stderr (R1, R6)
And each archive leaves the moves committed with the trailer "Spec-Archive: tickets" (TKT-003/R8)
And after either archive, with no ticket now eligible, `spec ticket archive` prints only "Archived 0 ticket(s)" followed by a newline, and with `--format json` stdout parses to an object equal to `{"archived":[]}`, both with empty stderr and exit 0 (R6)

### S9: An invalid active ticket file stops the archive
Given a clean Git file store on its base branch with an eligible closed ticket "TASK-102"
And in separate copies, either `tickets/TASK-101.md` contains only "junk" or `tickets/TASK-101.events.jsonl` is a valid log with no sibling definition
When the developer runs `spec ticket archive` or `spec ticket archive --format json` in either case
Then stderr is "tickets/TASK-101.md: ticket has no YAML frontmatter" in the first case or "tickets/TASK-101.events.jsonl has no ticket definition" in the second, followed by a newline, with empty stdout and exit 1 (R7)
And no ticket files move or change and the base branch does not advance (R7)

### S10: A ticket already has an archive destination
Given a clean Git file store on its base branch has an eligible closed ticket at `tickets/TASK-101.md` and an archived definition of the same ID at `tickets/archive/2025/TASK-101.md`
When the developer runs `spec ticket archive`
Then stderr is "TASK-101 already has an archive destination" followed by a newline, stdout is empty and the exit code is 1 (R8)
And both definitions stay unchanged at their original paths (R8)

## Rules
- R1: `spec ticket archive [--before YYYY-MM-DD|--all-done]` selects all eligible tickets by default or with `--all-done`, and only eligible tickets before the supplied day with `--before` (TKT-003/R8). An extra positional argument, the two options together, or a supplied value that fails calendar-day validation gives the first stderr line "usage: spec ticket archive [--before YYYY-MM-DD|--all-done]". A bare `--before` gives "--before needs a value". Both forms have empty stdout and exit 2 (CLI-005/R2).
- R2: Archive requires a file store, else it refuses with "ticket archive requires a file ticket store". When the ticket folder is inside a Git repository, archive requires a local base branch under WSP-004/R2. If another branch is checked out, archive refuses with "run spec ticket archive from <base branch>", using the resolved local branch's short name. Each refusal writes its line on stderr with empty stdout and exit 1, including in JSON mode (S3, WSP-004/S20).
- R3: Standalone archive for a ticket folder inside its Git repository uses the repository-wide merge lock (WSP-006/R7). If it cannot take that lock, it writes "another merge or ticket archive is running" on stderr with empty stdout and exits 1 without waiting. Archive after a completion merge uses the lock the merge already holds (TKT-003/R9).
- R4: For a Git archive with moves to make, refuse without moving files if Git has no HEAD commit ("archive requires committed tickets") or if Git cannot confirm that every planned source and destination path is clean ("commit changes to the tickets being archived first"). Print the refusal on stderr with empty stdout and exit 1.
- R5: If Git cannot stage or commit the archive moves, restore the moved files and reset the affected index paths to their pre-archive state. Report Git's stderr, or "git could not commit the archive" if Git supplied no message, on stderr with empty stdout and exit 1.
- R6: Success exits 0 with empty stderr. Both formats list moved IDs in the order their definitions are encountered when reading entries in each active ticket directory in ascending name order and visiting each subdirectory when reached. Text stdout is one line "Archived <n> ticket(s)" with ": <IDs>" appended when any IDs moved, separated by comma and space, followed by a newline. JSON stdout parses to an object with only "archived", an array of the moved IDs, empty if none moved.
- R7: Validate active ticket files before moving any. If a definition or its event log fails to parse or validate, write "<file>: <messages>" on stderr. Use the definition's project-relative path and join the error messages with "; ", using "invalid ticket" if there are no messages. An event log without a sibling definition gives "<file> has no ticket definition" with the log's project-relative path. In either output format these refusals end with a newline, leave stdout empty and exit 1 before any ticket changes or archive commit.
- R8: When planning moves for archive or migration (TKT-015), refuse a ticket whose ID already has an archived definition or a planned move with "<ID> already has an archive destination". An occupied destination gives "<path> already exists" and an existing source that is not a regular file gives "<path> is not a regular file", using project-relative paths. A move whose archive root or destination year directory is a symlink to a directory gives "<dir> is not an archive directory", using the absolute path of the symlink. Each refusal writes the message and a newline on stderr, leaves stdout empty and exits 1 before any ticket files move or are rewritten.

## Out of scope
- Configured automatic archive after merge: TKT-003/R9

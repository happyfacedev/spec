---
id: TKT-003
title: Tickets as files in the repository
module: tickets
status: active
retired: [S5, S6, S7, S8, R3, R4]
---
## Intent
The file store keeps a Markdown definition and an ordered stage event log in Git. It makes active tickets available to the pipeline and retains closed tickets in an archive.

## Behaviour
### S1: The default folder
Given `spec/config.json` has no `tickets` key, so tickets.StoreConfig is a tickets.FilesStore with tickets.FilesStore.dir "tickets"
And "tickets/TASK-101.md" exists in the project root
When the developer runs `spec queue` through tickets.Queue
Then tickets.QueueResult.ready holds "TASK-101"

### S2: A folder named in the config
Given tickets.StoreConfig is a tickets.FilesStore with tickets.FilesStore.dir "work/tickets"
And "work/tickets/TASK-101.md" exists
When the developer runs `spec gate TASK-101` through tickets.Gate
Then cli.CommandResult.exitCode is 0

### S3: The --tickets option wins over the config
Given tickets.StoreConfig is a tickets.CommandStore
When the developer runs `spec queue --tickets other` through tickets.Queue
Then tickets are read from the files in "other", relative to the working directory, and the command is never run (R1)

### S4: Only Markdown files are tickets
Given the tickets folder holds "TASK-101.md", "README.txt" and "notes/TASK-102.md"
When the developer runs `spec queue` through tickets.Queue
Then the tickets read are "TASK-101" and "TASK-102", and "README.txt" is ignored (R2)

### S9: A ticket ID that is taken is never written over
Given "tickets/TASK-101.md" exists
When a new ticket "TASK-101" is saved to the store
Then saving fails with tickets.StoreRefused, saying "TASK-101 already exists" (R5)

### S10: A stage appends to the event log
Given the default format 3 file store holds a ticket definition in `tickets/TASK-101.md` and a stage event in `tickets/TASK-101.events.jsonl`
When the CLI records another stage
Then it appends exactly one JSON line with kind "stage" and the new record, leaving the first line byte-for-byte unchanged (R6)
And the next read includes both records in the same order (R6)
But when an automatic spec renumber changes a citation in a prior event, it appends the mapping and the next read shows the updated citation (R6)

### S11: An archive move preserves the closed ticket
Given the default file store holds one done ticket "TASK-101" with a stage event and an open ticket that depends on it
When `spec ticket archive --before 2026-12-17` moves the closed ticket whose final stage was on 2026-12-16
Then the definition and log for "TASK-101" move unchanged to `tickets/archive/2026/TASK-101.md` and `tickets/archive/2026/TASK-101.events.jsonl`, and its ID stays reserved (R7, R8)
And the active queue can still resolve the open ticket's dependency, and show, find and stats can still read the closed ticket (R7)
And verify-history accepts the archive move (R8)

### S12: Merge archives the ticket it completed
Given a format 3 file store and a done ticket branch whose merge passes
When the developer runs `spec merge` for that ticket
Then it and any other eligible closed tickets are archived after publication by default, using the merge's existing lock (R9, TKT-014/R3)
But with tickets.FilesStore.archiveOnMerge false the completed ticket stays in the active directory (R9)

### S13: Import old inline histories without changing ticket data
Given a file store has inline histories in its ticket definitions
When the developer runs `spec migrate tickets` and then reruns it with `--write`
Then the first run reports planned work, and the second preserves every ticket's data and the order and values of its stage records while removing their inline copies (R10)
And the second run archives eligible closed tickets, registers union merge for event logs, and updates the format version (R10)
And repeating it reports no further migration work (R10)

### S14: A malformed stage event refuses the ticket
Given a ticket has a malformed JSON line in its event log
When `spec gate` reads the ticket
Then the gate refuses its schema and lint locates the malformed line in the event file (R6)

### S15: A file-store update requires a ticket ID
Given a file ticket store
When an update is requested from the store for the ID "bad"
Then the store rejects the update with "bad is not a ticket ID" and writes no ticket changes (R11)

### S16: A ticket update already in progress is refused
Given the file ticket store in a Git repository holds "TASK-101" with an unanswered question "Q1"
And `spec/ticket-store-TASK-101.lock` in the common Git directory begins with the PID of a live process in a different worktree of the same repository
When the developer runs `spec ticket answer TASK-101 Q1 fixed` through tickets.TicketAnswer
Then the command fails without waiting for the lock, with tickets.StoreRefused, stderr exactly "TASK-101 is being updated by another process" followed by a newline, empty stdout and exit 1 (R11)
And the refused update leaves "Q1" unanswered

### S17: A file-store update outside Git
Given a project outside any Git repository has a file ticket "TASK-101" with an unanswered question "Q1"
When the developer runs `spec ticket answer TASK-101 Q1 fixed` through tickets.TicketAnswer
Then the file store records the answer "fixed" without a repository lock (R11)

### S18: An update takes over a dead owner's lock
Given the file ticket store in a Git repository holds "TASK-101" with an unanswered question "Q1"
And `spec/ticket-store-TASK-101.lock` in the common Git directory begins with the PID of a process that has ended
When the developer runs `spec ticket answer TASK-101 Q1 fixed` through tickets.TicketAnswer
Then the command takes over the lock, records the answer "fixed" and exits 0 (R11)

## Rules
- R1: The ticket folder is `--tickets <dir>` when given, else the config's tickets.FilesStore.dir, else "tickets"; with `--tickets`, a tickets.CommandStore in the config is not used
- R2: Every `.md` file under the folder is a ticket. Active reads skip ticket definitions and logs in the archive year folders.
- R5: Creating a ticket never replaces one: an ID already in the store, or an existing file at its path, is refused

- R6: A format 3 stage event is an existing history record plus kind "stage", serialized as one JSON object per line in the log beside the definition. The default log path is `tickets/<ticket>.events.jsonl`. Readers deliver records in file order. Writers append records and keep the current status and stage in the definition. A renumber event maps cited IDs in earlier records without rewriting their stored bytes. A missing log is empty. A malformed record is a ticket schema error. Init and upgrade register Git union merge for event logs.
- R7: The default archive root is `tickets/archive`. It holds definitions at `tickets/archive/<year>/<ticket>.md` and event logs at `tickets/archive/<year>/<ticket>.events.jsonl`. A different ticket folder replaces the `tickets/` prefix in all three paths. Queue, plan, next and gate use active tickets, resolving archived dependencies when needed. ID allocation, show, find, stats, lint and history verification account for archived tickets.
- R8: Archive moves done or absorbed definitions and their logs unchanged, excluding done tickets whose branch has not landed. With before, it selects tickets strictly older than the date. It uses the last stage day or, when unavailable, the last definition commit day or current day. In Git it commits exactly the moves under `Spec-Archive: tickets`, which history verifies.
- R9: After a successful completion merge, the file store archives eligible closed tickets when tickets.FilesStore.archiveOnMerge is true. The default is true in format 3 and false in older layouts.
- R10: Ticket migration previews by default. Write mode splits inline histories, archives closed tickets, registers union merge and changes the config format to 3. It preserves all ticket data and historical bypass ADRs. A repeat with the same files has no effect.
- R11: An update requested from the file store for an invalid ticket ID fails with "<id> is not a ticket ID". For a valid ID in Git, an update holds `spec/ticket-store-<ID>.lock` in the common Git directory, shared across the repository's worktrees. If another live process holds it, the update fails without waiting or writing with "<id> is being updated by another process". The update takes over a lock whose owning process has ended. Outside Git, a file-store update uses no repository lock.

## Out of scope
- Which copy of a ticket is live when its branch is checked out in another worktree or not yet merged, and where a write to it goes: WSP-004
- Making, listing and removing worktrees: workspace
- The commits a stage makes: pipeline

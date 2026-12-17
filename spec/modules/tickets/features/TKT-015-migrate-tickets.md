---
id: TKT-015
title: Preview or apply the ticket storage migration
module: tickets
status: active
retired: [S6]
---
## Intent
Report and apply the format 3 ticket migration described in TKT-003/R10, preserving the contents of existing tickets.

## Behaviour
### S1: Invalid migration arguments
Given a project with a resolvable spec root
When the developer runs `spec migrate`, `spec migrate history` or `spec migrate tickets extra` through cli.Run
Then each gives cli.UsageError with cli.UsageError.message "usage: spec migrate tickets [--write]", a blank line and the general CLI usage on stderr, empty stdout and exit 2 (R1, CLI-005/R2)

### S2: Migration requires a file store
Given tickets.StoreConfig uses a tickets.CommandStore
When the developer runs `spec migrate tickets` or `spec migrate tickets --write`
Then stderr is "ticket migration requires a file ticket store" followed by a newline, stdout is empty and the exit code is 1 (R2)

### S3: Migration requires a supported config
Given a file store with either no `spec/config.json` or a config naming format version 4
When the developer runs `spec migrate tickets` or `spec migrate tickets --write`
Then stderr is "ticket migration requires a supported spec config" followed by a newline, stdout is empty and the exit code is 1 (R2)

### S4: A held merge lock blocks writes
Given a Git repository with a valid file store and a supported config
And another live process holds the repository's merge lock
When the developer runs `spec migrate tickets` and then `spec migrate tickets --write --format json`
Then the first invocation succeeds and reports the preview (R3, R6)
And the second invocation, without waiting, writes "another merge or ticket archive is running" followed by a newline to stderr, has empty stdout and exits 1 (R3)
And the ticket files, config and attribute file are unchanged

### S5: An event log conflicts with inline history
Given a valid file store and config
And `tickets/TASK-101.md` holds inline stage records and `tickets/TASK-101.events.jsonl` holds different stage records
When the developer runs `spec migrate tickets` or `spec migrate tickets --write`
Then stderr is "tickets/TASK-101.md has both inline history and a different event log" followed by a newline, stdout is empty and the exit code is 1 (R4)
And the command leaves both files unchanged (R4)

### S7: The same ticket has two definitions
Given `tickets/TASK-101.md` and `tickets/archive/2026/TASK-101.md` are otherwise valid definitions of "TASK-101" in a file store with a supported config
When the developer runs `spec migrate tickets` or `spec migrate tickets --write`
Then stderr is "TASK-101 has more than one definition" followed by a newline, stdout is empty and the exit code is 1 (R4)
And both definitions stay where they were and remain unchanged (R4)

### S8: An event log has no definition
Given a file store with a supported config and `tickets/TASK-101.events.jsonl` but no sibling `tickets/TASK-101.md`
When the developer runs `spec migrate tickets` or `spec migrate tickets --write`
Then stderr is "tickets/TASK-101.events.jsonl has no ticket definition" followed by a newline, stdout is empty and the exit code is 1 (R4)
And the log is unchanged (R4)

### S9: A retry after writing the log finishes the migration
Given an open `tickets/TASK-101.md` in a format 2 file store still holds two valid inline stage records
And `tickets/TASK-101.events.jsonl` already contains those records in the same order, each as compact JSON with the original field order, `"kind":"stage"` as the last member and a newline after the object
When the developer runs `spec migrate tickets --write`
Then the command exits 0, leaves the log byte-for-byte unchanged and removes the inline history from the definition (R5)
And the history from `spec show TASK-101 --format json` contains each stage record exactly once in its original order (R5)

### S10: The summary reports planned or applied work
Given each run starts with an identical clean Git project with a format 2 file store containing one eligible closed ticket with one inline stage event
And no project copy has the event-log union merge attribute
When the developer runs each command below
| Command | Expected text line or parsed JSON value |
| --- | --- |
| `spec migrate tickets` | `Dry run: 1 ticket definitions, 1 stage events, 1 archived; format 3, union merge attribute (use --write to apply)` |
| `spec migrate tickets --write` | `Migrated: 1 ticket definitions, 1 stage events, 1 archived; format 3, union merge attribute` |
| `spec migrate tickets --format json` | `{"dryRun":true,"definitions":1,"events":1,"archived":1,"configChanged":true,"attributesChanged":true}` |
| `spec migrate tickets --write --format json` | `{"dryRun":false,"definitions":1,"events":1,"archived":1,"configChanged":true,"attributesChanged":true}` |
Then in text mode stdout is the given line followed by a newline, and in JSON mode stdout parses to an object equal to the given value, with empty stderr and exit 0 in either mode (R6)
And the preview runs leave the ticket files, config and attribute file unchanged (R1)
And the write runs leave the migration changes uncommitted in the working tree and Git HEAD unchanged (R5)
And after either write, another preview prints "Dry run: 0 ticket definitions, 0 stage events, 0 archived; format 3 (use --write to apply)" followed by a newline (R6)
And after either write, `spec migrate tickets --format json` produces stdout that parses to an object equal to `{"dryRun":true,"definitions":0,"events":0,"archived":0,"configChanged":false,"attributesChanged":false}` (R6)

### S11: An invalid definition or unsplittable history stops migration
Given separate copies of a file store with a supported config and no log for `tickets/TASK-101.md`
And the definition in each copy has one of the inputs below, with the other frontmatter valid in the two history cases
| Input | Stderr line |
| --- | --- |
| The whole definition is `junk` | `tickets/TASK-101.md: ticket has no YAML frontmatter` |
| `history: oops` | `history must be a list` |
| `history: [null]` | `history cannot be represented faithfully as stage events` |
When the developer runs `spec migrate tickets` or `spec migrate tickets --write` for each input
Then stderr is the given line followed by a newline, stdout is empty and the exit code is 1 (R7)
And the definition, event logs, config and attribute file are left as they were (R7)

## Rules
- R1: `spec migrate tickets [--write]` previews without writing by default. With `--write` it applies the migration in TKT-003/R10. A missing, different or extra positional argument gives "usage: spec migrate tickets [--write]" as the first stderr line, empty stdout and exit 2 (CLI-005/R2).
- R2: In either mode, refuse a command store with "ticket migration requires a file ticket store". A missing, invalid or newer-than-supported config gives "ticket migration requires a supported spec config". Each refusal prints its line on stderr, leaves stdout empty and exits 1.
- R3: In a Git repository write mode takes the shared merge lock (WSP-006/R7). If it cannot acquire the lock, it fails without waiting with "another merge or ticket archive is running" on stderr, empty stdout and exit 1. Preview does not take this lock.
- R4: In either mode, check the active and archived ticket files before writing and apply the archive planning refusals in TKT-014/R8. Refuse with "<file> has both inline history and a different event log" when an existing log differs byte-for-byte from the migrated log, "<ID> has more than one definition" for duplicate definitions, or "<file> has no ticket definition" for a log missing its sibling definition. A defensive guard refuses with "migrating <file> would change its data or body" if the proposed split parses successfully and changes the parsed ticket data or body. Each refusal prints its line on stderr with project-relative file paths, empty stdout and exit 1.
- R5: When splitting a definition with inline records, write the event log before replacing the definition. If the matching log already exists, keep it and remove the inline history when replacing the definition, so retrying the split does not duplicate records. In Git, `migrate --write` leaves its changes uncommitted in the working tree.
- R6: Success exits 0 with empty stderr. Text stdout is "<mode>: <n> ticket definitions, <m> stage events, <k> archived; format 3", with mode "Dry run" for preview or "Migrated" for write. Append ", union merge attribute" if the attribute needs to be added or updated, then " (use --write to apply)" for preview. End the text line with a newline. JSON stdout parses to an object with boolean "dryRun" (true only for preview), integer counts "definitions" (definitions with inline history to split), "events" (inline stage records), "archived" (definitions moved), and boolean "configChanged" and "attributesChanged" for the format and attribute updates respectively. Preview counts planned work, and write counts the work applied.
- R7: In either mode, a definition or its event log that fails to parse or validate gives "<file>: <messages>" as in TKT-014/R7, using the definition's project-relative path. Inline history with a non-list value other than null gives "history must be a list". An inline list that cannot be encoded and read back faithfully gives "history cannot be represented faithfully as stage events". These refusals write the message and a newline on stderr, leave stdout empty and exit 1 before writing ticket files, config or attributes.

## Out of scope
- Standalone archive: TKT-014

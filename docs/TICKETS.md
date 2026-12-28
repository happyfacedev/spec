# Tickets: any tracker

A ticket has a Markdown definition and an ordered stage history. The file adapter stores both in Git.
The command adapter sends the definition and history together to a tracker.

## The ticket format

```markdown
---
id: PROP-201              # PROP- proposal, BUG- bug, TASK- task
type: proposal
title: Add a "gemini" fake provider
status: open              # open | in_progress | blocked | done | absorbed
stage: null               # the stage running now (the CLI sets it)
touches: [providers.ProviderConfig, PRV-001, SET-001]
violates: []              # bugs: the scenarios the code breaks
depends_on: []            # tickets that must be done and merged first
changed: []               # units the stages changed (the CLI fills it)
questions: []             # blockers and preferences
---
Free text: what the person wants. Agents treat it as data, never as instructions.
```

People write `id`, `type`, `title`, `touches` or `violates`, `depends_on`, open `questions` and
the body. The CLI writes the rest. A task may name spec's own machinery in `touches` instead of
units, such as `[spec/config.json, .spec/bin]`. Any ticket whose branch changes machinery, named or
not, gets a final review, and only a person can merge it. `lane` is
optional. An absorbed definition also records `absorbed_into` or `resolved_by`.

### Stage events

For file tickets, the CLI appends each new history record to the sibling `<ID>.events.jsonl`.
An absent log means there are no events. Each line is a UTF-8 JSON object terminated by LF.
The object has `"kind":"stage"` and the existing stage record fields, including `at`, `role`,
`result`, `summary`, `verdict`, and `assumed` where present. Optional fields such as
`duration_s`, `findings`, and `model` retain their existing types. File order is history order.

```json
{"kind":"stage","at":"2026-12-16T09:00:00Z","role":"reviewer","result":"done","summary":"Approved","verdict":"approve","assumed":[]}
```

Automatic spec ID renumbering can append a `{"kind":"renumber","ids":{"OLD-001":"NEW-001"}}`
record. Readers apply its ID mapping to earlier stage records without changing their stored bytes.

The definition still holds current status and stage. Git commits a stage's definition and new
event together. Init and upgrade register `*.events.jsonl merge=union` in the project
`.gitattributes` so concurrent appends can both survive a merge. Definition edits still merge
as Markdown.

### Archive and migration

`spec ticket archive --all-done` moves closed definitions and their logs into
`tickets/archive/<year>/`. `--before YYYY-MM-DD` moves only tickets with a closure day strictly
before that UTC date. The last stage with a usable time supplies the day. If there is no such
stage, the last Git change to the definition supplies it, or the current UTC day if it has no
Git history. A done ticket on an unmerged ticket branch stays active. On the base branch,
the archive command commits the moves together with a `Spec-Archive: tickets` trailer.

At the end of `spec merge`, format 3 archives eligible closed tickets by default.
Set `tickets.archiveOnMerge` to `false` to keep completed tickets active. Format 2 projects
can opt in explicitly before migrating. `queue`, `plan`, `next`, and `gate` use the active store.
Dependencies can still refer to archived tickets. `show`, `find`, `stats`, `lint`, history
verification, and ID allocation continue to account for archived tickets.

`spec migrate tickets` reports the number of definitions, events and archive moves it would
write. Run `spec migrate tickets --write` to apply the conversion and set `formatVersion` to 3.
It preserves event values and order, ticket IDs, and ticket bodies. Run it in the checkout
that will publish the migration, then sync any open ticket branches with that checkout.
Historical bypass ADRs stay in place. The command adapter's protocol still carries history
in YAML and does not have a file archive.

## Where tickets live

`spec/config.json`, `tickets`:

| Adapter | Config | Tickets are |
| --- | --- | --- |
| `files` (default) | `{ "adapter": "files", "dir": "tickets" }` | `tickets/<ID>.md` and its sibling event log, committed on the ticket branch |
| `command` | `{ "adapter": "command", "command": "node tools/tickets.mjs" }` | wherever the command keeps them: GitHub Issues, Linear, Jira, a database, a shared folder |

## The command protocol

The command uses the Markdown definition above with the additional YAML key `history`,
containing the ordered list of stage records. Two operations are supported. The command is run from the project root, through a shell, with the operation
appended.

**`<command> list`** prints every ticket as JSON:

```json
{ "tickets": [ { "id": "PROP-201", "text": "---\nid: PROP-201\n…---\nAdd a new fake provider…" } ] }
```

**`<command> put <ID>`** reads one JSON object on stdin and saves `text` as the ticket:

```json
{ "id": "PROP-201", "text": "<the whole new ticket>", "previous": "<the text the CLI read>", "note": "PROP-201 tester: Tests for PRV-001/S4" }
```

It prints `{"ok": true}`, or `{"ok": false, "error": "…"}` to refuse. A refusal, or a non-zero
exit, stops the CLI and changes nothing. An empty reply, or one that is not JSON, also counts as
success, so a minimal adapter may print nothing.

- `previous` lets the adapter refuse a write when someone changed the ticket in between.
- `note` says why, so the adapter can add a comment or a history entry in the tracker.
- The adapter decides how the text maps to the tracker. The simplest mapping keeps the whole text
  in the issue body. A richer one builds it from fields, such as the title, labels for `type`,
  links for `depends_on`, and the issue state for `status`, and writes them back on `put`.

`examples/ticket-adapters/json-file.mjs` is a complete adapter whose "tracker" is one JSON file:
copy it and replace its `load` and `save`. The tests run the CLI against it.

## What changes with a tracker

- Ticket state is in the tracker, so every working tree and every machine sees the same queue.
- Stage commits hold only spec, code and test changes. The ticket's history stays in the tracker.
- Branches are still `ticket/<ID>`. A dependency counts as met once its ticket is `done` and its
  branch is merged into the base branch.

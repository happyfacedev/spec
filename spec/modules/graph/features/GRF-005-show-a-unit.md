---
id: GRF-005
title: Show a unit with its backlinks
module: graph
status: active
decisions: [ADR-023]
provides: [graph.Show]
writes: [graph.ShownUnit]
---
## Intent
`spec show <ID>` prints one unit exactly as its file stores it, with where it is, and then the units that point at it: what uses it and what cites it. An active decision appears under "Cited by:" as `- <decision ID> — <title>`. Nobody has to grep the spec to learn who depends on a contract. It also shows a glossary term or a ticket by name. An argument it does not know is refused with the closest known ID, and is never used for anything but a lookup.

## Behaviour
### S1: A contract, with what uses and cites it
Given the "chat-mini" fixture spec is the spec root, with the line "Explains: providers.RateLimited." in the Context of the accepted decision "ADR-002"
When the developer runs spec show "providers.RateLimited" through graph.Show
Then stdout starts with the line "modules/providers/contracts.md:40", a blank line, and the contract's section as stored, from "### providers.RateLimited" to the end of its last member
And then a blank line and "## Backlinks (generated)"
And then "Used by:" and the lines "- PRV-001 emits — Stream a reply from the active provider" and "- PRV-002 consumes — Fall back when a provider rate-limits"
And then "Cited by:" with "- ADR-002 — Fallback is opt-in per workspace", followed by the scenario citations in ID order, from "- PRV-001/S2 — Provider rate-limits" to "- PRV-002/S4 — Fallback provider not enabled"
And the command exits 0
And `spec show "providers.RateLimited.retryAfterMs"` lists the same decision line under "Cited by:" (R1)

### S2: A member shows the links to its whole contract
Given the "chat-mini" fixture spec is the spec root
When the developer runs spec show "providers.RateLimited.retryAfterMs" through graph.Show
Then stdout starts with "modules/providers/contracts.md:47", a blank line, and "#### providers.RateLimited.retryAfterMs"
And graph.ShownUnit.usedBy holds "- PRV-001 emits providers.RateLimited — Stream a reply from the active provider", naming the contract the link names (R1)

### S3: A contract shows the links to its members
Given the "chat-mini" fixture spec is the spec root
When the developer runs spec show "conversation.Message" through graph.Show
Then graph.ShownUnit.usedBy holds "- CNV-002 writes conversation.Message.content — Stop a reply mid-stream" and "- CNV-002 writes conversation.Message.meta — Stop a reply mid-stream" (R1)
And it holds "- CNV-003 reads — Export a conversation to Markdown", for the link to the whole contract
And its lines are sorted by ID, then kind

### S4: A type shows the members typed by it
Given the "chat-mini" fixture spec is the spec root
When the developer runs spec show "conversation.DeliveryMeta" through graph.Show
Then graph.ShownUnit.usedBy is the one line "- conversation.Message.meta uses — Delivery details. Type: conversation.DeliveryMeta"

### S5: An invariant, with the features that hold it and what cites it
Given the "chat-mini" fixture spec is the spec root
When the developer runs spec show "INV-001" through graph.Show
Then graph.ShownUnit.usedBy is "- CNV-001 invariants — Send a message", "- PRV-002 invariants — Fall back when a provider rate-limits" and "- SET-001 invariants — Enable providers"
And graph.ShownUnit.citedBy is "- CNV-001/S2 — Active provider disabled", "- PRV-002/R1 — The fallback is used only when it is enabled in this workspace (INV-001)", "- PRV-002/S4 — Fallback provider not enabled" and "- SET-001/S2 — Disable stops new messages to it"

### S6: A scenario is its heading and steps
Given the "chat-mini" fixture spec is the spec root
When the developer runs spec show "PRV-002/S3" through graph.Show
Then stdout is "modules/providers/features/PRV-002-fall-back-on-rate-limit.md:30", a blank line, then the lines from "### S3: Fallback provider also rate-limits" to its last step
And stdout holds no "## Backlinks (generated)", since nothing links to it

### S7: A rule is its own line
Given the "chat-mini" fixture spec is the spec root
When the developer runs spec show "PRV-002/R1" through graph.Show
Then graph.ShownUnit.text is "- R1: The fallback is used only when it is enabled in this workspace (INV-001)"
And graph.ShownUnit.citedBy is the one line "- PRV-002/S4 — Fallback provider not enabled"

### S8: A module is its whole file
Given the "chat-mini" fixture spec is the spec root
When the developer runs spec show "providers" through graph.Show
Then stdout is "modules/providers/_module.md:1", a blank line, and the whole file, from its "---" line on
And stdout holds no backlinks

### S9: A tombstone pointer is not a backlink
Given feature "SET-002" is deprecated with superseded_by "SET-001", and nothing else links to "SET-001"
When the developer runs spec show "SET-001" through graph.Show
Then stdout holds no "## Backlinks (generated)" (R2)

### S10: A glossary term, by name or alias, in any case
Given the "chat-mini" fixture spec is the spec root, whose glossary has "Message" with the alias "messages"
When the developer runs spec show "MESSAGES" through graph.Show
Then stdout is "core/glossary.md:18", a blank line, "### Message", "One entry in a conversation, with the same shape for every provider." and "Aliases: messages"
And graph.ShownUnit.type is "term", graph.ShownUnit.id is "Message" and graph.ShownUnit.status is null

### S11: Show a live ticket in text and JSON
Given "PROP-180" is running its reviewer stage in another worktree while its copy in the caller's checkout is still open
And the live ticket has dependencies, changed units, an answered question and an open preference, and four history records including a spec review verdict; one report of the running stage was refused
When the developer runs `spec show PROP-180` through graph.Show in text and with "--format json" while that stage is still running
Then both formats show graph.ShownTicket with the live ticket's ID, type, status, stage, depends_on and changed; its only graph.ShownQuestion has the open preference's id, kind and text (R3)
And graph.ShownTicket.attempts is 1, and its history contains only the last three records in their stored order, with role, result, verdict and a one-line summary each (R3)
And graph.ShownTicket.next has action "waiting", role "reviewer", and a reason holding only kind "running" and tickets listing "PROP-180"; the only other permitted member is blockers with diagnostic text (R4)
And both forms exit 0 with no stderr, and neither changes the ticket or its remaining attempts, starts or restarts a stage, or delegates work (R4)

### S12: The unit as JSON
Given the "chat-mini" fixture spec is the spec root
When the developer runs spec show "SET-002" --format json through graph.Show
Then stdout is one JSON document whose keys are, in order, "spec", "id", "type", "file", "line", "status", "text", "usedBy" and "citedBy"
And graph.ShownUnit is "id" "SET-002", "type" "feature", "file" "modules/settings/features/SET-002-manage-api-keys.md", "line" 1, "status" "active", "text" the whole file, and empty "usedBy" and "citedBy"

### S13: A backlink as JSON
Given the "chat-mini" fixture spec is the spec root
When the developer runs spec show "providers.RateLimited.retryAfterMs" --format json through graph.Show
Then graph.ShownUnit.usedBy starts with { "id": "PRV-001", "kind": "emits providers.RateLimited", "title": "Stream a reply from the active provider" }
And graph.ShownUnit.citedBy starts with { "id": "PRV-001/S2", "title": "Provider rate-limits" }

### S14: An unknown ID, with the closest known one
Given the "chat-mini" fixture spec is the spec root
When the developer runs spec show "PRV-02" through graph.Show
Then the command fails with graph.UnknownId
And stderr starts with "Unknown PRV-02. Did you mean PRV-002?", then a blank line and the usage text
And stdout is empty and the command exits 2

### S15: An unknown ID with nothing close
Given the "chat-mini" fixture spec is the spec root
When the developer runs spec show "zzzzqqq" through graph.Show
Then the command fails with graph.UnknownId
And stderr starts with the line "Unknown zzzzqqq." and holds no "Did you mean"

### S16: A well-formed ID the spec does not hold
Given the "chat-mini" fixture tickets hold no "TASK-999"
When the developer runs spec show "TASK-999" through graph.Show
Then the command fails with graph.UnknownId, and stderr starts with "Unknown TASK-999."
And the command exits 2

### S17: Shell text is never run
Given the "chat-mini" fixture spec is the spec root
When the developer runs spec show with the one argument x'; touch /tmp/pwned; ' through graph.Show
Then the command fails with graph.UnknownId, and stderr starts with the line "Unknown x'; touch /tmp/pwned; '."
And no file "/tmp/pwned" is created, and the command exits 2

### S18: No ID
Given the "chat-mini" fixture spec is the spec root
When the developer runs "spec show" with no ID through graph.Show
Then the command fails with cli.UsageError
And stderr is "usage: spec show <ID>", a blank line and the usage text, and the command exits 2

### S19: More than one word
Given the "chat-mini" fixture spec is the spec root, whose glossary has the term "Rate limit"
When the developer runs "spec show rate limit" through graph.Show, with the term as two words
Then the command fails with cli.UsageError, and stderr starts with "usage: spec show <ID>"
And the command exits 2

### S20: Show a moved scenario through its old ID
Given the "chat-mini" fixture spec is the spec root, with `modules/format/features/FMT-006-split-source.md` holding "retired: [S2]" and the moved entry on line 8: `moved: {S2: FMT-016/S1}`
When the developer runs `spec show "FMT-006/S2" --format json` through graph.Show
Then graph.ShownUnit.id is "FMT-006/S2", graph.ShownUnit.type is "scenario", graph.ShownUnit.file is "modules/format/features/FMT-006-split-source.md", graph.ShownUnit.line is 8, and graph.ShownUnit.status is "removed"
And graph.ShownUnit.text is exactly "Status: removed · Superseded by: FMT-016/S1", and graph.ShownUnit.usedBy and graph.ShownUnit.citedBy are empty

### S21: Show an open ticket without starting work
Given "TASK-101" is open and ready for its first stage, with no stages or attempts recorded and no worktree
When the developer runs `spec show TASK-101 --format json` through graph.Show
Then graph.ShownTicket.stage and graph.ShownTicket.attempts are null, graph.ShownTicket.history is empty, and graph.ShownTicket.next has only action "delegate" and role "implementer" (R3, R4)
And stdout is one JSON document, the command exits 0 and the ticket stays open without a stage or worktree (R4)

### S22: A ticket in the store does not parse
Given the live file for "TASK-101" exists in the selected store but is missing its required title
When the developer runs `spec show TASK-101` through graph.Show in text and with "--format json"
Then both invocations exit 1 with empty stdout and stderr reporting "ticket is missing required field title", not an unknown ID or a summary (R3)
But if the live copy cannot be read, both exit 1 with the read error on stderr, empty stdout and no fallback to a stale copy (R3)

### S23: Show does not mix state across report recording
Given the running tester of "PROP-202" has two refused reports and the ticket has two finished stages, as in PIP-020/S12
When the developer runs `spec show PROP-202 --format json` through graph.Show while the tester's valid report is being recorded
Then graph.ShownTicket shows either stage "tester", attempts 2 and the two earlier records, or stage null, attempts null and the three records including the new one; it never mixes the two states (R3)
And once recording finishes the second view is shown, even if the earlier count is still present (R3)

### S24: Show only counts refusals attributable to the running stage
Given "PROP-202" is running its first tester stage and its only pending count is the legacy count of two from PIP-020/S17
When the developer runs `spec show PROP-202 --format json` through graph.Show
Then graph.ShownTicket.stage is "tester" and graph.ShownTicket.attempts is 2 (R3)
But if the count could belong to an earlier recorded tester run, attempts is null, not 2 or 0 (R3)

### S25: Show a done ticket
Given "TASK-101" is done, its branch has merged, and no stage is running
When the developer runs `spec show TASK-101 --format json` through graph.Show
Then graph.ShownTicket.status is "done", stage and attempts are null, and next has only action "done" (R3, R4)
And the command exits 0 with empty stderr (R4)

### S26: Show a readable ticket when its next preview fails
Given "PROP-202" is open and its live ticket is readable, but its branch's committed spec cannot be read, as in CLI-009/S4
When the developer runs `spec show PROP-202 --format json` through graph.Show
Then graph.ShownTicket still shows the live ticket's summary; next has action "error" and blockers containing the diagnostic naming the unreadable spec, with no wait reason (R3, R4)
And the command exits 0 with empty stderr and starts nothing (R4)

### S27: Show the implementer brief's full merge-failure list without a local ticket file
Given "PROP-202" has a merge reopening with five failures, then a later reopening from `spec ticket answer --back` with no merge failures, and no done implementer or reviewer after the merge reopening
And the implementer brief's "## Merge test failures" group is cut to four entries as in PIP-013/S13
And its live ticket is available only from a command-backed tracker or the tip of its unmerged branch with no worktree, in separate cases
When the developer runs `spec show PROP-202` through graph.Show in text and with "--format json"
Then in both formats graph.ShownTicket.mergeFailures holds the same five entries in the same order as the uncut group, despite the later reopening (R3, WSP-010/R4, PIP-012/R2)
But once a done implementer is recorded and the brief would omit the group, both formats omit the field (R3, WSP-010/R4, PIP-012/R2)

## Rules
- R1: A contract and its members reach each other: a link to the whole contract shows on each member, and a link to a member shows on the contract. A "Used by:" line names the target when it differs from the shown unit.
- R2: A `superseded_by` link is not a backlink.
- R3: A ticket ID shows the live ticket from the selected store (WSP-004/R1), not its raw file or backlinks. A matching spec unit retains its existing output. If the live ticket does not parse or cannot be read, exit 1 with empty stdout and report its schema or read error on stderr. Keep list order; keep only unanswered questions, including preferences, and at most the last three history records, oldest of those first. Missing dependency, changed, question and history lists are empty. Attempts are this stage run's report refusals as in PIP-020/R10; no running stage or no attributable count gives null, not zero. During recording, stage, history and attempts must agree on whether the report has been recorded. Show graph.ShownTicket.mergeFailures in full in text and JSON, independently of the history limit.
- R4: Show the read-only preview (no start) of what `spec next` would decide for the named ticket. Include only action, role when known, reason with the wait kind and any wait ticket IDs, and blockers as diagnostic text. Never include task, advance, worktree, branch, model, effort, skipped or missingModels, even for a running wait. Do not start, restart, sync or create a worktree. The preview is information, not authorization (INV-022); a wait or error does not change exit 0 for a successfully read ticket.

## Out of scope
- Showing a unit through the skill loader (`/<name>-spec <ID>`): pipeline (`spec brief`)
- Tickets that name the unit in `touches` or `violates`: they are not backlinks

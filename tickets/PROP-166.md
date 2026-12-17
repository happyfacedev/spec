---
id: PROP-166
type: proposal
title: Recording a spec stage sets the ticket's changed list from the branch diff, so units the branch no longer edits drop out
status: open
stage: null
touches: [PIP-008, PIP-023]
violates: []
depends_on: []
changed: []
questions: []
---
Seen on PROP-118 (2026-12-05). A spec-writer narrowed its branch to ADR edits only (reverting edits to about 25 features), but the recorded changed list only ever grows, so it kept every feature and the tester owed coverage for 1,143 scenarios until a person edited the ticket file by hand. PROP-147 covers a retired scenario leaving the list; this is the general case. The owner is away; decisions are written here.

What I want: recording a spec-writer stage recomputes tickets.Ticket.changed from the branch's spec diff against the merge base: units the branch adds, edits or removes, plus the providers PIP-008/R7 adds. A unit the branch no longer differs on drops out. The advance output names units that dropped out. Code-stage recording keeps today's rule.

Must still hold: a unit a later stage needs (an explicit touches entry) is never removed by this; the recomputed list is what the tester's coverage and overlap use.

From PROP-147: A retired scenario leaves the ticket's changed list, and PIP-023/S3 names every case with no selected run

Two small issues from PROP-115 (2026-11-30). The owner is away; decisions are written here.

1. PROP-115's spec-writer retired WSP-010/S11 in a later round, but the ticket's `changed` list kept it. The tester was then expected to name a mutation for a scenario that no longer exists, while the report validator refuses IDs that are not scenarios. What I want: when a recorded spec stage retires a scenario or rule, recording removes that ID from the ticket's `changed` list, and the tester's required-mutation list never contains a retired ID.

2. PIP-023/S3 says selected-run coverage needs the full report when there are "no in-project paths to select", but PIP-026/R1-R2 also run only the full command when any changed path lies outside the project root. What I want: PIP-023/S3 says "when there is no selected run (no changed path, or any changed path outside the project root)". Wording only, behaviour unchanged.

---
id: PROP-166
type: proposal
title: Recording a spec stage sets the ticket's changed list from the branch diff, so units the branch no longer edits drop out
status: open
stage: null
touches: [PIP-008, PIP-023, FMT-002]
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

From PROP-157: The implementer's tests-only hand-off limit is set in the config and defaults to four

Field report from astro (notes 44, 32), 2026-12-01, and seen on this repository (PROP-136 used both hand-offs on fixture fixes). The owner is away; decisions are written here.

An implementer may hand a ticket back to the tester at most twice (PIP-008/R13); a third is stashed with a question for a person. Three astro tickets hit that limit on one-line fixture edits, turning trivial test fixes into person work.

What I want: `spec/config.json` may set `maxHandoffs` (an integer 1 to 10, default 4). PIP-008/R13's "two implementer records with blockers" becomes "maxHandoffs". The implementer's brief and the hand-off output say how many hand-offs remain ("hand-off 2 of 4"). The role prompts that state the limit (implementer and tester, PIP-008/R15) say "the configured limit (default four)" instead of "two". Lint reports a value out of range; `spec config set maxHandoffs` accepts it.

Must still hold: a hand-off whose changes touch a test or spec file, fail a check command or leave a SPEC-STUB is still refused; the limit still exists, and reaching it still blocks the ticket on a person with the work kept.

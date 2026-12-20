---
id: PROP-166
type: proposal
title: Recording a spec stage sets the ticket's changed list from the branch diff, so units the branch no longer edits drop out
status: done
stage: null
touches: [PIP-008, PIP-023, FMT-002]
violates: []
depends_on: []
changed: [ADR-088, FMT-002/R20, FMT-002/S33, INS-001, PIP-008, PIP-008/R3, PIP-008/R7, PIP-008/R13, PIP-008/R15, PIP-008/S8, PIP-008/S19, PIP-008/S28, PIP-008/S30, PIP-023/S3, PIP-029/S5, PIP-035, PIP-036/S23, TKT-005, format.Config, format.Config.maxHandoffs, tickets.Ticket, tickets.Ticket.changed]
questions:
  - id: Q1
    kind: blocker
    text: PIP-008/S8 requires advance to record a done writer report listing an existing but unedited providers.ProviderConfig in pipeline.Report.changed. PIP-038/R1 and R3 and PIP-037/R1 require advance to refuse that same report as structural. The current CLI refuses it before recording. Resolve whether the admission check applies to this report.
    default: null
    cites: [PIP-008/S8, PIP-008/R3, PIP-038/R1, PIP-038/R3, PIP-037/R1, pipeline.Report.changed]
    answer: "Owner: the admission check applies. PIP-008/S8 now says the report's changed list names only units the branch edits (PIP-038/R1); a report claiming an unedited unit is still refused before recording. Fixed in 619a820b on the ticket branch."
    raised_by: tester
  - id: Q2
    kind: blocker
    text: PIP-008/S8 exempts restored PRV-001/S3 from coverage, while retained PRV-001/S4 keeps PRV-001 in tickets.Ticket.changed scope and PIP-006/R1 requires every scenario in that feature to have a test. Resolve how coverage treats a live scenario dropped from changed when its feature remains in scope.
    default: null
    cites: [PIP-008/S8, PIP-006/R1, tickets.Ticket.changed]
    answer: "Owner: a scenario dropped from changed owes no mutation and no new test; coverage of a feature still in scope follows PIP-006/R1 as before (PRV-001/S3's existing test counts). S8 updated in 619a820b."
    raised_by: tester
---
Seen on PROP-118 (2026-12-05). A spec-writer narrowed its branch to ADR edits only (reverting edits to about 25 features), but the recorded changed list only ever grows, so it kept every feature and the tester owed coverage for 1,143 scenarios until a person edited the ticket file by hand. PROP-147 covers a retired scenario leaving the list; this is the general case. The owner is away; decisions are written here.

Recording a done spec-writer stage replaces tickets.Ticket.changed with the units the stage tree adds, edits or removes against the ticket branch's merge base under PIP-046/R1, plus the providers PIP-008/R7 still requires. Advance names dropped IDs. Other done stages still accumulate reported changes and blocked stages leave the list alone.

Preserve live entries explicitly declared in touches and keep the declaration itself. Tester coverage and mutations follow the remaining live scope under the existing rules. Direct overlap still uses committed edits and declared work under PIP-031/R1 and TKT-011/R9. The refreshed list supplies its fallback scope when the diff is unreadable.

From PROP-147: A retired scenario leaves the ticket's changed list, and PIP-023/S3 names every case with no selected run

Two small issues from PROP-115 (2026-11-30). The owner is away; decisions are written here.

1. PROP-115's spec-writer retired WSP-010/S11 in a later round, but the ticket's `changed` list kept it. The tester was then expected to name a mutation for a scenario that no longer exists, while the report validator refuses IDs that are not scenarios. What I want: when a recorded spec stage retires a scenario or rule, recording removes that ID from the ticket's `changed` list, and the tester's required-mutation list never contains a retired ID.

2. PIP-023/S3 says selected-run coverage needs the full report when there are "no in-project paths to select", but PIP-026/R1-R2 also run only the full command when any changed path lies outside the project root. What I want: PIP-023/S3 says "when there is no selected run (no changed path, or any changed path outside the project root)". Wording only, behaviour unchanged.

From PROP-157: The implementer's tests-only hand-off limit is set in the config and defaults to four

Field report from astro (notes 44, 32), 2026-12-01, and seen on this repository (PROP-136 used both hand-offs on fixture fixes). The owner is away; decisions are written here.

An implementer may hand a ticket back to the tester at most twice (PIP-008/R13); a third is stashed with a question for a person. Three astro tickets hit that limit on one-line fixture edits, turning trivial test fixes into person work.

Projects can set `maxHandoffs` in `spec/config.json` to an integer from 1 to 10, with default 4. The implementer's brief and successful text advance output show progress as "hand-off 2 of 4". The limit comes from committed base policy under PIP-046. The role prompts for implementer and tester describe the configured limit (default four). Lint reports invalid values and `spec config set maxHandoffs` accepts valid values.

Keep the existing refusals for test or spec edits, check failures and SPEC-STUB, including the tester-owned diagnostic exception under PIP-057/R1. After the limit the next tests-only blocker asks a person and keeps the work. Use the existing stage checks and overlap policy. The config key adds no test run or protocol gate.

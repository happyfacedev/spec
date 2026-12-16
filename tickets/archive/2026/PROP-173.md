---
id: PROP-173
type: proposal
title: '"Overlap through a contract compares members: changing one config key waits only for users of that key"'
status: done
stage: null
touches: [TKT-011, GRF-008]
violates: []
depends_on: []
changed: [GRF-008/S1, GRF-008/S2, GRF-008/S3, GRF-008/S4, GRF-008/S5, GRF-008/S6, GRF-008/S7, GRF-008/S8, GRF-008/S9, GRF-008/S10, GRF-008/S11, GRF-008/S12, GRF-008/S13, INV-022, PIP-002/R2, PIP-002/S15, PIP-008/R7, PIP-008/S19, PIP-013/S11, PIP-027/S1, PIP-027/S3, PIP-027/S6, PIP-027/S7, PIP-031, PIP-031/R1, PIP-031/R2, PIP-031/R3, PIP-031/S1, PIP-031/S2, PIP-031/S3, PIP-031/S4, PIP-031/S5, PIP-031/S6, PIP-031/S7, PIP-031/S8, PIP-031/S9, PIP-031/S10, PIP-031/S11, PIP-031/S12, PIP-031/S13, TKT-011, TKT-011/R2, TKT-011/R3, TKT-011/R9, TKT-011/S3, TKT-011/S6, TKT-011/S20, TKT-011/S22, TKT-011/S28, WSP-004/S9]
questions:
  - id: Q1
    kind: blocker
    text: 'The implementer stage ended with an invalid report: tests fail (exit 1): PIP-025/S6 Time spent waiting for a test-run turn is in the duration; TKT-013/S7 Closing overlaps a start, report or second close. Its changes are kept in git stash "PROP-173 implementer: blocked"; the next implementer stage gets them back. Answer to resume.'
    default: null
    cites: []
    answer: "Resume: the two failures are timing-sensitive tests (PIP-025/S6, TKT-013/S7) run at load average ~29; the full suite passed in the implementer's own run. Rerun the implementer stage to verify them and record again at low load."
    raised_by: implementer
---
Refiled from PROP-144 (2026-12-05) to break a merge-order deadlock (BUG-005): PROP-144 had started first, so PROP-140 (done, approved) could not merge before it, while PROP-144's spec-writer could not start until PROP-140 merged. PROP-144's spec work, reviewed over three rounds, stays on ticket/PROP-144; the new writer starts from that diff (git diff main...ticket/PROP-144 -- spec/) and applies the open spec-review decisions.

Field report, seen live while running this repository's own queue (2026-11-29) and in astro (notes item 11c). The owner is away; decisions are written here.

Nearly every ticket adds or changes one key of format.Config, and nearly every feature reads some member of format.Config. Plan and stage start count reading format.Config.maxParallel as reaching all of format.Config, so a ticket that adds format.Config.budgets (PROP-119) must wait for a ticket working on CLI-007 (PROP-136), with the reason "reads format.Config.maxParallel ← format.Config". In one evening five unrelated tickets queued behind one. Overlap is computed on the whole contract even where every step names a member (`spec impact` already keeps field-level reach narrow, per WORKFLOW.md).

What I want: when a ticket's changes to a contract are confined to named members (it adds, changes or removes `<module>.<Name>.<member>` units and does not change the contract's own text), overlap through that contract reaches only features and tickets that use one of those same members, or that use the contract as a whole (name it without a member, or list it whole in frontmatter). Adding a new member reaches only features that use the contract as a whole. `spec plan`, `spec next` and stage start use this same rule, and their reason text names the member ("reads format.Config.budgets").

Must still hold: a ticket that changes a contract's own text, removes it, or changes a member another feature uses still serializes exactly as today; two tickets that both add members to the same contract still wait for each other only if they add the same member name (new member IDs would collide); scenario- and rule-number collisions within a feature still serialize. TKT-011 is at 250 lines: put new scenarios in a new tickets feature.

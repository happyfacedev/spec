---
id: PROP-172
type: proposal
title: A feature in scope only through a changed contract member needs tests only for scenarios citing that member
status: absorbed
resolved_by: ecee3582f8dc6f56f83327292016fd5a439463cf
stage: null
touches: [TKT-008, PIP-006]
violates: []
depends_on: []
changed: []
questions: []
---
Refiled from PROP-156 (2026-12-05) to break a merge-order deadlock: PROP-156 had started first, so PROP-140 (done, approved) could not merge before it, while PROP-156's spec-writer could not start until PROP-140 merged. Its spec-writer's earlier work stays on ticket/PROP-156; the new writer starts from that diff (git diff main...ticket/PROP-156 -- spec/) and applies the spec-review decisions below.

Field report from astro (note 43), 2026-12-01. The owner is away; decisions are written here.

PROP-143 added one member to host-protocol.Hello.capabilities. The scope check added PRO-001, the feature that provides Hello, to `changed`, and the tester record was refused with "no test covers PRO-001/S2" through S7, scenarios describing months-old behaviour the ticket does not touch. Each such widening costs an attempt and forces backfill tests outside the ticket's intent.

What I want: when a feature is in a ticket's scope only because it provides, writes or emits a contract whose change is confined to named members (and the feature's own text did not change on the branch), the tester's coverage check (PIP-006/R1) requires a named test only for that feature's scenarios whose steps cite one of the changed members (or the contract as a whole). Its other scenarios are reported once as a warning, "PRO-001/S2 has no test named for it (not required: PRO-001 is in scope only through host-protocol.Hello.capabilities)", and never refuse.

Must still hold: a feature whose own text changed, or that the ticket names in touches, keeps today's full coverage rule; a contract change that is not confined to members keeps today's rule; scope gaps (TKT-008/R5) still require the feature in scope.

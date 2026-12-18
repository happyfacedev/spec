---
id: PROP-245
type: proposal
title: A ticket that cites a unit only an open ticket introduces waits for that ticket
status: open
stage: null
touches: [TKT-011, TKT-008]
violates: []
depends_on: []
changed: []
questions: []
---
On 2026-12-17 `spec plan` offered PROP-242 and PROP-243 as ready to start, but both extend units (INS-013/S36, INS-007/R2 and S14 to S17) that exist only on PROP-224's unmerged branch. Each spec-writer stage spent a run discovering this and ended blocked. When a ticket's touches or body cite a unit that is missing on the base branch but is introduced by another open ticket's recorded spec stage, treat that ticket as an implicit dependency: `spec plan` lists it with an after line naming the introducing ticket and the unit, `spec next` waits with a dependency reason, and the ticket gate names it. A cited unit that no open ticket introduces stays the existing unresolved-unit refusal.

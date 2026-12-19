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
On 2026-12-17 `spec plan` offered PROP-242 and PROP-243 as ready even though they needed units from PROP-224's then-unmerged spec. Both spec writers discovered the dependency only after starting.

When a full unit ID in a ticket's `touches` or body is absent from the configured base and exactly one other ticket has a verified introduction in its recorded, unmerged spec work, use the existing dependency wait for the next stage. This includes a done introducer awaiting merge. `spec plan` names the introducer and the cited unit in its after reason, `spec gate` reports a dependency blocker, and `spec next` and direct stage start use the same gate decision. The wait clears when the unit reaches the base. Missing declared scope without a verified introducer still gets the existing unresolved-unit refusal.

PROP-258 reserves IDs before authoring. A reservation alone supplies no definition. PROP-244 already limits overlap admission to direct overlaps, so this change adds only the citation-based dependency.

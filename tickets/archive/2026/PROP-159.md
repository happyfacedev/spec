---
id: PROP-159
type: proposal
title: A removal ticket may touch what its own branch removes, and dropping a retired unit from a rule needs no scenario
status: absorbed
resolved_by: ADR-085
stage: null
touches: [TKT-008, PIP-007]
violates: []
depends_on: []
changed: []
questions: []
---
Field report from astro (notes 50, 64), 2026-12-02 and 2026-12-04. The owner is away; decisions are written here.

1. The gate refuses a ticket whose touches names a removed unit. A removal proposal touches what it retires, so once its own spec-writer marks those units removed, `spec next` and `ticket advance` refuse ("is not ready"), while `spec gate` from main still says ready, hiding the cause. Three astro tickets hit it; leads dropped the retired IDs from touches by hand.
2. check-report refuses "R changed, but no scenario that shows it did" even when a rule only lost a clause naming a unit the same ticket retires. Writers added cosmetic scenario rewordings to satisfy it, which spec review then flagged as unrequested, costing a round.

What I want:
1. The gate's removed-unit check (TKT-008/R2) skips a unit in touches or violates whose `status: removed` (or retirement in its feature's `retired:` list) was made by this ticket's own branch since its merge base; it still refuses a unit that was already removed on the base.
2. The rule-to-scenario check (PIP-007/R3) accepts a changed rule without a changed citing scenario when the rule's diff only deletes text, and every unit ID in the deleted text is one this ticket retires or removes.

Must still hold: work never starts on a unit removed before the ticket; any rule change that adds or alters text still needs a scenario that shows it.

From PROP-160: check-report tells a spec-writer that a unit new on its branch belongs under changed, not touches

Field report from astro (note 60), 2026-12-03. The owner is away; decisions are written here.

A spec-writer added four contracts and listed them in both touches and changed. Lint, impact and check-report all passed in the worktree. After the record, `spec next` refused with four "unresolved ... does not exist" blockers, because touches is resolved against the base branch. The lead had to move the IDs by hand.

What I want: the spec-writer's done check (check-report and ticket advance) resolves the ticket's touches and violates against the base branch exactly as `spec next` does, and for each ID that exists only on this branch refuses with the field problem "<ID> is new on this branch: list it under changed only, and keep its existing parent (<parent ID>) in touches". It is a field problem (no test run).

Must still hold: an ID unknown on both branches is still refused as unresolved; touches entries that exist on the base are unaffected.

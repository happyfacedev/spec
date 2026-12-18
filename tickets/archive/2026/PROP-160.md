---
id: PROP-160
type: proposal
title: check-report tells a spec-writer that a unit new on its branch belongs under changed, not touches
status: absorbed
absorbed_into: PROP-159
stage: null
touches: [PIP-007, TKT-008]
violates: []
depends_on: []
changed: []
questions: []
---
Field report from astro (note 60), 2026-12-03. The owner is away; decisions are written here.

A spec-writer added four contracts and listed them in both touches and changed. Lint, impact and check-report all passed in the worktree. After the record, `spec next` refused with four "unresolved ... does not exist" blockers, because touches is resolved against the base branch. The lead had to move the IDs by hand.

What I want: the spec-writer's done check (check-report and ticket advance) resolves the ticket's touches and violates against the base branch exactly as `spec next` does, and for each ID that exists only on this branch refuses with the field problem "<ID> is new on this branch: list it under changed only, and keep its existing parent (<parent ID>) in touches". It is a field problem (no test run).

Must still hold: an ID unknown on both branches is still refused as unresolved; touches entries that exist on the base are unaffected.

---
id: PROP-144
type: proposal
title: "Overlap through a contract compares members: changing one config key waits only for users of that key"
status: absorbed
absorbed_into: PROP-173
stage: null
touches: [TKT-011, GRF-008]
violates: []
depends_on: []
changed: []
questions: []
---
Field report, seen live while running this repository's own queue (2026-11-29) and in astro (notes item 11c). The owner is away; decisions are written here.

Nearly every ticket adds or changes one key of format.Config, and nearly every feature reads some member of format.Config. Plan and stage start count reading format.Config.maxParallel as reaching all of format.Config, so a ticket that adds format.Config.budgets (PROP-119) must wait for a ticket working on CLI-007 (PROP-136), with the reason "reads format.Config.maxParallel ← format.Config". In one evening five unrelated tickets queued behind one. Overlap is computed on the whole contract even where every step names a member (`spec impact` already keeps field-level reach narrow, per WORKFLOW.md).

What I want: when a ticket's changes to a contract are confined to named members (it adds, changes or removes `<module>.<Name>.<member>` units and does not change the contract's own text), overlap through that contract reaches only features and tickets that use one of those same members, or that use the contract as a whole (name it without a member, or list it whole in frontmatter). Adding a new member reaches only features that use the contract as a whole. `spec plan`, `spec next` and stage start use this same rule, and their reason text names the member ("reads format.Config.budgets").

Must still hold: a ticket that changes a contract's own text, removes it, or changes a member another feature uses still serializes exactly as today; two tickets that both add members to the same contract still wait for each other only if they add the same member name (new member IDs would collide); scenario- and rule-number collisions within a feature still serialize. TKT-011 is at 250 lines: put new scenarios in a new tickets feature.

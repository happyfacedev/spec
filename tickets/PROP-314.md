---
id: PROP-314
type: proposal
title: Narrow recorded overlap for prose and list edits
status: open
stage: null
touches: [PIP-031/R1]
violates: []
depends_on: []
changed: []
questions: []
---
Clustr's process review found feature and module holds caused by description-only edits. PIP-031/R1 currently treats feature intent, frontmatter and other unnumbered prose as a whole-feature edit, and a module page edit as an edit to every feature in the module.

With a readable committed spec diff, compare prose-only edits to a module page against edits to that same page. Treat a feature's intent or other prose-only edits as edits to that prose, without making disjoint numbered edits to the feature wait. Compare frontmatter lists entry by entry so changes to different entries can proceed and changes to the same entry still overlap. Count replacing a Rules section's `None` placeholder with its first numbered rule as a numbered addition, not a feature-wide edit. Keep broad overlap for whole-unit structural changes and the conservative fallback for unavailable evidence.

Related to PROP-310, which relies on the current whole-module interpretation in its unreadable-diff fallback. Reconcile what evidence the fallback can use without adding module IDs to `tickets.Ticket.changed`. This is separate from the wait-order deadlock in PROP-311.

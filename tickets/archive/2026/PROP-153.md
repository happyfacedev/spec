---
id: PROP-153
type: proposal
title: Sync and merge resolve a conflict in the invariants file when each side only adds whole invariants
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-002, WSP-006, FMT-009]
violates: []
depends_on: []
changed: []
questions: []
---
Field report from astro (notes 38, 52, 17b), 2026-11-30 and 2026-12-02. The owner is away; decisions are written here.

Every new invariant is appended to spec/core/invariants.md, so two tickets that each add one always conflict there. The resolution is always "keep both, in ID order", but spec stops with "a person must merge", costing a round trip and, at merge time, a gate slot. Astro worked around it with a union merge driver, which once kept two invariants both numbered INV-053 (each ticket picked the next free number independently), glued together without a blank line.

What I want: when a sync (stage start) or `spec merge` conflicts in spec/core/invariants.md, and every conflict hunk consists only of whole `### INV-<n>:` blocks that one side added (no edit to a block both sides have), spec resolves it by keeping every block once, ordered by ID number, separated by one blank line, and continues; it says on stderr "resolved spec/core/invariants.md: kept INV-033 and INV-034 from both sides". If both sides added a block with the same ID and different text, spec does not resolve it: the existing sync-conflict wait or merge refusal names the duplicate ID and says "renumber this ticket's INV-053 to INV-<next free> in its branch". Any other conflict in the file is left to a person as today.

Must still hold: an edit to an existing invariant on both sides is never auto-resolved; lint runs on the result as it does today (a malformed result is refused, not committed); nothing else in the spec is auto-merged by this rule.

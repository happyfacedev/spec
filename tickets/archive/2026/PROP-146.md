---
id: PROP-146
type: proposal
title: Recording refuses a widened scope that adds to a feature another started ticket also adds to
status: absorbed
absorbed_into: PROP-170
stage: null
touches: [PIP-008, TKT-011]
violates: []
depends_on: []
changed: []
questions: []
---
Seen live on this repository, 2026-11-30 (and astro notes item 24). PROP-134's spec-writer started when it overlapped nothing, then its report widened scope ("scope: added PIP-009, PIP-024 to changed") and it wrote new PIP-008 scenarios. PROP-115 was running and also adding PIP-008 scenarios. Both took PIP-008/S26; the collision surfaced only as a merge conflict when PROP-134 synced after PROP-115 merged, and a person had to renumber by hand. The overlap check that prevents exactly this runs only at stage start, on the scope known then. The owner is away; decisions are written here.

What I want: when `ticket advance` records a report whose changes add new scenario or rule numbers to a feature (or new members to a contract, or a new invariant/decision ID) that another started, unmerged ticket's branch also adds to, it refuses the report before running any tests, naming the other ticket, the feature and the colliding IDs, and tells the role to pick IDs above the other ticket's ("PIP-008/S26 is also new on ticket/PROP-115; take S27") — the same shape the INV-ID check already uses. When the IDs do not collide but the widened scope now conflicts with a started ticket, advance records the report and prints which tickets the widened scope now waits for or holds back.

Must still hold: a refusal for a collision is a field problem (no test run, and it does not use a test-check attempt once PROP-133 lands); scopes that widen onto features no other started ticket changes record as today.

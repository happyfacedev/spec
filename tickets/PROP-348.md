---
id: PROP-348
type: proposal
title: A brief holds the screens the ticket needs, and never drops the ticket's own rules to make room
status: done
stage: null
touches: [PIP-012]
violates: []
lane: build
depends_on: []
changed: [PIP-013, PIP-013/R3, PIP-013/R6, PIP-013/R9, PIP-013/R11, PIP-013/S4, PIP-013/S11, PIP-013/S17, PIP-013/S19, PIP-013/S20, PIP-013/S21]
questions: []
---
Measured in Clustr on 29 December, over 371 implementer briefs of three days: 48% of their text is `## Screens`. `scopeFor()` in `src/core/brief.ts` takes every screen that any feature in scope links, and `Shrink` has 16 steps, none of them for screens. So the ticket's own scenarios, the invariants and the contracts are cut first: a review of the briefs since 27 December found that 82% of the implementer briefs held none of their scenarios in full, and that 85% of the screens were never named in the ticket. The agents then fetch the missing units one by one. Approved by Alex on 29 December.

Wanted:
1. A screen comes in full only if the ticket names or changes it, or if a scenario or rule that the brief gives in full cites it. Every other linked screen is listed by ID and title, with the usual hint to `spec show`.
2. Screens shrink before the ticket's own units do. Over the budget, screens that the ticket does not change are listed by title before any core scenario, rule, invariant or contract of the ticket is cut.
3. The scenarios and rules that the ticket adds or changes stay in full in the briefs of spec-review, tester, implementer and reviewer as long as anything else can still be cut. If they alone are over the budget, they stay all the same, as the agent needs them in any case.
4. The tester's default budget is 6,000 tokens in place of 4,000, or none is needed for it because of 3: choose the simpler one and say why.

Verification: tests on briefs with several linked screens; and in the report, the sizes and the kept units of five real Clustr briefs before and after (Clustr is at `/Users/alexpavelm/dev/happyface/clustr`, read only).

Keep it lean: no new setting if the order of cutting does it.

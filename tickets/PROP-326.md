---
id: PROP-326
type: proposal
title: Moving screen text or renaming a screen reference needs no scenario or test change
status: open
stage: null
touches: [PIP-007/R3, PIP-007/R4, PIP-014/R2, PIP-006/R1]
violates: []
depends_on: []
changed: []
questions: []
---
Reported by the Clustr orchestrator on 2026-12-23. Filed for later: build it after PROP-324, and only when asked.

Clustr tried to split its one screen, UI-001, into six screen files word for word (Clustr PROP-105 and PROP-106, both since given up). Nothing about the product changed, yet the move could not land without touching tests:

- The spec-writer's check refused with "UI-001 changed, but no scenario that shows it did" and "WSP-001/R3 changed ... change them to show the new rule" (PIP-007/R3). So every scenario citing the screen had to be edited.
- Each edited scenario then needed a test the branch added or changed (PIP-006): 44 tests for no behaviour change.

Wanted: when a screen's text only moves to another screen, or a rule or scenario only changes which screen it refers to, with the same sentences, and nothing is left to re-verify, spec treats it as a move. A move, like today's rewording (PIP-007/R4, PIP-014/R2), requires no scenario change and no new or changed test.

Points for the spec-writer:

- spec works out a move from the committed diff, never from what a report or ticket claims (INV-022).
- A sentence that was dropped, added or edited on the way is not a move, and the unit it belongs to is checked as today.
- A scenario step whose only difference is the screen ID it names has to count as unchanged too; otherwise the 44 tests come back through that route.
- The brief should name a move as such, so the spec review checks that nothing was lost.

Why it matters: splitting one big screen file is a way to let more tickets run side by side. PROP-324 covers much of the same need, so this is less urgent once that lands.

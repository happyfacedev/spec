---
id: PROP-295
type: proposal
title: A failed passed-mark write never lets a merge pass a waiter twice
status: open
stage: null
touches: [PIP-039, INV-016]
violates: []
depends_on: []
changed: [INV-016, PIP-039/R1, PIP-039/R3, PIP-039/S14, PIP-039/S21, PIP-039/S23, PIP-039/S24, PIP-039/S25, PIP-039/S26]
questions: []
---
From process review 2026-12-20-2, section 3 item 2. After PROP-287 (merge 147dd28f): src/io/test-turn-request.ts:218-230 swallows a failed write or rename of a <pid>.passed mark, then src/io/test-run-turn.ts:871-880 still admits the merge, so the bound in PIP-039/R3 (and models/workspace/turns.qnt:763, which assumes marking succeeds) can be broken and a waiter passed again. Also lines 68, 141 and 199 omit the lower-PID tie break used for ordering when deciding whom to mark, and lines 182-214 keep a dead request/mark pair after a conclusive process inspection (the parked S21 concern). Specify and model: if publishing a mark fails, the merge releases its provisional turn and defers; one time-then-PID comparator for ordering and marking; dead request+mark pairs removed after conclusive inspection. Tests: a failed second mark write, equal request timestamps, a dead waiter with both files intact. Also fix the two stale comments in src/io/test-run-turn.ts (lines ~264 and ~831) flagged by the PROP-285 and PROP-287 reviews. Trust gap in the turn protocol (D20).

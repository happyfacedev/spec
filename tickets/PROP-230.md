---
id: PROP-230
type: proposal
title: A merge takes the next test turn ahead of stage runs, and waiting runs are served in the order they asked
status: open
stage: null
touches: [PIP-009]
violates: []
depends_on: []
changed: []
questions: []
---
Measured on 2026-12-16: with maxTestRuns 1 and 8 tickets in flight, `spec merge` waited up to 6,727 s for a test turn while stage runs took it ahead of it (it has no place in line), and two merges gave up. A merge is the only step that delivers work, so it is the constraint to protect (theory of constraints; Google TAP and Uber SubmitQueue give the integration run priority). Want: (1) a waiting `spec merge` gets the next free turn before any waiting stage run; (2) among runs of the same kind, the one that asked first goes first, and a waiter that dies loses its place. This takes over part (2) of PROP-222 (order of waiting runs); PROP-222 part (1) (a run whose turn is freed before it starts) stays with it. Keep the turn limits, nested runs and stale-record reaping as they are, and keep the turns model (models/workspace/turns.qnt) in step: it should get a witness that a waiting merge runs next.

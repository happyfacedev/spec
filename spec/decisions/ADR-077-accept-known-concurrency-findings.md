---
id: ADR-077
title: "Accept four known findings of the concurrency model"
status: accepted
---
## Decision
Accept four `known` entries in `models/workspace/concurrency.gate.json`: the gate may report these four invariants of `concurrency.qnt` violated, and
only these. Each is an addition against `main`, which holds no models, so each needs a person's approval; the digest is what
`npm run models -- --guard <base>` prints after `approval required`.

approves: 21c51c452afd300da3ac06167e796f737ae2073ebdb12c3ae34a98d0a3ce219d  inv_runningReportStrict: by design (CLI-009/R1), a loser of a start race reports running before the winner marks the ticket
approves: 0f75dad42636039c1ab8d7cb3fb4fb2760eadcc4225f7b50df0124e9fc245e45  inv_noHalfStart (C5): a kill between the running mark and the start record blocks overlapping work until --restart (CLI-007/R10)
approves: e08fa3d1659f53d49f782233e3e0527f3baf7b916e12def840c3f97b756affed  inv_runningHasAgent (C6): a kill after the running mark and before delegation leaves running with no subagent; --restart recovers (CLI-007/R10)
approves: 76739f31efb2d7686dd6a9101d12dd8302caf91c3d639410b5627fb1862d5d89  inv_noOrphanSync (C7): a refused direct start keeps its sync commit, as PIP-002/R6 specifies

## Consequences
- The gate still runs these four invariants (the cheap re-check) and flags one that starts holding, so a fix is noticed and the entry can be removed.
- Removing an entry or rewording its reason stays review-visible only; adding another needs a new ADR.

## Context
- C5, C6: `markRunning` records the running mark and the start evidence in two steps, so a kill between them leaves a state only `spec next --restart`
  recovers. Triage in `models/FINDINGS.md` calls C5 a spec gap left open (atomicity) and C6 by design.
- C7: the sync commit a refused direct start keeps is what PIP-002/R6 states.
- `inv_runningReportStrict`: the loser of a start race reports running before the winner marks the ticket, by design in CLI-009/R1. The C2 part of this
  family was fixed (PROP-210); this is what remained.

## Alternatives
- Fix C5 and C6 by making the mark and the record one atomic step: a behaviour change, to be proposed; the entries then leave the gate.
- Leave the findings out of the gate: the gate would fail on behaviour the spec specifies or accepts.

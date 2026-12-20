---
id: ADR-087
title: "Accept the turn gate's self-check in place of gate exclusion"
status: accepted
---
## Decision
Retire `inv_gateExcludes` of `models/workspace/turns.qnt` and its `known` entry, and count in `inv_recordCapacity` only the held records whose holder has passed its gate check. The `code_now` variant now models the code after BUG-014 (PIP-009/R3, PIP-009/S14, PIP-009/S20). The digests come from `npm run --silent models -- --guard main`.

approves: 3d393d3a7efd90cda8a048665f1fb82b0991b97d45456cfb5daffb8d9e5c7d05  gate known inv_gateExcludes removed without a gated run: the gate is no longer exclusive, and the gated capacity invariants carry the guarantee
approves: c662f97c4c1544fd94635bd8475ae69ee30ad945528a67a8a819d433527c2cb1  inv_gateExcludes removed: a reclaimer can still move a live gate between its identity check and its move
approves: e60f45a32fafafc517a74e45e42eb69267adebc8b9e59f5cc7cdd939a09e9419  inv_recordCapacity: a record published before its holder's gate check, which that check can give back, does not count

## Consequences
- A stale-gate reclaim moves the gate only while the gate it judged stale is still in place. The identity check and the move are two steps, so a live gate can still be moved in between. Its holder then finds its token gone after publishing its record and gives the turn back before starting anything.
- For that moment two valid records can be visible at `maxTestRuns` 1. A run counting then waits, and neither holder starts a test command before its check. `inv_capacity` and the restated `inv_recordCapacity` are checked in the gated `step` run.
- `inv_restoreBeforeFallback`, `inv_prebootGateCanBeReaped` and `inv_interruptStopsDescendants` hold in `code_now` and move from `known` into the gated `step` run unchanged. `turns.gate.json` has no `known` entries left.
- The scripted runs `reclaimedLiveGateTest` and `removedGateGivesTurnBackTest` show the give-back. `turns_before_bug014` keeps the old traces of T2 to T5.

## Context
- BUG-014 fixed findings T2 to T5 of `models/FINDINGS.md`, "turns.qnt". T2's fix does not make the gate exclusive. It makes each holder check, after publishing, that it still holds the gate.
- `inv_gateExcludes` stated that at most one run is inside the gate. That still fails in a faithful model, although no extra run can keep a turn.

## Alternatives
- Model the identity check and the move as one step. `inv_gateExcludes` would then hold, but the model would hide the window the holder's check exists for.
- Keep `inv_gateExcludes` as a `known` entry. The gate would then re-check a property the code no longer claims, and report it violated for ever.

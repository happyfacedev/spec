---
id: ADR-079
title: "Accept six known findings of the test-run turns model"
status: accepted
---
## Decision
Accept six `known` entries in `models/workspace/turns.gate.json`: the gate may report these invariants of `turns.qnt` violated in the `code_now`
variant, and only these. Each is an addition against `main`, which had no turns model, so each needs a person's approval; the digest is what
`npm run models -- --guard <base>` prints after `approval required`.

approves: 51070cca26eb10dc876db79126c29bf4bbc6856a95f68db240272e8b373074cb  inv_gateExcludes: T2 (code bug, PIP-009/R3): a stale-gate reclaimer can displace a live replacement gate before checking its owner
approves: 94d77881997e8803c92d4a6036e783fe4cf74ba59a38d5a83fde7a721eb45810  inv_interruptStopsDescendants: T5 (code bug, PIP-009/R3, S24): an interrupt signals the command's process group, and a detached descendant survives the release
approves: 51854a0a9dec6df574b55b553abd6f6837d7a46a03210b48479e611918403a63  inv_prebootGateCanBeReaped: T4 (code bug, PIP-009/S25, R4): the gate's staleness check is PID liveness only and ignores boot age
approves: 83dfc98cdbf9f12b8e6b8a24a1a335e9cfbbec9f189ae3c3dc96834b4910e482  inv_recordCapacity: T2 (code bug, PIP-009/R3): the two runs the displaced gate let in both publish a valid record
approves: 7cdd9dd56961a89acd4843ea43651d51125d6d468dd3c8ac0aa5fb91073378fa  inv_restoreBeforeFallback: T3 (code bug, PIP-009/R3, S25): ENOENT during record publication reaches the turnless fallback before the folder is made again
approves: 585ac4ea4b38b703720e7aff9d929465aeaef1b49293aab65a5cfa12217f5192  inv_startHasRecord: T1 (spec gap): a person's removal frees a turn before its run starts the test command, and the run starts without one

## Consequences
- The gate re-checks each one and flags one that starts holding, so a fix is noticed and its entry removed.
- T2 to T5 are code bugs and T1 a spec gap (models/FINDINGS.md, "turns.qnt"); each becomes a ticket. Until then the gate records them instead of failing.

## Context
- Stream K5 modelled PIP-009's repository-wide test-run turns blind from the rules, then compared the model with the code. `models/repro/test_run_turns.py` reproduces T1 to T5 on the real CLI in throwaway repositories.

## Alternatives
- Fix T1 to T5 before the model lands: changes to the turns would go unchecked meanwhile.
- Leave the findings out of the gate: the gate would fail on known behaviour.

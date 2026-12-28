---
id: ADR-081
title: "Run spec development with separate roles and scoped checks"
status: accepted
---
## Decision

- **D1.** Give agents a consistent way to find the next task and build against the spec across sessions. Keep the spec files, contracts, lint, briefs and ticket commands (LNT-001/R1, PIP-012/R4, CLI-007/R1, TKT-011/R5).
- **D2.** For behaviour changes, separate spec writing, testing and implementation. The tester works from the spec alone and proves red before code changes. The implementer makes those tests pass and lists each test it repairs for the reviewer (PIP-001/R1, PIP-005/R1, PIP-006/R3, INV-004).
- **D3.** Review every spec change. Require final review for gate or pipeline code, code changes spanning at least two features, code paired with an edit to an existing contract member or invariant, any test an implementer repaired, and any shared spec config edit (PIP-001/R7, PIP-043/R1–R5).
- **D4. Coordinator policy.** Run spec, test and code stations across tickets. Keep a few approved specs and a few tickets with confirmed red tests ready for the next station. Start only goal tickets, taking the ready wave in `spec plan <goal IDs>` priority order (TKT-011/R5, CLI-007/R3).
  Measure merges per day and size starts to machine capacity, aiming for load below the core count. The shared test turn and `testLoad` regulate test runs (PIP-009/R3, PIP-009/R6, WSP-011/R8).
- **D5.** Check each stage with its scenario-selected tests and use the full suite once on each merge candidate, or once for a batch of them (WSP-013/R2), with CI running it again on push. Keep the safety fallbacks for stage selection and the merge rerun rules (PIP-041/R1, PIP-041/R3–R7, WSP-010/R1, INV-002).
- **D6.** Only Quint protocol models guard tickets. Scope stage model checks to locks, test turns, merge order, worktree setup and sync changes. Check those protocols at every merge and allow verified new protocol failures at the tester stage (PIP-036/R4–R8).
  CI runs the full model suite, including the TypeScript pipeline-state models (`stage_order.*`), as a backstop (PROP-237).
- **D7.** Hold tickets for explicit dependencies and for a direct conflict with a done ticket that is not merged. A direct conflict with running or idle work only gives a note, since most such work merges cleanly and a real clash goes to the merge stage (PROP-334, PIP-002/R9, PIP-060/R1). Tickets conflict directly on the same spec unit. Edits to the same screen or committed code or test path conflict only when they clash in a trial merge (PROP-324, PIP-027/R4). Inferred reach through a shared contract creates no wait (PROP-244, PIP-002/R2, PIP-027/R2, PIP-031/R1–R3, TKT-011/R2, TKT-011/R3, TKT-011/R9).
- **D8.** For existing behaviour, run the spec-writer and spec review in the docs lane. Send uncovered scenarios to a tester to demonstrate passes on existing code. Widen to full for code or shared config changes and for existing member or invariant edits without complete passing coverage (PIP-044/R1–R6).
- **D9. Coordinator policy.** Keep separate queues for goal work and tool work. Freeze pipeline changes while goal work runs and land tool changes as a planned batch. Use named plans and separate record and claim steps.
- **D10. Coordinator policy.** Budget at most twice the time of plain vibe coding per feature. Measure end-to-end lead time and merges per day. `spec stats` supplies stage durations as one input (PIP-020/R7–R8, PROP-263).
- **D11.** Require a rule, scenario and passing test for each public command, option, config key, file written and refusal. Record a one-line reason for each internal name in `known-unspecified.json` and keep `spec next` actionable.
  The completeness and surface models enforce the automated coverage checks through `alwaysRunTestGlobs`. No spec rule carries D11. This amends ADR-078 to allow a recorded reason to resolve an internal name and replaces K1–K5 as the completion criteria. Keep the K1 surface inventory and K2 code map as reports. Drop the K3 mutation-score goal. K5 is complete.
- **D12. Coordinator policy, completed.** The coordinator finished the remaining spec in one planned bypass batch. The work included public and internal triage, parallel spec writing by module, one spec review, separate testers and an implementer where behaviour was missing, and one full landing check.
  The coordinator kept the three roles separate by hand and recorded the bypass (INS-015/R7–R9). The batch landing commits resolved PROP-224, PROP-226, PROP-227 and PROP-228, now absorbed (TKT-013/R1).
- **D13.** Read check policy from the base branch. The rules pin the base for review classification, docs coverage, scenario selection, `fullSuiteGlobs` and merge protocol policy. PIP-036/R4 leaves the source of stage `protocolGlobs` unspecified.
  Treat shared config edits as risky (PIP-043/R1–R2, PIP-044/R2, PIP-041/R1 and R5, WSP-011/R2, INV-022, INV-031).

## Consequences

- **PROP-232 is resolved as not built.** Eight tickets finishing together waited up to two hours. Accept that queue. Merge gates run one at a time (WSP-011/R4), and merge order follows PIP-027. The available start-wave cap `maxParallel` stays unset (CLI-007/R3). Reopen when `spec stats` shows that median merge wait exceeds 60 minutes over a day, once PROP-263 lands with that metric.
  Spec uses the default one shared test turn. The uncommitted `spec/config.local.json` sets `testLoad` to `max1m: 14`, `max5m: 12` and `maxWaitSeconds: 900`. Main sets `mergeTestTimeout: 1800` seconds. Direct runner calls bypass the test turn and load wait. After load reached 22.6 on 12 cores (I61), the coordinator capped test-running agents at two during a merge gate pending PROP-262.
  Once ADR-081 is on the committed base tip, run `spec ticket close PROP-232 --resolved-by ADR-081` (TKT-013/R1).
- **PROP-237 is resolved.** A bug can pass its stages and merge with the existing intent file even if its fix contradicts a fitted TypeScript model witness. That contradiction turns CI's model backstop red on main. Route the correction through a proposal, whose spec-writer edits the intent file (PIP-005/R2). PIP-036/R1 still directs roles to maintain the cited models.
  Once ADR-081 is on the committed base tip, run `spec ticket close PROP-237 --resolved-by ADR-081` (TKT-013/R1).
- Low-risk work keeps the PIP-019/R1 completeness check on the tester's proposed wrong implementations. Final review assesses their quality only on risky tickets (I32). Before pushing, run `spec verify-history` (INS-023/R1–R2). Push the published base by fast-forward only to preserve the recorded ticket completion history (INS-015/R13, INS-016/R1–R2).
- Follow up on D2 and D3 wording in INV-013. It still guarantees a final reviewer for every lane and relies on that reviewer to check combined build work. PIP-021/R9 keeps combined build stages available as a CLI option outside this repository's three-role process.
- Follow up on D3 and D8 routing text in `tickets.Lane`. The contract still promises a reviewer in every lane and skips the docs tester unconditionally. PIP-043/R3 and PIP-044/R1 now make those stages conditional.
- Follow up on D5 and D6 role instructions. The local tester and implementer prompts still describe full stage runs (I58). PIP-036/R1 still asks roles to update or check every cited model, including diagnostic TypeScript models. PIP-036/R2's broad guard remains available for diagnostics.
- D7 supersedes ADR-045's rule for proposals on the same feature. TKT-011/R3 and PIP-031/R3 allow disjoint numbered edits and independent additions.
- PROP-254 tracks the remaining D13 stage-config reads, including PIP-024/R2, PIP-026/R1, PIP-034/R1 and PIP-036/R4. Proof and legacy stage commands, rerun policy, timeouts and load settings still take inputs from the stage checkout (PIP-008/R12, PIP-009/R6, PIP-006/R7 and R13, I34, I53).

## Context

- In the December 17 review, spec writing took 4.3 of 90 hours. About 55% went to full-suite queueing and reruns on work without source edits, and about 35% went to pipeline repairs. Ticket lead time was about seven hours. The tester baseline was a 61-minute median (D1, D5, D10).
- Earlier spec reviews ran about three minutes and asked for changes in about 58% of first rounds. Five of seven first reviews in the new batch found real gaps. A tester then found three contradictions in the approved routing spec (D2, D3, I22, I28, I45).
- Direct-overlap admission cut plan waits from 105 (97 reach-only) to two (zero reach-only). Starts available rose from 1–3 to 48. Four scoped testers and one landing gate raised load to 12.4 on 12 cores. The relay had also marked three idle stages running by claiming on record (D4, D7, D9, I26, I37).
- Merge found failures outside scoped runs, including a reach-only wait test, a lint registry fixture and 33 history assertions in 15 files. Per-stage model checks had refused test-first fault inputs and triggered on spec-only edits (D5, D6, I6, I19, I43, I50, I57).
- The PROP-224 docs pilot covered 23 scenarios with 39 passing tests on existing code in about 50 minutes of tester time. Surface triage cut the completion scope about in half. The four completion streams landed with 428 surface names checked, three internal reasons, zero coverage gaps and zero tickets needing a person at the milestone (D8, D11, D12, I14, I25, `89caf035`).
- Review caught self-classification loopholes in review risk and test-selection config. Parallel tool changes later needed a 23-file reconciliation, which reinforced the separate batch policy (D9, D13, I31, I34, I55).
- Sources are the December 17 `target-process.md` and `process-log.md`. PROP-244, PROP-247, PROP-249 and PROP-251 put the process into use in spec's own pipeline at `bd68ee4a`.

## Alternatives

- Reject a proof-system objective, a mutation-score target and repeated per-stage full runs. Keep executable evidence for the changed scenarios and one full merge gate, with protocol guards and CI.
- Reject universal final review, sole-agent implementation of new behaviour and an implementer pass on docs-only work. Keep spec review and the tester's independent reading where test work is needed.
- Reject starts capped by merge backlog and waits inferred from shared contracts. Track merges per day and scale parallel work with measured machine load.
- Reject a bug-tester exception for rewriting TypeScript model intent and running the broad model guard for every ticket. Move that model suite to CI and keep only protocol models in the ticket gate.
- Reject interleaving pipeline changes with goal work, completing K1–K5 as separate gate tickets, and allowing a branch to set the policy for its own checks.

---
id: PROP-297
type: proposal
title: A bypass approval survives a failed opening, and conflicting bypass modes are refused
status: done
stage: null
touches: [INS-025, INS-015, CLI-001]
violates: []
depends_on: []
changed: [CLI-001/S1, INS-025/R2, INS-025/R7, INS-025/S7, INS-025/S8, INS-025/S9, INS-025/S10, INS-025/S11, INS-025/S12, INS-025/S13]
questions: []
---
From process review 2026-12-20-2, section 3 item 3. After PROP-289 (merge 0ec55e07): src/io/bypass-approval.ts:74-85 treats every failed link while releasing a claim as supersession by a newer approval and deletes the claim, so an I/O error loses an unused approval; src/cli/enforcement.ts:166-171 reports every state-write error as 'a bypass is already active'. Distinguish contention (a newer approval exists) from I/O failure, keep a recoverable claim on other restoration errors, and report write failures truthfully (INS-025/R2). Separately, src/cli/enforcement.ts:2156-2186 accepts `spec bypass --approve --cancel` as a cancellation: refuse conflicting modes before any effect. Also CLI-001's usage text (spec lines 67-69) omits the `land <TICKET>` line that src/cli/args.ts:268 prints. Tests: failed opening, interrupted claim, newer approval during release, --approve with --cancel or --status, usage text. Trust/bug (D20).

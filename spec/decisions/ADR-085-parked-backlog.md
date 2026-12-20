---
id: ADR-085
title: "Parked backlog"
status: accepted
---
## Decision

A parked ticket is closed as resolved by ADR-085. Reopen it only when its listed trigger occurs.

## Consequences

After this decision lands on the base branch, the coordinator closes the tickets below using `spec ticket close <ID> --resolved-by ADR-085` (TKT-013/R1).

- **PROP-120.** A refused commit can leave a rewritten ticket file. Reopen if a Git hook refuses a stage commit and leaves that partial update.
- **PROP-128.** PIP-047 measures briefs and D19a batches small related changes. Reopen if an oversized brief still blocks delivery after batching.
- **PROP-129.** Phrase-list scenarios would simplify wording tests and are separate from PIP-033. Reopen if maintaining hand-written wording tests becomes a recurring burden.
- **PROP-143.** The proposed `refused:` summary is cosmetic. Reopen if current refusal diagnostics repeatedly leave people unable to identify the outcome or the wait.
- **PROP-151.** Git stashes still hold blocked stage work. One Astro incident does not justify moving to dedicated refs. Reopen if sharing the stash list again prevents recovery of stage work.
- **PROP-153.** PROP-258 reserves IDs, and append-only conflicts in the invariants file are rare. Reopen if independent invariant appends repeatedly block sync or merge.
- **PROP-155.** Reuse already requires a finished run without a signal exit, and PIP-022/R1 covers missing results. Reopen if the remaining message wording causes a wrong recovery action.
- **PROP-159.** Only removal proposals hit the gate that blocks a unit the same proposal retires. Reopen when that gate blocks a needed removal.
- **PROP-163.** Sync runs at stage start, and D9 freezes pin changes during goal work. Reopen if a pin change during a stage prevents its report from being recorded.
- **PROP-184.** Item 2 is complete and the remaining role-mismatch, `it.fails` and verdict-override cases are infrequent. Reopen if one of those gaps prevents a stage from being recorded correctly.
- **PROP-185.** Close waits on merges, stale dependencies have workarounds, and `ticket withdraw` is absent. Reopen if those limits prevent a needed close or withdrawal.
- **PROP-188.** The remaining PROP-132 work is wording, and missing-report handling fails closed. Reopen if the wording causes a wrong recovery action.
- **PROP-190.** The process-listing budget is still 200 ms, PROP-271 made deferral non-fatal, and PROP-254 covers item 6. Reopen if process-listing deferral again prevents cleanup or progress.
- **PROP-192.** Reports have `assumed` without a candidate-spec-text brief group, and D3 limits final review. Reopen if an unstated implementation rule escapes review because assumptions fail to surface it.
- **PROP-204.** TASK-014 fixed the compile-cache leak and WSP-010/S5 covers early-ended and no-results runs. Reopen if low disk space disrupts a run in a case those protections do not cover.
- **PROP-205.** WSP-011/R3 covers the index lock and the ticket already parks its other edge cases. Reopen if one of those cases blocks active work.
- **PROP-206.** D14 keeps main green and removes the need to accept inherited failures. Reopen if an inherited base failure must be handled under the merge policy.
- **PROP-207.** PIP-041's scenario selection changed the cost of test edits, and the remaining concern is specific to Astro. Reopen if an Astro test-only edit demonstrably widens coverage and causes material delay.
- **PROP-208.** D5's full merge suite catches stale tests despite the lack of deleted-symbol selection, and failed-file diagnostics already exist. Reopen if a deleted-symbol failure reaches merge and materially delays a ticket after scoped checks passed.
- **PROP-234.** The coordinator keeps follow-ups by hand and PROP-205's policy avoids filing them individually. Reopen if the manual list loses an approved follow-up.
- **PROP-261.** The full-suite-glob checks already guard this project's config. Reopen if a project needs a selection audit to diagnose a missed test or shared input.
- **PROP-262.** `spec test` already takes the turn and honours load limits. Reopen if accepting multiple scenario IDs or refusing extra arguments becomes necessary for routine scoped checks.
- **PROP-265.** The pin is a committed bundle that CI and stage lint already exercise, and a separate self-check lacks a clear requirement. Reopen if a pin passes those checks and still blocks repository work.
- **PROP-268.** The proposed `spec impact` additions improve reporting. Reopen if a missing detail prevents a coordinator from determining the impact of a goal ticket.
- **PROP-278.** PIP-002, PIP-006, PIP-009, INS-015 and CLI-009 are at 247–250 lines. Reopen when a goal ticket needs to grow one and a test-title migration route is available.
- **TASK-012.** No recent run has been lost to the December 5, 2026 flakes since PROP-273 load control and 1200-second timeouts landed. Reopen if one of the recorded flakes recurs under the current policy.

## Context

The December 19, 2026 triage against main `09b5e6a3` identified these tickets as low-frequency, cosmetic, covered by later work or deferred until needed.

## Alternatives

Keep all deferred work in the open queue. That would make untriggered work compete with goal tickets for triage.

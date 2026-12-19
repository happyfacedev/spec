---
id: PROP-283
type: proposal
title: Spec text follows ADR-081's review, model and conflict rules, and ADR-084 records the parked backlog
status: done
stage: null
touches: [PIP-036]
violates: []
depends_on: []
changed: [ADR-045, ADR-085, INV-013, PIP-036/R1, PIP-036/S1, PIP-044, PIP-044/S7, TKT-013, tickets.Lane]
questions: []
---
Spec-only (D8). Two parts.

1. ADR-081 conformance. Spec text that still contradicts ADR-081 (D3, D6, D7): INV-013 (spec/core/invariants.md) still promises a final reviewer in every lane, but D3 runs the final review only for risky or multi-feature code; the tickets.Lane contract still promises the reviewer in every lane and skips the docs tester unconditionally; ADR-045 still serializes same-feature proposals, which D7 replaced (wait only on the same unit or file); PIP-036/R1 asks roles to check diagnostic TypeScript models, which D6 removed (Quint only for concurrent protocols). Bring each in line with ADR-081 and the code on main; change no behaviour the code does not already have.

2. A decision record ADR-084 'Parked backlog' that lists each parked ticket below with its one-line reason, and states the rule: a parked ticket is closed, resolved by ADR-084; reopen it only when its stated trigger occurs. The coordinator closes the listed tickets after this merges.

Parked tickets (triage of 2026-12-19 against main 09b5e6a3):
- PROP-120: `src/cli/report.ts:1346` still `git commit failed` after the ticket file is rewritten; trigger is a hook refusing the commit, rare
- PROP-128: no gate warning for wide briefs; PIP-047 measures briefs, D19a batching is the real answer
- PROP-129: no phrase-list scenarios; wording-test nicety, PIP-033 covers a different thing
- PROP-143: no `refused:` summary line anywhere in `src/`; cosmetic
- PROP-151: stage work still kept in `git stash` (`src/io/stash.ts`), no `refs/spec/held`; one astro incident, large change
- PROP-153: no invariants.md auto-resolve; PROP-258 ID reservation removed the duplicate-ID half, append conflicts are rare
- PROP-155: `src/io/test-run-store.ts:187` already reuses only finished, non-signal exits; PIP-022/R1 covers no-results; only the message wording is open
- PROP-159: `src/core/gate.ts:97-100` still blocks a unit the ticket itself retires; only removal proposals hit it
- PROP-163: no sync before recording (sync only at start, `src/cli/tickets.ts`); only bites when the pinned CLI changes mid-stage, which D9 forbids during goal work
- PROP-184: item 2 done (`report.ts:1033`); role mismatch still counted (`src/core/report.ts:265`), `it.fails` ban and `--override-verdict` absent; low frequency
- PROP-185: `src/cli/tickets.ts:1037` close waits on any merge; stale dependency has workarounds; `ticket withdraw` absent
- PROP-188: spec wording follow-ups of PROP-132; code fails closed (`src/adapters/claude-code/hooks.ts:317`)
- PROP-190: `src/io/test-process-tree.ts:12` ps budget still 200 ms; PROP-271 deferral made it non-fatal; item 6 is covered by PROP-254
- PROP-192: `assumed` exists (`src/core/report.ts:312`) but no "candidate spec text" brief group; D3 reviews only risky changes
- PROP-204: no disk-space floor; part 3 already done (WSP-010/S5: early-ended or no-results run does not reopen); root cause (compile-cache leak) fixed by TASK-014
- PROP-205: item 1 done (WSP-011/R3 index lock); rest are edge cases the ticket itself parks
- PROP-206: no inherited-failure logic; D14 keeps main green, so the trigger is gone
- PROP-207: no `testEdits`; scenario selection (PIP-041) changed the picture; astro-specific cost
- PROP-208: no deleted-symbol selection, but the full suite at merge (D5) catches stale tests; failed-file diagnostics exist (`tests/cli/failed-files.test.ts`)
- PROP-234: no `spec followups`; `_stage-tasks/followups.md` does the job by hand; PROP-205 policy says do not file follow-ups one by one
- PROP-261: general audit command; spec's own config is guarded by `full-suite-globs.test.ts`
- PROP-262: `spec test` already takes the turn and honours load (`src/cli/report.ts:957`); only multi-ID/extra-arg refusal is left
- PROP-265: pin = the committed bundle, which CI and the stage lint already exercise; hard to specify
- PROP-268: `spec impact` extras; measurement/reporting nicety
- PROP-278: hubs still at 247-250 lines (PIP-002/006/009, INS-015, CLI-009); split only when a goal ticket must grow one, and it needs a test-title migration route
- TASK-012: flakes dated 2026-12-05; since then load control (PROP-273) and 1200 s test timeouts landed; no recent attempt lost to them in the log

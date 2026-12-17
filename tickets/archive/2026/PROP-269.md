---
id: PROP-269
type: proposal
lane: docs
title: Record the 2026-12-17 process decisions D1-D13 as an ADR
status: done
stage: null
touches: [PIP-043, PIP-044]
violates: []
depends_on: []
changed: [ADR-081]
questions: []
---
Write one ADR in spec/decisions that records the decisions the owner's coordinator took on 2026-12-17 for how spec is developed, and that the shipped pipeline already implements (PROP-244, 247, 249, 251 and spec's own config at bd68ee4a). Source text: /Users/alexpavelm/dev/happyface/spec.worktrees/_research/target-process.md (D1-D13, why, keep) and the measurements in process-log.md. The ADR states each decision in one or two lines with the rule IDs that now carry it (for example D7 -> PROP-244's rules, D5 -> PIP-041, D3/D8/D13 -> PIP-043 and PIP-044, D6 -> PIP-036), the measured reason, and the alternatives rejected. It must say explicitly: (a) no work-in-progress limit on starts is built, because D4 measures merges per day, D7 removed false waits and starts are bounded by machine load through testLoad; this resolves PROP-232; (b) the TypeScript pipeline-state models are no longer per-ticket gates and only protocol models guard (D6, PIP-036), so a bug fix no longer needs to edit a model intent check; this resolves PROP-237. No code and no rule changes; if any rule contradicts a decision, list it under Consequences as a follow-up instead of editing it.

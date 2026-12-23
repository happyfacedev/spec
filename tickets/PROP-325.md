---
id: PROP-325
type: proposal
title: An agent resolves a merge clash as a stage, and a short review reads the resolution
status: open
stage: null
touches: [PIP-002/R6, CLI-009/R4, WSP-006, PIP-001]
violates: []
depends_on: []
changed: [CLI-007/R5, CLI-007/S5, CLI-009, CLI-009/R1, CLI-009/R4, CLI-009/S8, CLI-009/S10, CLI-009/S12, CLI-009/S14, CLI-009/S15, CLI-009/S17, CLI-009/S24, INS-001, INS-020/S27, INV-003, INV-004, PIP-001/R4, PIP-001/R7, PIP-001/R12, PIP-001/S41, PIP-002, PIP-002/R6, PIP-002/S25, PIP-012/R2, PIP-012/S2, PIP-021, PIP-027, PIP-027/S1, PIP-031, PIP-035, PIP-045, PIP-060, PIP-060/R1, PIP-060/R2, PIP-060/R3, PIP-060/R4, PIP-060/R5, PIP-060/R6, PIP-060/R7, PIP-060/R8, PIP-060/R9, PIP-060/S10, PIP-060/S11, PIP-060/S12, PIP-060/S13, PIP-060/S14, PIP-060/S15, PIP-060/S16, PIP-060/S17, PIP-060/S18, PIP-060/S19, PIP-060/S20, PIP-060/S21, PIP-060/S22, TKT-008, TKT-012, WSP-006/R2, WSP-006/S5, WSP-006/S7, WSP-006/S34, WSP-009, WSP-009/R1, WSP-009/S1, format.Config.generated, pipeline.StageRecord.conflicts, pipeline.StageRecord.result, pipeline.StageRefused, workspace.MergeConflict]
questions: []
---
Alex approved this on 2026-12-23. Today a base sync or a merge that clashes in source files ends with "a person must merge", and the ticket stops until someone does it by hand. With more tickets building side by side this happens more often. Wanted: resolving the clash is a stage an agent runs. It resolves the conflict, the gate runs again, and a short review reads the resolution. A person is asked only when the agent cannot decide.

Wanted behaviour:

1. When `spec next <ID>` (or a Claude Code stage request, or a wave start) finds that the branch cannot sync with the base because source files conflict, it starts a merge stage in the ticket's worktree and returns it as a normal delegate entry. This covers a ticket between stages and a done ticket whose branch clashes with the base. `spec merge` on such a done ticket still refuses and leaves everything as it was, and its message says to run `spec next <ID>`.
2. The stage begins with the base merge in progress in the worktree. Its task lists the conflicting files, what the ticket is for, and says to keep the intent of both sides. The agent may edit the conflicting files, whoever normally owns them (spec, tests or code), and code files the combination needs. Generated files are never merged by hand; spec rebuilds them as it does now.
3. Recording the stage refuses leftover conflict markers or unmerged paths, runs the usual checks (lint, check commands, generated files), and runs the tests when the ticket's implementation is finished. Before that, tests written first are still meant to fail, so the next stages' own checks cover them. spec makes the sync commit itself, with the usual message and trailer.
4. A reviewer stage always follows, whatever the risk rules say. Its brief shows the resolution only, meaning how the committed merge differs from the automatic one, not the whole ticket again. Approve: the ticket goes on with the stage it was about to start, or is done again. Changes: the merge stage runs again with the findings. The usual round limit applies, then a person decides.
5. A blocked report from the merge stage asks a person, like any other stage. That is the way out when the two sides contradict each other in meaning.

Keep it lean. Prefer the existing implementer role for the merge stage, as the build lane already does (PIP-021/R9), so no new role, prompt file, delegation key or project setting is needed: the implementer's model runs it. Reuse the reopening that a failed merge gate already uses (WSP-010) where it fits. Conflicts only in generated files, clean renumbering, stopped rebases or cherry-picks, and a manual merge a person already began all stay as they are. So does the direct `spec ticket start`, apart from pointing to `spec next` instead of asking a person to merge, if that is simpler than keeping its question.

If an existing model invariant, witness or gate run must be weakened, stop and report a blocker: only Alex can approve that.

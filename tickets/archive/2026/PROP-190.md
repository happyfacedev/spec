---
id: PROP-190
type: proposal
title: A timed-out test run's cleanup check survives machine load, and its grace and scope are stated
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-034, PIP-009]
violates: []
depends_on: []
changed: []
questions: []
---
Follow-up to PROP-135 (reviewer findings, 2026-12-07). The owner is away; decisions are written here.

1. The process snapshot that verifies cleanup runs `ps` with a 200 ms budget. Timeouts happen under load, when ps is slowest, so the retry often never runs. Raise the budget to 2 s; if the snapshot is still unavailable, fail closed as now and say so in the timeout reason.
2. PIP-034/R2 and S14 state the 150 ms SIGTERM grace and the SIGKILL escalation.
3. Say that cleanup is verified for the test command's process group and every process reachable from it by parent; a process that left the group (setsid) is outside it.
4. PIP-009/R3: after an unverified timeout the test turn is held until the survivors end or for at most the grace plus snapshot budget, then released; say which.
5. fileDurations keys and slow-file warnings use project-relative paths, as failedFiles do.
6. A stage check reads testTimeout from the base branch's config, not the stage worktree's, so an implementer cannot raise it before commit.

Must still hold: merge never retries a timeout; the caller can only lower the limit.

---
id: PROP-188
type: proposal
title: The missing-report ask states its agent_id guard, its exact tie rule and its task-save failure
status: absorbed
resolved_by: ADR-085
stage: null
touches: [INS-020, PIP-017]
violates: []
depends_on: [PROP-132]
changed: []
questions: []
---
Follow-up to PROP-132 (reviewer and spec-review findings, 2026-12-06). The owner merged PROP-132 with these as follow-ups because the code fails closed on each. The owner is away; decisions are written here.

1. INS-020/R9: only an agent_id of 1-128 characters from A-Za-z0-9_- that is not a Windows device name reaches the mark file; any other ID stops with no mark and no ask. Scenario with '../x', an empty ID and 'CON'. Record the ID form Claude Code supplies as verified (version, date, method).
2. R9 states the tie's token rule as coded (src/cli/claude-code.ts namesTaskFile): the path as a whole token, bare or wrapped in backticks, quotes or angle brackets, with the S10 '.bak' case.
3. S10: any unrelated run whose first message names the exact path (an honest quote too) is asked once; replace 'can be asked' with S28's pinned outcome.
4. install.SubagentStopInput.agent_transcript_path cites the verified Claude Code version, date and method for the first-user-record shape.
5. PIP-017/R1: a failed task save refuses the start with 'cannot save delegated task at <path>: <error>' before any stage is marked running; a restart overwrites the file. PIP-017/S1 puts --harness claude-code in its When.

Must still hold: an unrelated subagent is never held more than one ask; nothing is written outside the mark directory.

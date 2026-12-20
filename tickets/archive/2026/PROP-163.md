---
id: PROP-163
type: proposal
title: Recording a stage syncs the ticket branch with the base first, so new rules never check a branch that lacks their fixes
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-008, PIP-002, WSP-009]
violates: []
depends_on: []
changed: []
questions: []
---
Seen on this repository on 2026-12-05 (and astro notes 36, 49). PROP-139's reviewer stage started before PROP-117 merged. PROP-117 added a lint rule and, on its own branch, fixed the two spec lines the rule flags. When PROP-139's report was recorded, main's new pinned CLI linted PROP-139's branch, which still had the old lines, and refused the report: "CLI-007/R14 loses cites cli.Next.advance under literal-data rules". The lead had to merge main into the branch by hand and rebuild the generated bundles. A branch syncs only at stage start, so any rule merged mid-stage is applied to a branch that cannot have its fixes. Astro hit the same thing with a file another ticket added mid-stage (both-added conflict later) and with lint on another ticket's file. The owner is away; decisions are written here.

What I want: `spec ticket advance` (and `check-report` for a done report) first brings the ticket branch up to the base exactly as a stage start does (PIP-002: merge commit "<ID>: sync with <base>", generated files rebuilt by format.Config.generated.command when they conflict), then runs its checks on the synced tree. The stage's uncommitted work is set aside for the sync and restored after it, as a restart does. If the sync conflicts outside generated files, nothing is recorded, the stage keeps running with its work in place, the merge is aborted, and the refusal is the sync-conflict wait of CLI-009 (paths and resume commands), using no attempt.

Must still hold: a recorded stage's commit sits on top of the synced branch; no work is lost (INV-012); a check that could not run still costs no attempt; when the base has not moved nothing changes.

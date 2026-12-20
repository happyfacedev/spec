---
id: PROP-293
type: proposal
title: The bypass approval file is named in the spec
status: open
stage: null
touches: [INS-025]
violates: []
depends_on: []
changed: [INS-025/R1, INS-025/S1]
questions: []
---
Fix for red CI on main (D14): run for e5b39e9c failed the full model suite's CLI surface check: 'path .git/spec/bypass-approvals/<key>.json (src/io/bypass-approval.ts:33)' is unlisted — PROP-289 writes it, but INS-025/R1 only says 'recorded under the repository's common Git directory'. Name the file in INS-025/R1 the way WSP-010/R8 names spec/merge-tests-<ticket>.txt: one file per project, `spec/bypass-approvals/<key>.json` in the repository's common Git directory, where <key> identifies the repository, project root and spec root. Spec-only; no code change. Verify with `npm run --silent models -- --all` that the surface check reports 0 unlisted. Same failure class as I145 (PROP-288): the merge gate runs only --protocols, so the surface check first runs in CI.

---
id: PROP-256
type: proposal
title: Landing and CI check that the committed CLI bundles equal a fresh build of the branch's source
status: in_progress
stage: spec-writer
touches: [INS-014, WSP-006]
violates: []
depends_on: []
changed: []
questions: []
---
the landing step and CI check that the committed bundles (`.spec/bin/**`, `plugin/scripts/**`) equal a fresh build of the branch's source (I40). (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)

Generated paths are exempt from risk review, so the check must catch bundle-only changes. CI must check the same two committed bundle trees against a fresh build of the revision it checks out and fail on any mismatch or incomplete comparison.

## Repository infrastructure for the implementer

- In `models/run.ts`, make `checkProtocolGlobs` fail with a diagnostic and a nonzero exit if `spec/config.json` is missing or `checkCommands` has no entry with `stages: "protocol"` and command `npm run --silent models -- --guard "$SPEC_CHECK_BASE" --protocols`. Keep requiring each matching entry's `protocolGlobs` to cover every required control path.
- In `.github/workflows/ci.yml`, compare model intent through the checked-out commit. Use `github.event.before` when it is a nonzero ancestor of that commit, so one comparison covers the whole push. Use the checked-out commit's first parent when `before` is all zeroes on branch creation. If `before` is missing, use the merge base with the target branch. If a nonzero `before` is not an ancestor, use the merge base with that previous tip. When the fallback cannot resolve a comparison base, fail the intent check with a diagnostic.

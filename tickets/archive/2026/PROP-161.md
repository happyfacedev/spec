---
id: PROP-161
type: proposal
title: "Follow-ups from the next-wait and isolated-merge tickets: role files, retry tokens, index locks and hook tests"
status: absorbed
absorbed_into: PROP-205
stage: null
touches: [CLI-009, WSP-011, INS-016]
violates: []
depends_on: []
changed: []
questions: []
---
Non-blocking follow-ups the reviewers left on PROP-136 and PROP-137 (2026-12-04). The owner is away; decisions are written here. Keep each item minimal.

From PROP-136:
1. A running answer's and a restart's task read role prompts (spec/roles/<role>.md, _shared.md, <role>.local.md) from the working copy while the brief comes from the committed spec. Decision: role files are read from the ticket branch's committed tree too, so the whole task comes from one committed view.
2. CLI-009/S7 still names `spec brief` as its oracle, R2 cites R3 for the brief rule (R3 is gates only), INV-022 and S5 say "current brief", R2 keeps the qualifier "while the stage's subagent may still be running", and S18's But clause lacks its own setup. Decision: fix each wording as the reviewer described (oracle: the brief built from the committed spec; drop the R3 cite; say committed brief; drop the qualifier; give S18 its own setup).
3. No test covers a restart whose base sync brings in a clean new commit (tickets.ts re-prepare). Decision: add the scenario.

From PROP-137:
4. A commit-hook refusal of the candidate commit has no named refusal or stdout line. Decision: name it workspace.CandidateCommitRefused with the hook's last stderr line, and add a scenario.
5. Each attempt's candidate commit (retry on a moved base) takes its own one-time merge token; say so.
6. The index-lock check names only `.git/index.lock`; a base checkout that is a linked worktree keeps its lock elsewhere. Decision: find it with `git rev-parse --git-path index.lock`.
7. A live Git process may hold index.lock for a moment. Decision: preflight waits up to 5 seconds for the lock to clear before refusing.
8. PublishRefused for a moved checkout (scratch advanced) shows scratch's previous tip so the user can move it back by hand.
9. No test reaches the hook's own base-config read and token-first order. Decision: add a hook-level scenario: a valid merge token with a candidate config that disables commits still refuses a governed symlink, and a mismatched token refuses with the merge-token message.

Must still hold: nothing here changes what merges or what a stage records beyond the stated items.

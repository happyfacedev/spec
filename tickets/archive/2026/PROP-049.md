---
id: PROP-049
type: proposal
title: spec merge takes the per-ticket lock before it removes the merged ticket's worktree
status: done
stage: null
touches: [WSP-006]
violates: []
depends_on: []
changed: [WSP-001, WSP-002, WSP-006, WSP-006/R8, WSP-006/S2, WSP-006/S8, WSP-006/S9, WSP-006/S29, WSP-006/S30, WSP-006/S31, WSP-006/S32, workspace.MergeResult, workspace.MergeResult.worktreeBusy, workspace.WorktreeBusy]
questions:
  - id: Q1
    kind: blocker
    text: 'The implementer stage ended with an invalid report: tests fail (exit 1): WSP-005/S3 Independent tickets start together, the others wait. Its changes are kept in git stash "PROP-049 implementer: blocked"; the next implementer stage gets them back. Answer to resume.'
    default: null
    cites: []
    answer: The failure was WSP-005/S3, a test that was still load-sensitive; it now uses a barrier on main (no timing). Restarting the stage syncs the fix in. Resume.
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: The findings ask only for stronger WSP-006 R8 tests (S30/S31 boundary and state, afterMerge and undo lock order, dirty failed-setup tree); the tester must write them
    default: null
    cites:
      - WSP-006/R8
      - WSP-006/S30
      - WSP-006/S29
    answer: "Agreed: the tester strengthens the R8 tests."
    raised_by: implementer
---
Follow-up from PROP-045's review. Since PROP-023 and PROP-045, `spec worktree add` and `spec worktree remove` hold `<common>/spec/worktree-<ID>.lock`. `spec merge` removes the merged ticket's worktree with `git worktree remove` directly (src/cli/merge.ts), under merge.lock only, so it can race an add for the same ticket that is creating or retrying setup. Merge takes the per-ticket lock (after merge.lock, never the other way round, so the two cannot deadlock) for the removal and the setup-state cleanup.

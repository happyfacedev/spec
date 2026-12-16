---
id: PROP-047
type: proposal
title: WSP-001 states the per-ticket lock that worktree add already holds
status: done
stage: null
touches: [WSP-001]
violates: []
depends_on: []
changed: [WSP-001, WSP-001/R6, WSP-001/S19, WSP-001/S20, WSP-001/S21, WSP-002, workspace.AddWorktree, workspace.WorktreeBusy]
questions:
  - id: Q1
    kind: blocker
    text: The finding asks only for a stronger WSP-001/S20 test (add still pending before 900000 ms, failing at the deadline); the tester must write it
    default: null
    cites:
      - WSP-001/S20
      - WSP-001/R6
    answer: "Agreed: the tester strengthens the S20 test."
    raised_by: implementer
---
Self-hosting finding P27. PROP-023's final round added a per-ticket lock to `spec worktree add` (`<common>/spec/worktree-<ID>.lock`, held across the whole add, setup and retry-state change; waits up to 15 minutes, then fails with "another spec worktree add for <ID> is still running (pid <pid>)"; a lock whose process has ended is taken over). The code and its concurrency tests are on main, but WSP-001 never says so, so the behaviour is unspecified. Write it into WSP-001 as it is today (a rule and scenarios matching the existing tests in tests/cli/worktree-setup-concurrent.test.ts), consistent with WSP-002's remove lock from PROP-045. No behaviour change.

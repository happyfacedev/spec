---
id: PROP-059
type: proposal
title: Ticket advance reuses check-report's test run on the same tree
status: done
stage: null
touches: [PIP-008]
violates: []
depends_on: []
changed: [PIP-006, PIP-006/R5, PIP-006/R13, PIP-006/S37, PIP-006/S38, PIP-006/S39, PIP-008, PIP-008/R12, PIP-008/S25, PIP-008/S26]
questions: []
---
Self-hosting finding P33. `check-report` runs the project's whole test command for a done tester as well as for a done implementer, and `ticket advance` runs it again. In this repository that is about 1280 tests, and with four ticket worktrees running suites at once each run takes 3–5 minutes, so recording a stage and starting the next one took 5–10 minutes. The tester's check only needs the tests of the new or changed scenarios: each must fail, or pass when listed under `documents:` or under the rerun rule, and none may fail by an error. Run just those, as `spec test <scenario ID>` selects them, plus checkCommands. The implementer's check and `spec merge` still run every test.

Design changed after review (2026-10-31). The filtered tester runs (PIP-006/R13, S37–S39) approved stages they should refuse. Three cases: a test named in identifier style (`test_PRV_001_S1_…`) is never selected by the literal ID filter; merging results by title drops an error when two tests share a title (this suite has 18 such repeats); and one stray name in a filtered report, such as a helper whose title holds the ID, passes for a complete inventory, so the full-run fallback is skipped. Filtering by ID cannot be made safe in general, so that design is withdrawn: PIP-006 is back as it is on main, and every check runs every test.

Instead the duplicate run goes. `check-report` runs the full suite (188 s here), then `ticket advance` runs it again on the same tree, so every stage pays twice. Now every check of a done tester or implementer stage (`check-report`, the finish hook, advance) deletes the kept run in `spec/test-runs/<ID>.json` in the repository's common git directory. It then keeps its own run if that run gave results, so a later check never leaves an earlier pass behind. The run is kept with its context: the spec root's absolute path, the ticket, the role, the exact test command, and the tree. The tree is git's tree object for the working tree, written from a temporary index that stages every tracked change and every untracked non-ignored file. Advance reuses the run only when the whole context matches. A failed implementer run is kept but never reused. Anything else, including a file it cannot read, runs the tests again. Advance still runs checkCommands and reports a reuse on stderr: "tests: reused the test run made at <time> on this tree" (PIP-008/R12, S25, S26).

Review round 2 tightened this: two projects in one repository can share a ticket ID, so the context includes the spec root and the test command. HEAD plus a diff was replaced by git's own tree object, so a project in a subfolder is compared correctly. Every entry point now replaces the kept run.

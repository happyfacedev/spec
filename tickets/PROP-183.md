---
id: PROP-183
type: proposal
title: Keep verified merge results and report test and stage refusals
status: open
stage: null
touches: [WSP-011, WSP-010, PIP-022, PIP-054]
violates: []
depends_on: []
changed: [INS-001, INV-002, PIP-022/R1, PIP-022/S10, PIP-034/S8, PIP-054, PIP-054/R3, PIP-054/S5, PIP-054/S9, WSP-006, WSP-006/S2, WSP-006/S3, WSP-006/S17, WSP-006/S26, WSP-006/S28, WSP-007, WSP-010, WSP-010/R3, WSP-010/R8, WSP-010/S14, WSP-010/S15, WSP-011, WSP-011/R2, WSP-011/R3, WSP-011/R9, WSP-011/S5, WSP-011/S25, WSP-011/S26, format.Config, format.Config.checkCache, workspace.MergeBaseMoved, workspace.MergedTestsFail]
questions:
  - id: Q1
    kind: blocker
    text: All 75 checks in the protocol manifests completed, but the model intent guard exits 1 on models/workspace/concurrency.qnt because the existing inv_all change requires approval 39db55540064fd1054a3d648302f627715a1b4337053c35a1a0fd714bbadea7c. The spec-writer owns this model change and its approval.
    default: null
    cites: [WSP-011/R9, INV-002, PIP-036/R1, PIP-036/R6]
    answer: "Approve: the inv_all change is the intended INV-002 exception (WSP-011/R9: a base moved only by eligible ticket-directory commits, judged from the tested base, needs no full re-run). Spec-writer adds an accepted ADR approving digest 39db55540064fd1054a3d648302f627715a1b4337053c35a1a0fd714bbadea7c and its models/approvals.json line."
    raised_by: tester
  - id: Q2
    kind: blocker
    text: "The tester stage ended with an invalid report: the documentation claim for WSP-006/S2 needs a passing test on the code before the build that the branch added or changed; no matching complete literal test title was found; the documentation claim for WSP-006/S3 needs a passing test on the code before the build that the branch added or changed; no matching complete literal test title was found. Answer to resume."
    default: null
    cites: []
    answer: "Owner: the proof scanner cannot read titles in tests/cli/merge-scenarios-suite.ts (TASK-018). Drop the WSP-006 documents claims (S2, S3); their tests stay in the suite and run in every full run. Keep PIP-034/S8, PIP-054/S5 and WSP-011/S26, whose tests are in *.test.ts files."
    raised_by: tester
---
On 2026-12-06, `spec merge BUG-005` ran the full suite for six minutes and refused because main moved during testing. The intervening commits changed only ticket records. When an ordinary merge's base advances only by ticket-file changes outside the test inputs, such as archiving closed records under `tickets/**`, include those commits and keep the passing test result. Any other base move still follows the full retry and refusal rules.

PROP-246 is included here. On 2026-12-17, `spec merge PROP-181` refused twice with only the failing test's name. Keep the complete output of a refused merge's test run and any rerun in a file under the project's spec state. Include that path and the first assertion lines in the refusal. Retain only the latest few files per ticket.

When a stage report already has an independent reason for refusal, an invalid local config must preserve that problem and the config diagnostic. Count the report refusal and exit 1 as PIP-022/R1 requires. A report that could otherwise proceed still gets the uncounted could-not-run outcome.

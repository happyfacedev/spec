# Historical verification

Verified on macOS with Node v26.9.0, npm 11.19.1 and Git 2.52.0.
For each side of each case, the baseline used a fresh detached Git worktree
created from the main repository under `/private/tmp/claude-501/spec-bench/`.
The following gate commands exited 0 at all 34 selected revisions.

```sh
export CI=true
npm ci --prefer-offline --no-audit --no-fund
npm run typecheck
npm run build
```

The table gives the exact focused test command used on **each** side and its
pass/fail counts. The pre-fix assertion failures came from existing historical
regressions. Both suites ran on all 17 pairs. Every focused suite was green
at the fixed revision. The TASK-007 and root-resolution revisions add tests in
the fix commit. Those suites also run and pass at the parent.

| ID | Production units | Command | Pre pass / fail (exit) | Fix pass / fail (exit) |
| --- | --- | --- | --- | --- |
| `BUG-001` | `TicketQuestionSchema`, `planAdvance`, `cmdAdvance` | `npm test -- --maxWorkers=1 tests/cli/advance-scenarios.test.ts` | 21 / 1 (1) | 22 / 0 (0) |
| `a67b4a8a` | `cmdNext`, `restartTicketStage`, `gateFor` | `npm test -- --maxWorkers=1 tests/cli/next.test.ts` | 17 / 2 (1) | 19 / 0 (0) |
| `PROP-038#R7F2` | `combineProblems`, `planCombine`, `patchTicketText` | `npm test -- --maxWorkers=1 tests/cli/ticket-combine.test.ts` | 10 / 4 (1) | 14 / 0 (0) |
| `PROP-048#R3F1` | `checkReport`, `renderGroup` | `npm test -- --maxWorkers=1 tests/core/documents-latest.test.ts tests/cli/documents.test.ts` | 6 / 3 (1) | 9 / 0 (0) |
| `PROP-060#R6F2` | `checkReport`, spec-review role prompt | `npm test -- --maxWorkers=1 tests/core/report-scenarios.test.ts tests/cli/brief-spec-review.test.ts` | 19 / 1 (1) | 20 / 0 (0) |
| `BUG-003` | `startLocked`, `findStash`, `restoreStash` | `npm test -- --maxWorkers=1 tests/cli/ticket-start-stash.test.ts tests/io/stash.test.ts` | 8 / 1 (1) | 9 / 0 (0) |
| `PROP-023#R10F1` | `addWorktree`, `waitForLockSync`, setup state in `ticket-runs.ts` | `npm test -- --maxWorkers=1 tests/cli/worktree-setup-concurrent.test.ts` | 0 / 2 (1) | 2 / 0 (0) |
| `PROP-055#R3F1` | `rebuildGenerated`, `mergeLocked`, `syncWithBase` | `npm test -- --maxWorkers=1 tests/cli/generated-files.test.ts` | 9 / 6 (1) | 15 / 0 (0) |
| `PROP-101#R6F1` | `cmdAdvance`, stored report and transcript | `npm test -- --maxWorkers=1 tests/cli/advance-check-could-not-run.test.ts tests/cli/advance-record.test.ts` | 14 / 2 (1) | 16 / 0 (0) |
| `9e850f4e` | `explicitSpecRoot`, `renderShownTicket` (display-only edit) | `npm test -- --maxWorkers=1 tests/cli/config-set-lock.test.ts tests/cli/spec-root.test.ts` | 29 / 1 (1) | 30 / 0 (0) |
| `22395fac` | `runCommand` (direct source CLI) | `npm test -- --maxWorkers=1 tests/cli/stdin-open.test.ts` | 3 / 1 (1) | 4 / 0 (0) |
| `BUG-002` | `changedPaths`, `checkReport` | `npm test -- --maxWorkers=1 tests/io/git.test.ts tests/cli/scope-rename.test.ts` | 13 / 1 (1) | 14 / 0 (0) |
| `PROP-074#R7F1` | `stashStage`, `cmdNext` | `npm test -- --maxWorkers=1 tests/cli/generated-files.test.ts` | 31 / 4 (1) | 35 / 0 (0) |
| `PROP-102#R6F2` | `parseTestReport`, JUnit validation | `npm test -- --maxWorkers=1 tests/core/test-report.test.ts tests/core/test-report-scenarios.test.ts` | 33 / 4 (1) | 37 / 0 (0) |
| `TASK-007#R1F1` | `populateFixedRepositoryFacts`, `ticketGitState` | `npm test -- --maxWorkers=1 tests/io/git-cache.test.ts tests/cli/ticket-live-state.test.ts` | 26 / 0 (0) | 34 / 0 (0) |
| `DOC-I18` | `renderNewTicket` | `npm test -- --maxWorkers=1 tests/cli/ticket-new.test.ts` | 19 / 1 (1) | 20 / 0 (0) |
| `b548033f` | `resolveSpecRoot`, `followLinks` | `npm test -- --maxWorkers=1 tests/cli/spec-root.test.ts` | 25 / 0 (0) | 26 / 0 (0) |

## Selection decisions

- Each pre-fix SHA is the first parent of the first implementation fix for the
  selected behavior. The full bounds are in [cases.json](cases.json). Source
  changes took precedence over the audit's dates, tags and cited review SHAs.
- BUG-003 groups the initial stash-list change and its typed-error correction.
  The chain includes a sync with an unrelated test-only change. The production
  diff is confined to stage start and stash handling. The focused suites do
  not include the unrelated test file.
- PROP-023 groups the two overlapping-add findings addressed by one
  serialization change. Its earlier checkout-identity finding had a separate
  implementation change and is outside this case.
- PROP-038 groups the combine refusals, dependency handling and immediate
  ticket edits in one change. The audit's reviewer SHA comes after the
  implementation. Refusing worktree-held tickets also makes the audit's
  reported rollback sequence inapplicable at the fixed endpoint.
- PROP-048 and PROP-055 group changes within one test-admission and one
  generated-output behavior, respectively. PROP-060 includes the same-stage
  prompt adjustment. PROP-074 includes the adjacent start diagnostic.
- PROP-102 groups fixes for acceptance and rejection of the same XML input
  format. TASK-007 groups the Git fact and ticket-worktree parity corrections
  in `6a713a42`. The two cited audit findings share that implementation.
- `22395fac` covers the direct CLI input path. The audit also references
  `12724097` for the pinned-launcher path. That later endpoint includes a
  broad intervening orchestration/installation change and is outside this case.
- Findings F2–F5 and C1–C8, BUG-005, BUG-009 (and the related BUG-008), and both
  PROP-136 round 15 findings are excluded. The selected restart case
  `a67b4a8a` exercises admission against the ticket/base spec views. The
  findings' interrupted-start and branch rollback cases exercise different
  state transitions.
- Dropped `9ff269f3` because parent `e6c159ae` failed typecheck and build with
  the missing `../core/dispatch-allows` import. The early `3ab520cb`,
  `ab4fb948` and `a4fbf66b` cases had no historical root `spec/`.
  The audit groups BUG-006 and BUG-007 as test-suite infrastructure.
  BUG-011 and BUG-012 did not have a fix in the branch history used here.

## Additional kit checks

- The calibration replay printed CAUGHT and MISSED with the expected exit
  pairs. A synthetic payload that reported a finding on the fixed revision
  produced INVALID (runner exit 2).
- The author export smoke check used a fresh path outside the repository.
  It checked that Git metadata, tickets, tests, and coordinator files were
  absent. It typechecked the source-only export, started the CLI, ran a
  fast-check property in Vitest and ran a Quint model with its TypeScript backend.
- `python3 models/bench/check-briefs.py` printed 34/34 PASS.
- The current branch typecheck passed. Repository-wide lint reports an
  existing unnecessary conversion in `models/run.ts:80`.

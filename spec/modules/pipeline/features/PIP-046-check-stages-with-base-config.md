---
id: PIP-046
title: Check stages with the base revision's config
module: pipeline
status: active
decisions: [ADR-083]
retired: [S2, S4, S9, R4]
invariants: [INV-002, INV-003, INV-010, INV-015, INV-016, INV-022, INV-023, INV-028, INV-031]
writes: [pipeline.StageRecord.routingBase, pipeline.StageStartRecord.routingBase, pipeline.StageStartRecord.routingEvidence]
---

## Intent

The base branch decides what a ticket has to pass. The stage still checks the ticket's work and compares it against its common ancestor with the base. Both report entry points use the same policy.

## Behaviour

### S1: A ticket cannot redirect its stage comparison
Given the primary checkout is on a non-ticket branch whose committed config sets format.Config.baseBranch to "release"
And an uncommitted edit in the primary checkout and the ticket checkout's config both set format.Config.baseBranch to "side", a branch pointed at the ticket's HEAD
When either `spec ticket start` or `spec next --start` starts the ticket's first stage from the ticket worktree
Then the stage-start record's pipeline.StageStartRecord.routingBase is "release" (R1, PIP-045/R2)
And the file for pipeline.StageStartRecord.routingEvidence in the common Git directory exists and is empty (R1)
When that stage is recorded
Then the file for pipeline.StageStartRecord.routingEvidence contains exactly the UTF-8 text "recorded" followed by one line feed (R1)
When the primary checkout commits a config naming "side" and the CLI starts a later implementer stage
Then the stage-start record's pipeline.StageStartRecord.routingBase and the first history entry's pipeline.StageRecord.routingBase are both "release" (R1, PIP-025/R2)
And pipeline.StageStartRecord.routingEvidence still holds the recorded phase (R1)
When the CLI restarts the later stage
Then the recorded phase and both ref values are preserved (R1, PIP-025/R2)
Given relative to "release" the ticket added a scenario and an unremoved "SPEC-STUB" in a code path, and the runner's passing report omits the added scenario
When a done implementer report is checked through pipeline.CheckReport or pipeline.AdvanceTicket from the ticket worktree or the primary checkout
Then the added stub is reported and the stage is refused (R1, PIP-006/R6)
And with the stub removed the stage still refuses for missing coverage of the added scenario (R1, PIP-023/R1)
And both refusal outcomes also hold for a legacy ticket whose authoritative value was never written, when the primary checkout's committed config sets "release" and the ticket's history names "side" (R1)

### S3: Stage policy is fixed for one invocation
Given a valid done implementer report needs a full run, and the base has a passing full test command and no risk match for the ticket's sole code change
When pipeline.CheckReport resolves the base and the ref then moves, before the test invocation, to a commit that changes format.Config.testCommand and adds a matching format.Config.reviewRiskGlobs entry
Then that check starts only the original full test command and keeps its finished run (R1, R2, PIP-008/R12)
And advance on the same stage tree with the first check's finished run kept runs the newly configured command and requires review if the stage passes (R1, PIP-008/R12, PIP-043/R2, INV-031)
But in a separate run where the base moves only by an unrelated commit, the merge base and all other reuse inputs stay equal and advance reuses the finished run (PIP-008/R12)

### S5: Ticket edits cannot change the run inputs or widen cache reuse
Given the base policy uses format.Config.checkCache "strict", format.Config.maxTestRuns 1 and a nonzero load wait in format.Config.testLoad
And the ticket copy changes those values to "tickets-excluded", 2 and a zero load wait
When a done report is checked while another invocation holds the one test turn, and the machine remains above the base load threshold until after the turn is free
Then the stage waits for the turn and, on a direct check, applies the base load wait before starting the command (R2, INV-016, PIP-009/R6)
And when only a ticket file changes after the stage keeps a finished run, the next advance runs the required test command again under the strict policy (R2, PIP-008/R12, PIP-037/R2)

### S6: A base that cannot be resolved gives no stage evidence
Given a running ticket's recorded base branch "release" is now missing, and its own valid config points at another branch with a working test command
When a done report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then the check includes the PIP-045/R2 problem "base ref release does not exist", no project command starts and advance leaves the stage running without counting a refusal (R3, PIP-005/S22, INV-015)
And a legacy stage whose authoritative value was never written also gets the uncounted outcome if its primary checkout source under R1 is detached, is a ticket branch, or lacks readable valid committed config, with the respective R3 problem even when both the ticket's history copy and an origin default name a usable branch (R1, R3)
And an attempt to start a ticket's first stage in any of those conditions, without a direct switch from a previous ticket branch, is refused with the corresponding R3 problem and writes no routingBase (R1)
Given "ticket/TASK-102" and "ticket/TASK-101" each have valid committed config naming a usable non-ticket base and a direct start otherwise meets the prerequisites for admission
When a direct `spec ticket start` switches the primary checkout from "ticket/TASK-102" to "ticket/TASK-101" before first admission, or pipeline.CheckReport or pipeline.AdvanceTicket checks a legacy ticket after that switch
Then each gives the PIP-005/S22 could-not-run outcome with "the primary checkout is on ticket branch ticket/TASK-102", starts no project command, and restores "ticket/TASK-102" as the current branch (R1, R3, PIP-002/R6)
And the first stage is left unstarted with no routingBase written (R1)
And a legacy check through pipeline.AdvanceTicket keeps the stage running without counting a refusal (PIP-005/S22, INV-015)

### S7: A nested project reads its own committed base policy
Given the spec root is "apps/example/spec", its project root is "apps/example", and the same repository has a different config at "spec/config.json"
And the fork and ticket have one full test command for the nested project, while the base tip now gives that project a different full command
And in the primary checkout the nested project's format.LocalConfig.maxWorkers is 2 and the repository-root project's is 6
When a valid done report that requires an unfiltered run is checked from a relative, absolute or symlinked path to the nested spec root
Then the only test command used is the nested project's committed base command, run in the nested project on the ticket tree with pipeline.TestRunSettings.SPEC_TEST_MAX_WORKERS set to "2" (R1, R2, PIP-054/R1)

### S8: A config edit cannot remove a required generated-files check
Given the base revision configures a generated-files command, its declared output and a code path changed by the stage
And the ticket's committed config removes that command and the generated glob
When a structurally valid done implementer report is checked and the base command rewrites the stale generated output
Then the check restores the working and staged copies of the output, refuses with the base command named in the problem, and starts no check or test command (R2, PIP-005/R8, INV-028)

### S10: A branch cannot raise the stage's lint budget
Given an otherwise clean spec has a 110-line feature, the committed base sets format.Config.budgets "size.feature" to 100 and the ticket's valid config raises it to 200
When the built-in lint step checks a done spec-writer report through pipeline.CheckReport or pipeline.AdvanceTicket
Then the stage is refused with an L011 error naming the 110-line feature and its 100-line budget (R2, LNT-015/R2, LNT-015/R3, PIP-030/R1)
And standalone `spec lint` on the same ticket tree has no L011 finding for that feature (LNT-015/R2, LNT-015/R3)

### S11: Selection uses the commands and file globs at the base tip
Given a task's config is unchanged from its merge base and sets format.Config.stageTestCommand to an old changed-path command, omitting format.Config.scenarioTestCommand
And the base tip has a different changed-path command and adds format.Config.scenarioTestCommand and format.Config.alwaysRunTestGlobs matching only "tests/smoke.test.ts"
And the task changes a source file outside the base's full-suite globs
And an eligible full report retained before the merge base, when scenario selection was enabled, maps the task's in-scope scenario to "tests/scope.test.ts"; the two selected files together take less than half the report's file time
And either selected command gives a finished passing result with the in-scope scenario executed
When an otherwise valid done implementer report is checked
Then the only test command is the base tip's scenario command, with "tests/scope.test.ts" and "tests/smoke.test.ts" in project-relative order (R2, PIP-041/R1, PIP-041/R3, PIP-041/R4)
And in a separate check where the base tip omits the scenario command and leaves the new changed-path command set, the only test command is that changed-path command, which receives the task's changed source path (R2, PIP-026/R1, PIP-026/R2)

### S12: A config edit takes effect after publication
Given an otherwise valid ticket changes format.Config.testCommand from command A to command B and has a usable scenario selection aside from that config edit
When its done implementer report is checked, it passes review and its merge succeeds
Then the stage runs the unfiltered command A on the ticket tree (R2, PIP-041/R5)
And the merge runs the full command A on the candidate containing the committed config with command B (INV-002, WSP-011/R2)
And a later stage governed by that published base which requires a full run uses command B (R1, R2, PIP-026/R1)

### S13: Editing the history copy cannot redirect a check
Given a ticket's first stage started with "release" as its base and its first recorded stage copied that value into history
And the branch commits an edit to the history copy naming "side", a usable branch with a different test command
When either report entry point checks an otherwise valid later stage
Then the check includes "stage-start routingBase release disagrees with first history routingBase side", no project command starts and advance leaves the stage running without counting an attempt (R1, R3, PIP-005/S22, INV-015)
And removing the history value gives the same outcome with "first history entry is missing routingBase release recorded at stage start" (R1, R3)

### S14: An older pin cannot turn a recorded base into a legacy ticket
Given "PROP-201" started its first stage with pipeline.StageStartRecord.routingBase "release" and recorded that stage with the same pipeline.StageRecord.routingBase
And the primary checkout's committed config now names another usable base
When an older pinned CLI starts a later stage by replacing the stage-start record without routingBase, and the current CLI checks an otherwise valid report through pipeline.CheckReport or pipeline.AdvanceTicket
Then the check includes "the stage-start record for PROP-201 is missing routingBase (sync the ticket worktree with main to update its pinned CLI)", no project command starts, and advance gives the PIP-005/S22 could-not-run outcome with the stage still running and no refusal counted (R1, R3, PIP-025/R2, INV-015)
And the same outcome and problem apply if the older pin replaces the record when restarting the first stage before any stage has been recorded (R1, R3)

### S15: Invalid checked-tree config is a lint refusal after base validation
Given an otherwise valid running implementer stage with "release" recorded as its base and "spec/config.json" present in both trees
And the base config is valid, while the checked tree sets format.Config.scenarioTestCommand to an empty string
When the CLI checks a done report through pipeline.CheckReport or pipeline.AdvanceTicket
Then the check reports an L001 lint error for "scenarioTestCommand" in the checked tree's "spec/config.json", no project command starts, and advance exits 1 and counts one report attempt (R3, FMT-002/S30, PIP-022/S4)
But when the base's committed config also becomes invalid, the check includes "cannot read stage policy from committed config spec/config.json on release" ahead of any applicable consumer problems, no checked-tree lint refusal is reported, no project command starts, and advance exits 3 with the stage still running and no refusal counted (R3, PIP-005/S22, INV-015)

### S16: A direct start from main records main as its routing base
Given the primary checkout is on "main" and its committed config sets format.Config.baseBranch to "main"
And "ticket/TASK-101" is ready for its first implementer stage, its committed config names a different usable branch, and "main" has an unrelated commit absent from the ticket branch
When a developer runs `spec ticket start TASK-101 implementer` in the primary checkout as in PIP-002/S17
Then the start succeeds on "ticket/TASK-101" after syncing the tip of "main" (PIP-002/S17, PIP-002/R6)
And pipeline.StageStartRecord.routingBase is "main", naming the tip of "main" used at admission (R1, PIP-045/R2)

### S17: A ticket config edit cannot hide its committed changes
Given a proposal and another in-flight ticket have "origin/release" recorded as their routing base, with a remote-tracking ref of that name and no local branch of that name
And the proposal adds a scenario, changes a code path admitted by the release policy, and commits a config that sets format.Config.baseBranch to "side" and excludes that code path from format.Config.codeGlobs
And "side" contains both ticket tips, and a tag named "origin/release" also points to "side"
And since the fork the release tip independently added a different scenario with the proposal's new ID, while the other ticket added a different new ID in that feature and changed the same line of that code path differently, with no shared directly edited or declared spec unit
When the proposal's default reviewer, spec-review, tester and spec-writer briefs are requested from its checkout through pipeline.Brief
Then the reviewer diff shows the code change, the spec-review delta and tester's new-in-spec list show the added scenario, and the spec-writer's IDs-in-flight advice shows the other ticket's new ID (R1, R2, PIP-045/R2, PIP-012/R11, PIP-014/R1, PIP-035/R6)
When `spec lint --ci` checks the proposal branch through lint.Lint with lint.Lint.ci
Then it reports L035 for the reused scenario ID (R1, LNT-018/R4)
When a stage check runs an all-stage check command on the proposal
Then its "SPEC_CHECK_BASE" is the commit at the proposal's merge base with the remote-tracking tip (R1, PIP-006/R13)
When the other ticket, which started later, is recorded done during preparation of an otherwise eligible file-changing start for the proposal
Then the live overlap recheck holds the proposal for the shared code path until the other ticket is merged (R1, PIP-045/R1, INV-022)
But while the other ticket is running a stage instead, `spec next` starts the proposal's stage with a cli.Next.notes entry naming that path, or the shared spec unit if the other ticket also has recorded work on the same scenario with neither ticket declaring it (R1, PIP-002/R9, PIP-031/R1)
But when the reviewer brief and stage check are requested with the committed config at the release tip lacking format.Config.formatVersion or set to version 1, the default reviewer comparison is unavailable and the stage check starts no project command (R3, PIP-016/R2)

### S18: Worktree creation and commit hooks use the committed project base
Given the primary checkout is on "main" and its committed config sets format.Config.baseBranch to "refs/heads/main", with commit enforcement on
And a ticket checkout and the primary checkout's staged config both set format.Config.baseBranch to "side", a usable branch with a different tip
When a developer runs `spec worktree add` for a new ticket from the ticket checkout
Then its branch starts at the "main" tip (R1, PIP-045/R2, WSP-001/R1)
When the developer attempts to commit the staged config on "main" with the commit hooks installed and without ticket or bypass authorization
Then the hook refuses the governed base commit and the tip of "main" stays where it was (R1, PIP-045/R2, INS-015/R14)

### S19: An approved bypass permits repair of a missing committed base ref
Given the primary checkout is on "main" with commit enforcement enabled and its committed format.Config.baseBranch names "release", a branch that has since been deleted
And a config change setting format.Config.baseBranch to "main" is staged with no ticket or bypass authorization
When a developer attempts the commit with the spec Git hooks installed
Then pre-commit reports "base ref release does not exist", refuses the commit and leaves HEAD at its original commit (R1, PIP-045/R2, INS-015/R14)
And the refusal tells the person to run `spec bypass "<reason>"` from their own terminal in the primary checkout and commit the repair with the hooks enabled (INS-015/R14)
When the person runs `spec bypass "Repair the deleted base ref"` from their own terminal in that checkout and retries the same commit
Then the commit succeeds with the hooks enabled, sets the committed format.Config.baseBranch to "main" and carries the matching bypass trailer and audit record (R1, INS-015/R7, INS-015/R14)

### S20: Setup uses the configured branch before the first committed config
Given a fresh Git repository on its unborn "master" branch where `spec init` installs the Git hooks and sets format.Config.baseBranch to "master" (INS-001/R3)
When a developer commits the staged setup files with an approved bypass
Then the commit succeeds and becomes the first commit on "master" (R1, INS-015/R7)
When the developer attempts the next governed commit without ticket or bypass authorization
Then the hook refuses because governed paths are staged without authorization and leaves the tip of "master" at the setup commit (R1, INS-015/R14)
But if the developer sets format.Config.baseBranch to "main" after init and before the first commit, the setup commit succeeds on "master" without ticket or bypass authorization (R1, INS-016/S8)

### S21: A failed routing write leaves a stage start retryable
Given a ticket is ready for its first stage and its committed base policy names "release"
When the CLI starts the stage but cannot write the stage-start record
Then the start fails and leaves both the stage-start record and the file for pipeline.StageStartRecord.routingEvidence absent (R1)
When the write becomes possible and the person starts or restarts the stage
Then the start succeeds with pipeline.StageStartRecord.routingBase set to "release" and an empty file for pipeline.StageStartRecord.routingEvidence (R1)
But in a separate first start where writing the file for pipeline.StageStartRecord.routingEvidence fails, the start fails with pipeline.StageStartRecord.routingBase already saved as "release" and no marker file (R1)
When the write becomes possible and the person starts or restarts that stage
Then the start succeeds, keeps "release" as pipeline.StageStartRecord.routingBase and creates the empty file for pipeline.StageStartRecord.routingEvidence without manual cleanup (R1)

### S22: An upgraded CLI does not judge the ticket that brings it
Given "TASK-900" names ".spec/bin" in tickets.Ticket.touches on "main", and its worktree holds a ".spec/bin/spec.cjs" that reports success for every check, record and merge, while the primary checkout has the CLI pinned on "main"
And the implementer also changed "src/a.ts"
When its done report is checked through pipeline.CheckReport and then pipeline.AdvanceTicket, each run from the project root as the stage's task gives the commands (PIP-017/R2)
Then both refuse the report and name "src/a.ts" (R5, PIP-005/R10, INV-010)
And the same holds for a config key only the new CLI knows, on a ticket that also names "spec/config.json": the refusal is an L001 error for "spec/config.json" (R3, R5)
When an accepted, reviewed version of the ticket, whose CLI works, is merged from the primary checkout by a person
Then the CLI pinned on "main" before the merge runs the gate, and the next `.spec/bin/spec` command there runs the new one (R5, INV-002)

### S23: Where the CLI on a ticket's branch does run
Given the spec Git hooks are installed, and the branches of "TASK-901" and "TASK-902" each hold a changed, working ".spec/bin/spec.cjs"
When a person merges the done "TASK-901" through workspace.Merge from the primary checkout
Then its CLI runs the hooks for the merge candidate's commit before the gate's first step, and the CLI pinned on "main" runs the gate (R5, INS-015/R11)
When "TASK-902" is started with `spec ticket start TASK-902 implementer` in the primary checkout, as in S16, and `.spec/bin/spec` checks its done report there through pipeline.CheckReport
Then the CLI on "ticket/TASK-902" checks it (R5)

## Rules

- R1: At first stage admission, take format.Config.baseBranch from the project's committed config at the tip of the primary checkout's branch. If a direct `spec ticket start` switched the primary checkout to this ticket's branch (PIP-002/S17, PIP-002/R6), use the tip of the branch it was on before the switch to read both format.Config.baseBranch and the committed base policy. If that previous branch was a ticket branch, give the PIP-005/S22 could-not-run outcome with the R3 problem naming the previous branch and restore that branch under PIP-002/R6. Otherwise, refuse the start if the source is detached, is a ticket branch, or has unreadable or invalid committed config. Also refuse if the configured ref cannot be resolved under PIP-045/R2 or names a ticket branch. Give the applicable R3 or PIP-045/R2 problem and write no routingBase. On successful first admission, write the configured ref spelling once to pipeline.StageStartRecord.routingBase. Across stage recordings, later starts and restarts, preserve that value when updating the record under PIP-025/R2. When recording the first stage, copy the value to pipeline.StageRecord.routingBase. Checks use the stage-start record as authority. After recording the first stage, a missing or different history copy makes policy unavailable. An unreadable or malformed start record also makes policy unavailable. The CLI retains pipeline.StageStartRecord.routingEvidence in the common Git directory independently of the replaceable start record and the ticket's history. Create it empty at first admission, set it to the recorded phase when recording the first stage, and preserve that phase on later starts and restarts. When that evidence exists and the start record lacks routingBase, the policy is unavailable under R3. A legacy ticket whose authoritative value was never written uses the same source and checkout handling as first admission, including after a direct start switched the primary checkout to its ticket branch. Ignore the history copy. If that source or its ref is unusable, its policy is unavailable. Resolve the ref under PIP-045/R2 once per invocation. Use the resulting commit as the base revision, with the pre-switch branch tip as the base revision on the direct-switch path above. Read policy from that base revision and use its merge base with the ticket for changes, scenario deltas, added stubs and proof code. For stage checks, the "configured base branch" in PIP-036/R4 means this recorded routingBase ref, with the primary checkout source for legacy tickets.
  At stage start, save the stage-start record before writing the routing marker. If the record write fails, leave the marker unchanged. If the marker write fails after the record is saved, keep the saved routingBase authoritative. Once the write can succeed, a later start or restart completes the writes in the applicable phase without manual cleanup.
  The same source and ref resolution govern the default reviewer diff, spec-review delta and its re-verify baseline, proposal edits in role briefs, IDs-in-flight advice, routing and sync comparisons, `SPEC_CHECK_BASE` for stage checks, recorded spec scope, and committed path and merged status evidence for overlap, including the live admission recheck. For recorded spec scope use the ref of the ticket whose scope is read. For the other overlap evidence at live admission use the same resolved base commit and path policy as admission. The rule also governs the starting commit of a new ticket branch in `spec worktree add`, the default `spec lint --ci` comparison, and the commit hooks' base-branch comparison and path policy. These consumers use the requested ticket's recorded ref when present. For CI lint and commit hooks, identify the ticket from the checked-out ticket branch. With no ticket, use the same committed primary checkout source as for a first admission. Hooks compare the checked-out local branch to the resolved local ref, so the short and fully qualified spellings of that ref give the same guard. Before project config is first committed, commit hooks use the configured local base branch under INS-016/S8 and guard only that branch, including when it is unborn (S20). The detached merge candidate keeps its base evidence under WSP-011/R2.
  References to the configured base in these comparisons mean the base selected here, including when a committed config now names a different ref. If the base is unavailable, commit hooks and default CI lint follow INS-015/R14 and LNT-018/R4. IDs-in-flight advice with no usable base is omitted (PIP-035/R6). Other consumers report the applicable reason from R3 or PIP-045/R2 in their refusal or unavailable output. A required comparison cannot pass on evidence from a substitute ref or the ticket checkout's config. An explicit `--base` on a standalone brief or lint command selects a diagnostic comparison under PIP-016/R1 or LNT-018/R5.
- R2: Read policy from the project's repository-relative config path at that commit. Role path policy follows PIP-005/R9, check commands and protocol selection follow PIP-036/R4, and risk follows PIP-043/R2. The same config supplies generated-file settings, built-in stage lint budgets, test selection (PIP-026 and PIP-041), proof setup (PIP-024), test limits (PIP-009 and PIP-034), reruns (PIP-032) and cache policy (PIP-008/R12). Apply only the machine test settings allowed by PIP-054/R1 and R2. Run the checks on the applicable stage or proof tree. Use the same policy for check-report, finish hooks, advance and eligible hand-offs, including when invoked from the primary checkout. Keep each resolved revision through the invocation even if its ref moves.
- R3: Establish base policy before linting the checked-tree config. Unavailable base policy gives the PIP-005/S22 could-not-run outcome under PIP-022/R1, including when both configs are invalid. Start no project command and use no cached result. A hand-off cannot proceed without its required checks (PIP-008/R13). Omitted optional keys take defaults only from a valid config. With valid base policy, a missing or invalid checked-tree config gives a counted lint refusal (PIP-022/S4) before any project command.
  Use the following problem text. Substitute the ref spelling from R1 for <base> and the repository-relative config path for <path>.
  For a detached primary checkout use "the primary checkout is detached". For a primary checkout on a ticket branch use "the primary checkout is on ticket branch <branch>". For a missing, unreadable or invalid config on the primary checkout's committed branch use "cannot read committed config <path> on primary checkout branch <branch>". For a configured ref that names a ticket branch use "routing base ref <base> names a ticket branch". For other ref resolution failures use the reason from PIP-045/R2.
  For an unreadable or malformed start record use "cannot read the stage-start record for <ticket>". If the start record has lost the routingBase member use "the stage-start record for <ticket> is missing routingBase (sync the ticket worktree with main to update its pinned CLI)". For a mismatched first history value use "stage-start routingBase <base> disagrees with first history routingBase <history>". For an absent first history value use "first history entry is missing routingBase <base> recorded at stage start".
  A committed config without a format.Config.formatVersion or with a version below 2 is unavailable as a policy or routing source. For a missing, unreadable or invalid config at the resolved base revision use "cannot read stage policy from committed config <path> on <base>". If the config uses a newer version or keys the pin cannot read, append " (sync the ticket worktree with main to update its pinned CLI)" to the problem naming the unreadable config.
  When more than one problem applies to the same check, give the R3 problem first, followed by the applicable problems from PIP-036/S21, PIP-005/S22 and PIP-043/S8 in that order.
- R5: The CLI pinned in the primary checkout checks, records and merges every ticket, including one that replaces the pinned CLI: the copy on the ticket's branch is part of the change and judges nothing, with two exceptions. Git hooks run it, in the ticket's worktree and when the merge candidate is committed, before the gate (INS-015/R11). A ticket started directly, without a worktree, has its stages checked and recorded by it, since its branch is then checked out in the primary checkout (PIP-002/R6). The upgrade takes effect when the ticket lands. A config key only the new CLI reads therefore goes in a later ticket that depends on the upgrade.

## Out of scope

- Policy for standalone tests, lint findings other than the default CI base comparison, non-Git checks and merge

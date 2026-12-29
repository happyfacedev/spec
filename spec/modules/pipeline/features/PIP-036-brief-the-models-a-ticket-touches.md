---
id: PIP-036
title: Tell a role which executable models its ticket touches
module: pipeline
status: active
decisions: [ADR-081]
invariants: [INV-015]
retired: [S24, R10]
---
## Intent
A project's executable models cite the rules they check. Each role's brief names the models the ticket touches and explains the role's work on them. Stages run the Quint protocol gate when a changed path matches a configured glob. Before the first implementer stage a tester can record an expected failure for a newly added invariant or witness. Every merge checks the protocol models on its candidate. This project's stages check changes to model intent against the stage base.

## Behaviour
### S1: A ticket that touches a modelled feature is told which models to update, in the words of each role
Given the project's model impact index, computed from its models and spec, lists "models/workspace/lock.qnt", whose gate manifest is "models/workspace/lock.gate.json", for "PRV-001/S1", "PRV-001/S2" and "SET-001", and "models/order.invariants.ts" for "CNV-003/R2", and "PROP-201" touches "PRV-001" and "SET-001" and not "CNV-003"
When `spec brief <role> PROP-201` runs through pipeline.Brief for the spec-writer, the spec review, the tester, the implementer and the reviewer
Then each brief holds "## Executable models" just before "## Neighbours" (R1)
And the spec-writer's line assigns it changes to spec-owned model intent, including Quint definitions and "*.invariants.ts" predicates, and tells it to report the behaviour the models must follow (R1)
And the tester's line limits its model edits to test-owned inputs, including gate manifests and witness fixtures, and tells it to run the applicable protocol check and list verified expected failures in pipeline.Report.expectedModelFailures (R1, R6)
And the implementer's line assigns it changes to model tools owned as code, tells it to pass the applicable protocol check, and tells it to report a model mismatch requiring another role's edit as a blocker (R1)
And both lines tell their roles to report a mismatch requiring a change to a spec-owned "*.qnt" or "*.invariants.ts" file as a blocker naming the model file and citing the rule it must satisfy, and give the person's `spec ticket answer <TICKET> <Q> <text> --back spec-writer` route (R1, TKT-006/R4)
And the spec review and reviewer lines tell those roles to check that the model change matches the spec change and give the standalone diagnostic command `npm run models -- --guard <base>` for its Review list (R1, R2)
And it then holds the line "- models/workspace/lock.qnt (gate models/workspace/lock.gate.json): PRV-001/S1, S2; SET-001" and no line for "models/order.invariants.ts" (R1)
And the same brief cut to fit a budget by PIP-013 still holds the group whole (R1)

### S2: No index, no group
Given no model of the project cites a feature of its spec, or none cites a feature in the scope of "PROP-201"
When `spec brief <role> PROP-201` runs through pipeline.Brief for any role
Then the brief does not hold "## Executable models", and holds the groups of PIP-012/S2 as before (R1)
And a brief for a unit instead of a ticket holds none, whatever the index lists (R1)

### S3: Standalone model diagnostics retain their scope and full-run options
Given the model impact index cites a rule of PIP-001 and the working-tree diff from a base revision changes only an uncited feature
When `npm run models -- --guard <base>` runs
Then it reports "SKIPPED (no modelled unit touched)" for the Quint gates and still runs the explorer and model intent guard (R2)
But a diff that changes the feature file of PIP-001 or any file under "models/" runs the Quint gates (R2)
And `npm run models` and `npm run models -- --guard <base> --all` run the Quint gates regardless of the diff (R2)

### S4: The gate accounts for its required checks
Given a Quint gate manifest requires scripted runs, an invariant, a known re-check and a witness
When the model runner runs the gate
Then it reports how many of the required checks completed and fails if any of them has no completed result (R3)
And a witness is reached when Quint reports a violation of the witness property, and is unreached if the simulation finishes without one (R3)
But a tool error or an exceeded time limit leaves the required check missing, and the runner reports "ERROR" or "TIMEOUT" respectively (R3)
And `models/workspace/check.sh` distinguishes an invariant violation from a tool error or an exceeded time limit (R3)

### S5: Protocol checks follow the changed paths and the stage
Given format.Config.checkCommands at the base branch tip has a string check, a format.StageCheckCommand with stages "all", and a format.ProtocolCheckCommand with stages "protocol" and protocolGlobs ["locks/**", "turns/**", "merge-order/**", "worktree-setup/**", "sync/**"]
When pipeline.CheckReport or pipeline.AdvanceTicket checks an otherwise valid done report on a branch whose only changes are outside those globs
Then the protocol command does not start and the other commands follow PIP-006/R7 and R13 (R4)
But when the branch changes a path in any one of the five globs, the protocol command runs in its configured position for a done tester or implementer report and gets the ticket merge base in "SPEC_CHECK_BASE" (R4)
And a deletion, either path of a rename, or a staged, unstaged or non-ignored untracked change under a glob selects the check too (R4)
And an ignored untracked file under a glob does not select the check (R4)
And a change to "locks/nested/.state" selects the check, while a change only to "Locks/nested/.state" does not (R4)
And a done spec-writer, spec-review or reviewer report starts no protocol command even on that branch (R4)
And at the done tester or implementer check, if the ticket config narrows the globs or replaces the command, a path covered by the base globs still runs the base command in its configured position (R4)
And a path covered only by a glob the ticket config adds does not start the protocol command (R4)

### S6: The automatic model command checks three protocol manifests
Given this project's protocol check command and a usable comparison base
When a done tester stage check sees a change to "src/io/test-run-turn.ts" or "models/workspace/turns.gate.json"
Then it runs the protocol command, which runs the gates from "models/workspace/concurrency.gate.json", "models/workspace/merge-order.gate.json" and "models/workspace/turns.gate.json" and compares those models' intent against "SPEC_CHECK_BASE" (R4, R5)
And it skips "models/workspace/scenarios.gate.json", the TypeScript stage-order explorer and the completeness, export and surface reports (R5)
But when the only change is to "models/pipeline/stage_order.faults.ts", no executable model check starts at the stage (R4, R5)
And when the only change is to "models/completeness/exports.ts", the protocol command runs the same three gates (R4, R5, R8)

### S7: Test first accepts verified new model failures
Given an otherwise valid done tester report before the first implementer stage of a ticket whose scope includes "PIP-009"
And the branch adds an "inv_held" declaration line to "models/workspace/turns.qnt" and a "w_waiter" witness name line to "models/workspace/turns.gate.json"
And the selected protocol command finishes with exit 1 for the violated "inv_held" invariant and the unreached "w_waiter" witness
And the command's stdout includes `SPEC_MODEL_FAILURES [{"id":"models/workspace/turns.qnt#invariant/inv_held","kind":"invariant","added":true,"cites":["PIP-009/R3"]},{"id":"models/workspace/turns.qnt#witness/w_waiter","kind":"witness","added":true,"cites":["PIP-009/S25"]}]`
And pipeline.Report.expectedModelFailures lists those two IDs in that order
When pipeline.CheckReport checks the report
Then it prints "report ok" and exits 0, and the JSON form returns both IDs in the parsed pipeline.Report.expectedModelFailures (R6)
And pipeline.AdvanceTicket accepts the same report, keeps the invariant and witness on the ticket branch, and keeps both IDs in pipeline.StageRecord.expectedModelFailures (R6, R7)
But when the tester is in the tests lane, the command's nonzero exit moves the ticket to the full lane for the implementer (R6, PIP-021/R7)

### S8: The tester cannot waive an unrelated or unverifiable failure
Given the report and protocol check of S7
When a failed property name appears only on unchanged lines even though the branch edits its body or run profile, a failed property cites no live scenario or rule in the ticket's scope, or the check also sees an unapproved model weakening, a tool error or an incomplete check
Then pipeline.CheckReport rejects the report with a problem naming the failed command and exits 1, even if the report lists every ID the command printed (R6)
And the evidence for a failed property whose name appears only on unchanged lines has `"added":false` (R7)
And pipeline.AdvanceTicket gives pipeline.InvalidReport and records no done tester stage (R6)
And a timeout, a missing merge base, a nonzero exit without evidence or malformed evidence cannot be treated as an expected failure either (R4, R6, R7)
And when the base tip resolves and its committed config is valid but it has no merge base with the ticket branch, the protocol command does not start and the only model problem is "<command> cannot select protocol changes: no usable base or diff" (R4)

### S9: The report must match the check and cannot carry the exception forward
Given the model failures in S7
When pipeline.CheckReport checks the tester's report with one ID missing, repeated or extra, or with the whole list omitted
Then it rejects the report and exits 1 with the problem "expectedModelFailures must match the verified new protocol model failures" (R6)
And the same problem is reported for a nonempty list after the command exits 0 or when no protocol command applies (R6)
But in a done implementer or build stage, or in a tester stage after the first implementer stage, the nonzero protocol command refuses a report with no expected failures listed (R6)
And copying the earlier tester's IDs into any of these reports, or into a blocked report, refuses it before checks start with "only a done tester before the first implementer may list expectedModelFailures" (R6, PIP-037/R1)
And the next strict check cannot reuse the tester's accepted failures as a passing command result (R6, PIP-037/R2)

### S10: Every merge candidate needs a passing protocol check
Given a done ticket whose candidate changes only "src/new-protocol.ts", which matches no format.ProtocolCheckCommand.protocolGlobs entry in the attempt's base revision
When `spec merge` runs and the configured protocol command exits 1 with the failure evidence accepted in S7
Then the command has run once on the candidate with the attempt's base commit in "SPEC_CHECK_BASE" (R4, WSP-011/R2)
And the merge reports the failed command, refuses before the full suite and leaves the base as it was (R6, WSP-011/R2)
But with an exit-zero result the merge proceeds to the remaining gate steps even though no glob matches (R4)
And a candidate that removes the protocol entry or changes its command still runs the base revision's command (R4, WSP-011/R2)
And a fresh attempt after a base move takes the command and "SPEC_CHECK_BASE" from its own base and runs it once on its own candidate (R4, WSP-011/R3)

### S11: Protocol selection is opt-in in the config
Given a clean spec with one format.ProtocolCheckCommand having command "run-protocols", stages "protocol" and protocolGlobs ["locks/**"]
When `spec lint` reads format.Config.checkCommands
Then it accepts the entry (R4)
And a format.StageCheckCommand with stages "all" and no protocolGlobs is still accepted (R4, PIP-006/R13)
But omitted, empty or non-list protocolGlobs on a "protocol" entry, an empty or out-of-project glob, and protocolGlobs on an "all" entry each give an L001 error naming the member and exit 1 (R4)

### S12: This project's stage globs cover all five protocols
Given this project's "spec/config.json"
When the protocol entry's format.ProtocolCheckCommand.protocolGlobs is read
Then it matches exactly the paths selected by the patterns in R5 or covered by R8 (R5, R8)
And it matches "src/io/lock.ts" for locks, "src/io/test-run-turn.ts" for the test turn, "src/core/merge-order.ts" for merge order, "src/cli/worktree.ts" for worktree setup and "src/cli/sync-renumber.ts" for sync (R5)
And it matches the three models and manifests in S6, the feature files named in R5 and every control path in R8 (R5, R8)
But when the globs omit a path in the protocol command's import closure, the project's model checks fail and name the uncovered path (R8)

### S13: Editing the check removes eligibility for the tester exception
Given the report and failures of S7, with a control path in R8 as the only additional change since the stage's comparison base
When pipeline.CheckReport checks the report
Then it rejects the report with a problem naming the failed command and exits 1 (R6, R8)
And pipeline.AdvanceTicket gives pipeline.InvalidReport and records no done tester stage (R6, R8)
And the same refusal and outcome apply when the only additional change is to a tracked file under "models/completeness/", a non-ignored untracked file is added there, a file in a subdirectory there is deleted, or a rename moves a file into or out of that directory (R6, R8)
And the same refusal and outcome apply when the only additional change is to "src/io/model-impact.ts", which is loaded transitively in "--protocols" mode (R6, R8)

### S14: Several commands can report expected failures with distinct IDs
Given an otherwise valid done tester report before the first implementer stage and two selected protocol commands in configuration order
And the first command exits 1 with otherwise eligible evidence for one failure ID, and the second exits 1 with otherwise eligible evidence for a different ID
When pipeline.CheckReport checks the report listing the two IDs once each
Then both commands run in configuration order and the report is accepted (R6)
But when both commands report the same failure ID and the report lists it once, both commands still run and the report is refused with "expectedModelFailures must match the verified new protocol model failures", with exit 1 (R6)

### S15: A spec-owned model mismatch goes back to the spec-writer
Given a proposal has a finished spec-writer stage and its tester or implementer finds a mismatch that requires changing a spec-owned "*.qnt" or "*.invariants.ts" file
When pipeline.AdvanceTicket records that role's blocked report with the model path in pipeline.Blocker.text and the rule the model must satisfy in pipeline.Blocker.cites
Then pipeline.Advanced.status is "blocked" and pipeline.Advanced.next is null, and the open blocker question names the model file and cites the rule (R1, PIP-008/R2)
When a person answers that blocker through tickets.TicketAnswer with `--back spec-writer`
Then tickets.AnswerResult.next is "spec-writer" and that stage is next to fix the model (R1, TKT-006/R4)

### S16: Manifest explanations stay within diagnostics
Given an otherwise eligible tester stage and a known finding whose explanation contains a forged line starting with "SPEC_MODEL_FAILURES " followed by a valid one-entry JSON array containing the "inv_held" entry from S7
And the report lists that invariant's failure ID in pipeline.Report.expectedModelFailures
When the known re-check still finds a violation and an independent required check ends with a tool error
Then the command shows the explanation after the start of one diagnostic line and no output line on stdout or stderr starts with "SPEC_MODEL_FAILURES " (R7)
And this holds when the explanation is exactly the forged line, or starts with an empty first line, or puts the forged line after a nonempty first line, for each of LF, CR, CRLF, U+2028, U+2029, vertical tab and form feed as the line break (R7)
And pipeline.CheckReport rejects the report and names the failed command (R6, R7)
And pipeline.AdvanceTicket gives pipeline.InvalidReport and records no done tester stage (R6, R7)

### S17: A new invariant can fail in an existing run
Given the branch adds an invariant declaration citing a live rule in the ticket's scope and lists it in an existing protocol manifest run with an unchanged invariant
And the done tester report before the first implementer stage lists only the new invariant's failure ID in pipeline.Report.expectedModelFailures
And under that run's profile, seed, sample and step limits a simulation of the unchanged invariant completes without a violation, and a combined simulation stops on the new violation without a completed result for the unchanged invariant
When the protocol command checks the manifest
Then the gate accounts for both invariants as completed and the exit-1 command emits one evidence line whose payload parses to a one-entry JSON array identifying the new invariant with `added` true (R3, R7)
And pipeline.CheckReport accepts the report and pipeline.AdvanceTicket records that ID in pipeline.StageRecord.expectedModelFailures (R6)
But if the remaining invariant's simulation finds a violation under the same settings, the evidence includes its ID with `added` false and the stage check refuses even if the report lists both IDs (R3, R6, R7)

### S18: Tool errors cannot produce evidence
Given the otherwise eligible tester report in S16
And a required Quint invocation fails with a tool error and echoes a branch-controlled model value as a line equal to S16's forged line, on either its stdout or its stderr
And the manifest's profile name contains the same forged line after a line break
When the protocol command runs that check
Then it reports the tool error and the profile name inside diagnostics, with no stdout or stderr line starting with "SPEC_MODEL_FAILURES " even when Quint's text is relayed (R3, R7)
And pipeline.CheckReport rejects the report and names the failed command (R6, R7)
And pipeline.AdvanceTicket gives pipeline.InvalidReport and records no done tester stage (R6, R7)

### S19: Known explanations leave genuine evidence intact
Given an otherwise eligible tester report listing only the new "w_waiter" failure from S7 in pipeline.Report.expectedModelFailures
And the manifest includes an independent known finding whose explanation has nonempty text on the first line and S16's forged line on the second
When the known re-check still finds a violation, the new witness is unreached, and all required checks complete with no other failures
Then the command exits 1 and shows both parts of the explanation in order within one diagnostic line (R7)
And exactly one output line starts with "SPEC_MODEL_FAILURES ". It is on stdout and its payload parses to a one-entry JSON array containing only the "w_waiter" entry from S7 (R7)
And pipeline.CheckReport accepts the report and pipeline.AdvanceTicket records that single ID in pipeline.StageRecord.expectedModelFailures (R6)
And pipeline.CheckReport still accepts the report when a diagnostic follows the evidence line on stdout (R6)

### S20: The base fixes the stage check commands and their order
Given the base branch tip's format.Config.checkCommands lists a string check, a matching format.ProtocolCheckCommand, and a format.StageCheckCommand with stages "all", in that order
And the ticket changes a path matched by the base protocol globs
When pipeline.CheckReport or pipeline.AdvanceTicket checks an otherwise valid done tester or implementer report with each independent ticket config edit: removing or reordering the protocol entry, replacing or removing the string check, or replacing or removing the all-stage check
Then the commands from the base run once each in the base order, with no ticket-only commands (R4, PIP-006/R7, PIP-006/R13)
But when the base has only the string and all-stage entries, only those two base commands run, in that order, whether the ticket config adds a matching protocol entry or leaves it out (R4)

### S21: A stage check cannot run without readable base config
Given a Git project with a resolvable base branch tip whose committed config is missing, unreadable or invalid
And the ticket checkout has a valid config with a passing string check, with or without a passing all-stage check
When pipeline.CheckReport or pipeline.AdvanceTicket checks an otherwise valid done report for any role, including when there is an uncommitted path to classify under PIP-005/R9
Then no command from format.Config.checkCommands starts and pipeline.CheckReport exits 1 with pipeline.ReportCheck.ok false and "cannot read stage check commands from the committed config on <base>" in pipeline.ReportCheck.problems, naming the base branch (R4, PIP-005/S22)
And pipeline.AdvanceTicket returns pipeline.CheckCouldNotRun with the same problem in pipeline.Advanced.problems in JSON output and exits 3 (R4, PIP-005/S22, PIP-022/R1)
And advance creates no stage record, commit or stash, keeps tickets.Ticket.status "in_progress" with the same tickets.Ticket.stage and tickets.Ticket.history, and uses no report attempt (R4, PIP-005/S22, PIP-022/R1, INV-015)
And pipeline.AdvanceTicket on an otherwise eligible implementer hand-off gives the same pipeline.CheckCouldNotRun outcome with the same problem, no configured check commands started, no stage recorded and no attempt used (R4, PIP-005/S22, PIP-022/R1, INV-015)
But when the configured format.Config.baseBranch does not resolve to a commit, the same outcomes apply with "could not resolve <base>" as the problem, naming that branch (R4, PIP-005/S22)
But outside a Git repository, when the checkout config has a passing all-stage command, pipeline.CheckReport on an otherwise valid done reviewer report that approves runs it once and returns pipeline.ReportCheck.ok true (R4, PIP-006/R13)
And with a readable base config, a done review with verdict "changes" starts neither that command nor an "intent" entry whose globs match the ticket's changes (R9, PIP-006/R13)

### S22: Changed model intent paths select an intent-only stage check
Given the committed base config has this project's format.ProtocolCheckCommand with stages "intent" and its Quint protocol entry in that order, with fixture commands that log the models command's arguments
And this project's ticket independently edits only "models/pipeline/stage_order.invariants.ts" or "models/approvals.json" in a spec-writer stage, or only "models/workspace/scenarios.gate.json" in a tester stage
When pipeline.CheckReport or pipeline.AdvanceTicket checks an otherwise valid done report
Then the model command's log has one invocation with exactly the arguments `--guard`, the stage comparison's merge-base SHA, and `--intent-only`, from the stage project root (R2, R9, PIP-046/R1)
And editing the ticket config to remove or replace the intent entry gives the same invocation, and an intent entry present only in the ticket config produces no invocation (R9, PIP-046/R2)
And a tester change only to "models/workspace/turns.gate.json" logs the intent-only invocation followed by `--guard`, the same SHA, and `--protocols` as a separate invocation (R4, R5, R9)

### S23: An unapproved weakening refuses the stage against its comparison base
Given this project's otherwise valid done spec-writer report and an invariant in "models/pipeline/stage_order.invariants.ts" that was weakened on the ticket after it diverged from the base branch
And the weakening has no approval and the ticket tip's first parent already contains it
And while the stage is open, the base branch independently advances to a tip containing the same weakened invariant
And the configured intent command exits 1 with the single failure line "model intent weakened without approval" when it detects the weakening
When pipeline.CheckReport or, in a separate attempt, pipeline.AdvanceTicket checks the report
Then check-report exits 1 with pipeline.ReportCheck.ok false and the problem "<command> fails (exit 1): model intent weakened without approval", where <command> is the configured shell command (R9, PIP-046/R1)
And advance returns pipeline.InvalidReport, exits 1 with the same problem in pipeline.Advanced.problems, uses one refusal attempt and records no done stage (R9, PIP-018/R3)
And the same outcomes apply when the weakening is present only in an unstaged edit (R9)
But if the guard finds a valid approval for the weakening, both checks accept the otherwise valid report (R9)
But when the committed base policy is readable and the two histories have no merge base, the intent command does not start (R9)
And check-report exits 1 with pipeline.ReportCheck.ok false and the problem "<command> cannot compare model intent: no usable base or diff" (R9)
And advance returns pipeline.CheckCouldNotRun, exits 3 with the same problem in pipeline.Advanced.problems, leaves the stage running, records nothing and uses no refusal attempt (R9, PIP-022/R1, INV-015)
And when the diff selects the intent command but the command exits 3 to report an unavailable comparison, both checks give their same respective outcomes and problem (R9, PIP-022/R1, INV-015)

### S25: Intent selection covers working-tree path forms
Given the base config's intent command uses this project's intent globs and logs its invocations
And the tester's ticket separately changes a root-level "models/order.invariants.ts" or "models/order.gate.json" as a non-ignored untracked addition, unstaged edit, staged deletion or rename with only one side matching, in both rename directions
And the stage's path policy allows those changes
When pipeline.CheckReport or pipeline.AdvanceTicket checks an otherwise valid done report
Then each change logs one intent command invocation (R4, R9)
But when the only change is to "models/pipeline/stage_order.faults.ts", to "models/order.GATE.json", or to an ignored and untracked "models/order.gate.json", the invocation log is empty (R4, R9)

### S26: A tester sends a manifest weakening back for approval
Given the model impact index lists a model with the test-owned "models/workspace/scenarios.gate.json" manifest for a feature in the proposal's scope
When pipeline.Brief prepares the tester's brief
Then the model guidance tells the tester to report a blocker identifying the manifest and weakening to the spec-writer who owns approval, if the intent check refuses a manifest edit as an unapproved weakening (R9)

## Rules
- R1: When the project's model impact index lists a model for a feature in the ticket's scope (PIP-012/R4), every role's brief for that ticket holds "## Executable models" just before "## Neighbours". The index is computed when the brief is made, from the models and the spec feature files under the project root, so no edit to either leaves it stale and no committed file has to match it. It holds `units`, each cited unit ID to the model files that cite it, and `models`, each model file to its `gate` manifest when it has one. A file `models/_generated/impact.json` is only a local report of the index, written by `npm run models -- --write-impact`, ignored by git and never read. The group is one line for the role, then one line for each such model, in file order, "- <model file> (gate <gate file>): <cites>", with no gate part when the model has none. Each line for a role starts "These models cite features this ticket touches." Changes follow the project's path ownership rules (PIP-005/R9). The spec-writer updates spec-owned intent, including Quint definitions and the invariants and witness predicates in `*.invariants.ts` files, with the spec change and states in its report the behaviour the models must follow. The tester updates test-owned inputs, including gate manifests and witness fixtures, moves a known finding the change fixes into a gated run, runs the applicable protocol check and lists verified expected failures in pipeline.Report.expectedModelFailures (R6). The implementer changes the model tools owned as code, passes the applicable protocol check and reports a model mismatch requiring another role's edit as a blocker. Both the tester's and the implementer's briefs tell them that if a mismatch requires a change to a spec-owned `*.qnt` or `*.invariants.ts` file, they report a blocker naming the model file and citing the rule it must satisfy. A person answers the blocker with `spec ticket answer <TICKET> <Q> <text> --back spec-writer` (TKT-006/R4), so the spec-writer fixes the model. The spec review and reviewer lines ask those roles to compare model changes with the spec and give the standalone diagnostic guard command for its Review list (R2). Listing a model in the brief adds no stage check. In this project, the ticket and merge model gates run only the Quint concurrent protocols (R4–R8, ADR-081/D6). The separate intent comparison follows R9. CI runs the full model suite, including the diagnostic TypeScript models. The cites are, for each feature in scope the model cites, in scope order, the feature's ID followed by "/" and the rules and scenarios of it the model cites, in ID order, joined by ", " ("PRV-001/S1, S2"), or the bare ID when it cites none; the features are joined by "; ". After eight models a last line "- and <n> more: see models/_generated/impact.json" stands for the rest. No budget cut shortens the group. A brief for a unit, and a brief for a project whose models cite no feature or none in scope, have no such group.

- R2: This project's `npm run models -- --guard <base>` compares model intent with the supplied base. With `--intent-only` it compares the working tree, running neither the TypeScript explorer nor Quint. It exits 0 when the comparison passes, 1 with a failure line for an unapproved weakening, or 3 when it cannot make the comparison (R9). The ordinary guard, without `--intent-only` or `--protocols`, runs the explorer. It runs the Quint gates when the diff from that base to the working tree, including non-ignored untracked files, changes any file under `models/` or a spec feature file whose feature or one of its rules or scenarios the model impact index cites, as computed from the models and the spec in the working tree. Otherwise it prints "SKIPPED (no modelled unit touched)" for Quint. With `--all` the guarded run always runs Quint. `npm run models` without a guard runs the full model suite.
- R3: When a Quint gate runs, the runner compares its required checks with the checks that completed. Each invariant in each manifest run, each known re-check, each reachability check in the optional `witnesses` list and any enabled scripted suite is required. A witness is reached when the simulation finds a violation of its negated reachability property. If a run reports an invariant violation without results for all of its requested invariants, the gate checks the remaining invariants with that run's settings. Each still needs a completed result. An invariant holds for that run when its simulation completes without a violation under the same seed, sample and step limits, and run profile. An unreached witness or an invariant violation fails the gate, except for a finding declared `known`. A tool error, a skipped required check or a timeout leaves the check unaccounted for and fails the gate. The runner reports missing checks and their profiles and distinguishes a run that exceeds its time limit as "TIMEOUT" from a violation. The workspace diagnostic `models/workspace/check.sh` reports "VIOLATED", "ERROR" and "TIMEOUT" for those respective outcomes. Each Quint command has a 180-second default limit, configurable in milliseconds with `QUINT_TIMEOUT_MS`. Independent gate runs may execute concurrently up to four at a time.

- R4: A format.ProtocolCheckCommand requires at least one format.ProtocolCheckCommand.protocolGlobs entry, in the project-relative POSIX path form of FMT-002/R8. The member is forbidden on stages "all". A "protocol" entry is eligible at a done tester or implementer check, including a build stage that stays in its lane and an implementer hand-off check (PIP-008/R13). The base branch tip's committed format.Config.checkCommands supplies the stage's list, order, commands and globs. This includes the string and all-stage entries under PIP-006/R7 and R13, even when neither config defines a path-selected entry. In a Git repository, an unreadable or invalid committed config at the base tip gives the could-not-run outcome of PIP-005/S22 and PIP-022/R1, with the problem "cannot read stage check commands from the committed config on <base>". If the configured base does not resolve to a commit, the same outcome gives the problem "could not resolve <base>". Both messages name the configured base branch. This applies to every done role and to otherwise eligible implementer hand-offs, including projects with only string checks. No configured check command starts. Outside a Git repository, pipeline.CheckReport uses the checkout's config under the ordinary role and path selection rules. In a Git repository a path-selected entry present only in the ticket config never runs. Compare the merge base of HEAD and format.Config.baseBranch with the stage's working tree, including staged, unstaged and non-ignored untracked paths. Select the entry only when a changed, added or deleted Git path matches a glob, considering both sides of a rename. Match as for testGlobs and protectedGlobs: case-sensitive, with dotfiles included, `**` crossing directories, `**/` matching zero or more directories, and `*` and `?` staying within a path segment. With a resolvable base tip and valid committed config, a comparison that cannot be made refuses the applicable protocol check with "<command> cannot select protocol changes: no usable base or diff". A skipped entry has no effect on the stage outcome and supplies no reusable result. Every merge attempt runs each protocol entry from its base revision's config once in configured order on its candidate, including candidates whose changes match no glob (WSP-011/R2). At a stage the selected entry runs in its configured position. In both places it runs in the project root with the stage comparison base or the attempt's base commit, respectively, in `SPEC_CHECK_BASE`, and the ten-minute time limit from PIP-006/R13. Stages follow that rule's build give-up handling. Use a pinned CLI that understands each configured `stages` value, including the pin in a ticket worktree that already has it. Upgrade older pins from a compatible source with `spec upgrade` (INS-013).
- R5: This project's Quint protocol gate is a "protocol" entry for locks, the test turn, merge order, worktree setup and sync. Its protocolGlobs cover the control paths in R8 and these patterns: `models/workspace/concurrency.*`, `models/workspace/merge-order.*`, `models/workspace/turns.*`, `src/io/lock.ts`, `src/io/test-run-turn.ts`, `src/io/test-load.ts`, `src/io/test-command.ts`, `src/io/test-process-tree.ts`, `src/core/merge-order.ts`, `src/cli/merge*.ts`, `src/cli/worktree.ts`, `src/io/ticket-state.ts`, `src/cli/tickets.ts`, `src/cli/sync-renumber.ts`, `src/cli/generated.ts`, `src/io/stash.ts`, `src/io/git*.ts`, `spec/modules/pipeline/features/PIP-002-*.md`, `spec/modules/pipeline/features/PIP-009-*.md`, `spec/modules/workspace/features/WSP-001-*.md`, `spec/modules/workspace/features/WSP-002-*.md`, `spec/modules/workspace/features/WSP-006-*.md`, `spec/modules/workspace/features/WSP-007-*.md`, `spec/modules/workspace/features/WSP-008-*.md`, `spec/modules/workspace/features/WSP-009-*.md`, `spec/modules/workspace/features/WSP-010-*.md` and `spec/modules/workspace/features/WSP-011-*.md`. The command is `npm run --silent models -- --guard "$SPEC_CHECK_BASE" --protocols`. That mode runs only `models/workspace/concurrency.gate.json` (locks, worktree setup and sync), `models/workspace/merge-order.gate.json` (merge order) and `models/workspace/turns.gate.json` (test turn), and compares intent for those models against the supplied base. The TypeScript pipeline-state models (`models/pipeline/stage_order.*`, including their fault inputs) are outside this protocol command. The protocol command skips TypeScript exploration and completeness, export and CLI surface reports. A protocol change confined to unlisted paths skips the stage protocol check, and the merge gate still runs it. The full `npm run models` and the other R2 commands remain available for standalone diagnostics. The `--protocols` option requires `--guard <base>` and cannot be combined with `--all`.
- R6: Accept a selected protocol command's nonzero result only for a done tester report before the first implementer stage, using PIP-006/R9 to decide whether that stage has run. The exception applies to Quint protocol gates. Every violated invariant and unreached witness must be added by the branch (R7), and each must cite at least one live scenario or rule of a feature in the ticket's scope as PIP-012/R4 defines it. The CLI uses the actual stage, ticket scope and command evidence. It requires exactly one line starting with the prefix in R7 in the command's stdout, at any position and split on LF or CRLF. A change to a control path under R8 makes the report ineligible for the exception. Later selected commands still run in configured order after an otherwise eligible nonzero result. The report's list must match exactly the verified failure IDs across those commands, with each ID appearing once in the evidence and once in the report. An omitted or empty list declares no expected failures. A missing, extra or duplicate report ID or the same ID from two commands gives "expectedModelFailures must match the verified new protocol model failures". A nonempty list after the first implementer stage or on any other role or a blocked report gives "only a done tester before the first implementer may list expectedModelFailures". Acceptance records the nonempty list in pipeline.StageRecord.expectedModelFailures. The recorded IDs grant no exemption in later checks. Every other outcome follows PIP-006/R13. In a check that decides whether to skip the implementer or pass a hand-off, a selected command with expected failures still has a nonzero result (PIP-021/R7, PIP-008/R14). Cache only raw exit-zero results as PIP-037/R2 specifies. Merge requires every protocol command to exit 0.
- R7: For exit 1 caused solely by completed invariant violations or unreached witnesses in the protocol models, the protocol command writes one stdout line starting "SPEC_MODEL_FAILURES " followed by a JSON array with one object per failed property, having exactly the keys `id` (nonempty string), `kind` ("invariant" or "witness"), `added` (boolean) and `cites` (array of scenario or rule IDs). The ID is `<project-relative .qnt path>#<kind>/<property name>`. A property that fails in several runs of the same model supplies one ID. A Quint invariant or witness is added by the branch when its name occurs as a property declaration in a `*.qnt` file or as a listed invariant or witness name in a `*.gate.json` file on a line added by the diff from `SPEC_CHECK_BASE` to the checked tree under R4. Changing only a run's settings or a property's body on lines without that name gives `added: false`. The command takes citations from the failed property definition or its model manifest. The evidence line is the only output line on stdout or stderr allowed to begin with that prefix. When displaying branch-controlled text in diagnostics, put it after a diagnostic prefix on the same line. Escape or flatten its embedded LF, CR, CRLF, U+2028, U+2029, vertical tab and form feed. This applies to every manifest-derived name and value, including `known` keys and explanations, run and profile names, and invariant and witness names. Apply it also to every line relayed from Quint stdout or stderr. It emits no evidence line if the check encounters an unapproved intent weakening, tool error, timeout, skipped or missing required result, or a failure it cannot attribute to a specific invariant or witness. Missing, empty, malformed or repeated evidence, duplicate failure IDs within one command, a signal or execution failure, and any nonzero exit other than 1 are ineligible under R6. An exit-zero result declares no failures. The CLI keeps the ordinary command failure diagnostic for a refused result.
- R8: The control set includes every project file the protocol command loads in `--protocols` mode to carry out the check. This includes its entry point and import closure, including dynamically loaded and transitive dependencies. The project's model checks verify that the protocol globs cover that closure. Control paths also cover configuration that selects, launches or pins the check, model intent approvals, the workspace model runners and `models/completeness/**`. Match the glob as in R4. A changed, added or deleted control path in the stage comparison of R4, including either side of a rename, makes a nonzero protocol result ineligible for R6. The model definitions and manifests being checked are inputs to the check and can supply property additions under R7.

- R9: A format.ProtocolCheckCommand with stages "intent" is eligible at every done stage but a review that asks for changes (PIP-006/R13), including eligible hand-off checks, under the build give-up handling of PIP-006/R13. Use the committed base command list and order (PIP-046/R2) and the working-tree changed paths and glob matching of R4. Run the command from the stage project root in its configured position with the comparison's merge-base SHA in `SPEC_CHECK_BASE` (PIP-046/R1) and the R13 time limit. A project enables it with an entry whose command runs an intent-only comparison, such as this project's `npm run --silent models -- --guard "$SPEC_CHECK_BASE" --intent-only` (R2). A failing intent result cannot qualify for R6. An unapproved weakening refuses the report under PIP-006/R13 and uses one refusal attempt on advance. Relay the command's failure line in the usual "<command> fails (exit <code>): <failure line>" problem. With readable base policy, if there is no usable merge base or stage diff, start no intent command. If the command runs but exits 3, it also could not make the comparison. In either case give the problem "<command> cannot compare model intent: no usable base or diff" and the uncounted could-not-run outcome under PIP-022/R1. If the base ref or its policy is unavailable, give the R4 outcome and problem. The tester brief tells the tester to report a blocker identifying the manifest and weakening back to the spec-writer, who owns approval, when an unapproved manifest weakening refuses the tester's report. Intent entries are stage-only (WSP-011/R2).

## Out of scope
- How the index is made. It is computed from the rule IDs the models cite, by the project's own tooling.
- What the guard's Review list holds and which changes need an approval: the project's own model tooling.

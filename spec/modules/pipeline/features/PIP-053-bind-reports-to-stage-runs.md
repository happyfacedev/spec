---
id: PIP-053
title: Bind reports to the stage run and reviewed revision
module: pipeline
status: active
writes: [pipeline.StageStartRecord.reportRun]
observes: [tickets.Ticket.history, tickets.Ticket.stage, tickets.Ticket.status]
invariants: [INV-032]
---

## Intent
A stage records only its own report. A review's verdict applies to the ticket commit the reviewer inspected.

## Behaviour

### S1: A report file must have been written during the running stage
Given an otherwise valid report names the running stage's pipeline.StageStartRecord.reportRun
And the file holding that report has a modification time before or equal to the stage start
When the main session gives the file to pipeline.AdvanceTicket with `--report-file`, through an absolute path, a relative path, a symlink, or a change of path case where that spelling resolves to the same file
Then advance returns pipeline.CheckCouldNotRun, identifying the report path and saying to save the current run's report, before any project command runs (R3, R5, INV-032)
And tickets.Ticket.stage, tickets.Ticket.status, tickets.Ticket.history, the refusal count, the branch tip, and any held report stay as they were (R5)
And if the path is replaced with a fresh file while advance reads the older file, the older contents cannot pass using the replacement file's time (R3, INV-032)
But when the same valid report is saved after the start and advance reads it, the stage is recorded (R3)

### S2: Restart makes a previous report stale even at the same tip and time
Given a stage supplied an otherwise valid report and a successful explicit restart of the same role took place at the same ticket tip and clock time
When the old report arrives as a freshly written file, on stdin with or without `--report -`, or through the stop or handback hook in separate cases
Then the old run is identified as the reason the report cannot be used, no check command starts, and the fresh run is still in progress with no history entry or refusal added (R1, R2, R5, INV-032)
And when the same old report is present as the held report and advance is run without input, it gives pipeline.CheckCouldNotRun and the held report stays in place (R2, R5)
And supplying that stale report over stdin while a valid report is held gives the same outcome, leaving the valid held report available for a separate attempt (R2, R5, PIP-008/R5)
But when two invocations of pipeline.AdvanceTicket receive the same otherwise valid report for the fresh run while one is already recording it, the stage history gains exactly one record and the branch exactly one stage commit (R1, R2, R5, TKT-013/R6)

### S3: A fresh review report can still name an older revision
Given a reviewer or spec-review stage is running and its otherwise valid done report names the current run and the full commit ID of the ticket tip it inspected
And the ticket branch has since moved to a different commit, even if the inspected commit is an ancestor with the same tree
When the reviewer checks the report through pipeline.CheckReport or the main session submits it through pipeline.AdvanceTicket in separate cases, from the ticket's worktree and from a primary checkout on a third commit
Then both report the reviewed commit and the current ticket tip, and advance returns pipeline.CheckCouldNotRun without recording a verdict, using an attempt or changing the stage (R4, R5, INV-032)
But when the reviewer inspects the new ticket tip and submits an otherwise valid report naming that commit for the same run, its verdict is recorded (R4)

### S4: The ticket tip changes during recording
Given a done review report is for the running stage and its current ticket tip, and its initial binding check passes
When the ticket ref moves to a different commit while advance is checking the report and before the verdict is published
Then advance returns pipeline.CheckCouldNotRun, and the moved tip, ticket, refusal count and any held report are kept with no new stage commit or verdict (R4, R5, INV-032)

### S5: Missing or ambiguous evidence cannot advance a stage
Given an otherwise valid report whose leading run annotation is missing, duplicated or invalid, or a done review report whose leading revision annotation is missing, duplicated, abbreviated or unresolvable
When the report is submitted through pipeline.AdvanceTicket
Then it returns pipeline.CheckCouldNotRun identifying the evidence that needs correcting, runs no project command and leaves the stage and budget as they were (R2, R4, R5, INV-032)
And a report claiming the right binding in its prose, a finding, or ticket history gives the same outcome (R2, R4, INV-032)
And if the CLI has no readable current start evidence or cannot resolve the current ticket tip for a done review, it gives pipeline.CheckCouldNotRun naming the unavailable evidence with the same state and command outcomes (R1, R4, R5, INV-032)

### S6: A stage receives the binding it must return
Given a project's older role prompts lack the report binding instructions
When `spec next` starts a normal stage, a build stage, a spec review or a final review in separate cases
Then the task's report form has one run annotation matching pipeline.StageStartRecord.reportRun for the stage it started, and says to keep that value in the saved report and final block (R1, R6)
And each review task shows the revision annotation and tells the role to give the full ticket commit it inspected when reporting done (R4, R6)
And a direct `spec ticket start` records pipeline.StageStartRecord.reportRun for its new run, while a repeat start that leaves the same run in place keeps its value (R1, R6)

### S7: A held report remains readable across CLI versions
Given a blocked reviewer report with a valid blocker, the current run annotation and no reviewed revision
When the finish check holds it and pipeline.AdvanceTicket sees no overriding stdin report
Then the current CLI records the blocker without a verdict, and a pre-binding pin's ordinary report reader parses that same held block to the same report payload (R2, R4, R7, PIP-008/R2)
But when the current CLI reads a held report without the required binding from an earlier pin, or receives an old pin's report for a run without a run identifier, it reports the unavailable evidence and leaves the stage and held report in place (R1, R5, R7)

## Rules

- R1: On a successful new stage start, including a restart, the CLI issues a fresh pipeline.StageStartRecord.reportRun for the ticket's current role. This identifies one run even when the role, history length, clock reading and branch tip repeat. Re-entering the same running stage or failing to start leaves its identity alone. The shared stage-start record for the live ticket and role is authoritative. When it cannot establish a current run, an otherwise admissible report cannot be used. Start or restart with a binding-aware CLI to obtain current start evidence.
- R2: The report body carries one unindented YAML comment `# stage-run: <run>` in its leading comments, before the first YAML key. Its value must equal the current pipeline.StageStartRecord.reportRun exactly. A missing, empty, malformed, duplicate or mismatched annotation supplies no evidence. Use the existing source precedence (PIP-008/R5, PIP-018/R1, PIP-004/R10) and apply this check to the report selected by it, including a held report or one from either finish hook (INS-020/R6, INS-020/R15). Never fall through to a different source on a binding failure, infer a binding from where or when a report arrived, or fill one in on behalf of the role (INV-032).
- R3: When the caller supplies `--report-file` for advance or check-report, the modification time of the file whose contents are read must be known and strictly later than the current stage's recorded start time. Resolve the file as PIP-018/R1 does, including when a symlink names it. A current run annotation, another fresh report or a later relay cannot excuse a file that fails this requirement. The stored-report path also needs the report's run annotation; the time at which the CLI stored it supplies no binding.
- R4: A done spec-review or reviewer report also carries one unindented YAML comment `# reviewed-revision: <commit>` in its leading comments. This is the full Git commit ID of the ticket tip the role actually inspected. It is required for either verdict. The CLI requires its exact match with the live ticket branch tip, and advance verifies the binding still holds at publication of the verdict, under the ticket's start lock. If the branch moved, its new tip needs a review. A blocked review has no verdict and needs only the run binding.
- R5: Shape, ticket and role problems follow their existing rules (PIP-003, PIP-004/R1, PIP-018/R2). For an otherwise eligible report whose binding fails, check-report rejects with the reason and advance gives the uncounted pipeline.CheckCouldNotRun outcome, including through the finish hooks (PIP-022/R1, INS-020/R8). A separately unavailable base policy keeps its PIP-046/R3 diagnostic. Name the evidence that is missing or stale and tell the driver how to supply a current report or, if current start evidence is unavailable, obtain a new start. Reject a known binding failure before any project command. On a binding failure the ordinary invalid-report and held-report consumption rules for advance do not apply (PIP-008/R4, PIP-008/R5, PIP-018/R3). The CLI keeps the running stage, any held report, the worktree and the refusal budget intact. The ordinary project checks still apply to a bound report.
- R6: Every delegated stage task, including one made from an older project prompt, includes the actual run annotation in its report form. Tell the role to preserve it in the report file, in its check and in the final report block. Review tasks also show the revision annotation and instruct the role to report the full commit ID it inspected, independent of which tip is current later. A manually started role can read the same run value from its stage-start record (PIP-025/R2).
- R7: Store the same bound report text the CLI received. Its annotations are YAML comments, so pre-binding pins continue to read the old report payload from a held report and ignore the extra start-record member on read. Those pins do not enforce this feature. A binding-aware CLI never grants an exemption for a legacy run or an older pin overwriting a start record. Recorded stage histories need no migration.

## Out of scope

- Merge eligibility after a stage has already been recorded

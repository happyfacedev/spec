---
id: PIP-066
title: Reuse a kept test run at check-report
module: pipeline
status: active
invariants: [INV-015]
---
## Intent
The same finished work is often checked more than once: the role runs `check-report`, then the main session checks the relayed report before recording it. Running the same tests each time can take half an hour and shows nothing new, so `check-report` reuses a kept run on the conditions advance uses. Someone who wants new results for unchanged inputs, for example after reinstalling an ignored dependency, asks for them with `--fresh`.

## Behaviour
### S1: A second check-report reuses the first one's run
Given "TASK-101" is in its "implementer" stage
And "spec check-report implementer TASK-101" accepted its done report and kept the test run it made at "2026-12-26T09:00:00.000Z"
When the same command runs again through pipeline.CheckReport with nothing changed
Then no test command starts, and stderr's first line is "tests: reused the test run made at 2026-12-26T09:00:00.000Z on this tree" (R1)
And stdout and the exit code are the same as for the first check, in text and with "--format json" (R1)

### S2: A run reused by check-report still serves advance
Given the two checks of S1, the second made at "2026-12-26T09:30:00.000Z"
When "spec ticket advance TASK-101" runs through pipeline.AdvanceTicket with nothing changed
Then no test command starts, and the reuse line gives "2026-12-26T09:00:00.000Z", the time the tests ran (R1, PIP-008/R12)

### S3: Changed inputs run the tests again
Given the kept run of S1
When the same check runs through pipeline.CheckReport after a tracked file outside the ticket directory changed, or after the base revision's format.Config.testCommand changed
Then the test command runs, and stderr holds "tests: running the test command" and no line starting "tests: reused" (R1, PIP-008/R12)

### S4: Unusable evidence runs the tests again
Given a kept entry that matches the implementer check of "TASK-101" but cannot be read, lacks "finished" true, or holds a finished run with a test that still fails after PIP-032
When the report is checked through pipeline.CheckReport
Then the test command runs, and stderr holds no line starting "tests: reused" (R1, PIP-008/R12, PIP-022/R3)

### S5: A kept proof is reused with the stage-tree run
Given "spec check-report implementer PROP-215" accepted the build report of PIP-024/S1 and kept both of its runs
When the same command runs again through pipeline.CheckReport with nothing changed
Then neither run is made again, and stderr holds the test run's reuse line and then the proof run's reuse line (R1, PIP-024/R6)

### S6: A reused run is judged again
Given a bug's tester check refused its report because the test for "PRV-002/S3" passes before the fix, and kept that finished run
When the same report is checked again through pipeline.CheckReport with nothing changed
Then no test command starts, and the report is refused with the same problem and exit code 1 (R1, PIP-006/S3)
And after the reuse line, stderr repeats the timing line of the original run (R1, PIP-034/R3)

### S7: A refusing check command leaves no full run to reuse
Given the kept run of S1 came from the unfiltered test command, and a string check command now fails on the same tree
When the report is checked through pipeline.CheckReport, and again once the check command passes
Then the first check is refused with the skipped-test notice of PIP-037/R1, starts no test command and prints no line starting "tests: reused" (R1)
And the second check runs the test command (R1, PIP-037/R1)

### S8: --fresh runs the tests again
Given the kept run of S1
When "spec check-report implementer TASK-101 --fresh", giving pipeline.CheckReport.fresh, runs at "2026-12-26T10:00:00.000Z" with nothing changed
Then the test command runs, and stderr holds no line starting "tests: reused" (R2)
And the next check without "--fresh" reuses the run made at "2026-12-26T10:00:00.000Z" (R1, R2)

### S9: --fresh also makes the proof again
Given the two kept runs of S5
When "spec check-report implementer PROP-215 --fresh" runs through pipeline.CheckReport with nothing changed
Then both the stage-tree run and the proof run are made again, and stderr holds no line starting "tests: reused" (R2)

### S10: A fresh run without results leaves nothing to reuse
Given the kept run of S1
When a check through pipeline.CheckReport with "--fresh" is stopped with Ctrl-C while its test command runs, or its test command and the timeout retry both time out
Then the next check without "--fresh" runs the test command instead of reusing the earlier run (R2, INV-015)

### S11: A check never reuses a run still in progress
Given the kept run of S1, one test turn, and a check of the same stage with "--fresh" whose test command is running
When a second check without "--fresh" starts through pipeline.CheckReport
Then it waits for the turn, runs the test command itself, and prints no line starting "tests: reused" (R2, PIP-009/R3, PIP-022/R3)

## Rules
- R1: Without `--fresh`, `check-report` reuses kept results for any run a done tester or implementer report requires, a build stage's included, on the conditions advance uses: PIP-008/R12, with PIP-026/R6 and PIP-041/R8 for selection and PIP-024/R6 for a proof. It makes every report check again on them and prints the notices advance prints. Reused results stay kept with the time their tests ran. PIP-037 decides which check commands run and what a refusing one leaves to reuse.
- R2: With `--fresh`, `check-report` makes every required test run again. It discards the ticket's kept stage-tree and proof runs before its first test command starts, then keeps the new results under the ordinary conditions. The option changes nothing else about the check.

## Out of scope
- The merge gate and `spec test`, which reuse no kept stage run (INV-002, PIP-009)
- Forcing check commands to run again for a read-only role (PIP-037/R2)
- `ticket advance`, which ignores `--fresh` (CLI-001/R2)

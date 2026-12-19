---
id: PROP-204
type: proposal
title: A test run on a nearly full disk is a check that could not run, and merge does not reopen the ticket for it
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-022, WSP-010]
violates: []
depends_on: []
changed: []
questions: []
---
Field finding 2026-12-07 (spec on itself). The disk had 413 MB free; a leaked compile cache had filled it (TASK-014). PROP-180's merge ran the full suite, got about 90 failures across unrelated features, and reopened the done ticket into an implementer stage. The next implementer advance got 493 failures, then 49 on the rerun. Every failing file passed when run by hand. Recovering took a no-op implementer stage, a re-review and two extra full runs, and nothing in spec's output pointed at the disk.

What I want:
1. Before a required test run starts (stage advance, check-report, merge), spec measures the free space of the filesystems holding the OS temp folder and the worktree. If either is below a floor (default 2 GB, configurable as testRuns.minFreeDiskMb, which may only be lowered by env like the other run settings), the run does not start. It is a check that could not run (PIP-022/R1), and the message names the path, the free space and the floor, e.g. "the test run could not start: /var/folders/... has 413 MB free, below the 2048 MB floor; free disk space and run again".
2. After a run, if its output or report holds ENOSPC or "no space left on device", the run is a check that could not run, whatever its failures, with the same message.
3. A merge whose test run could not run for these reasons (or any PIP-022 reason) does not reopen the ticket: the ticket stays done, the merge is refused, and the refusal says to run spec merge again once the cause is fixed. A real failure still reopens as WSP-010 says today.
4. A free-space read that fails (unsupported platform, statfs error) never blocks a run: the run goes ahead as today.

Test seams: the free-space reading comes from an injectable probe (env override of the measured value, e.g. SPEC_TEST_FREE_DISK_MB, honoured only by the test suite's fixture path, or a pipeline.TestRunSettings field), so a tester can build the low-disk Given without filling a disk. ENOSPC detection is driven by a fake test command that prints the text.

Must still hold: an ordinary failing run still refuses or reopens as today; a run with enough space behaves exactly as today; nested runs (PIP-009/S27) skip the check because their parent already ran it.

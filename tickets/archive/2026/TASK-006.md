---
id: TASK-006
type: task
title: The CLI asks git for each fixed repository fact once per command, and the test run uses the real git binary
status: done
stage: null
touches: [CLI-002]
violates: []
depends_on: []
changed: []
questions: []
---
Asked by the person on 2026-11-10: fix why the suite is so slow. Measured by tracing every child process of one full run on main at 207dd39 (2,046 tests, 166 files, 7 min 14 s with the real git first on PATH): 71,894 child processes, 69,794 of them git, and git accounts for 3,252 s of the 3,684 s of summed test-file time. That is 34 git processes per test. On this Mac every process start costs about 9 ms (even /usr/bin/true), and /usr/bin/git is Apple's launcher that then starts the real git, so one git call costs about 19 ms, against about 9 ms for /Applications/Xcode.app/Contents/Developer/usr/bin/git called directly. Putting the real git first on PATH took one test file from 21.3 s to 10.9 s and the pipeline's full run from over 600 s (stopped by the 10-minute limit of PIP-009/R2) to 438 s. Most calls ask what cannot change while a command runs: 27,234 are rev-parse, of which --git-dir 9,806 (isRepo, src/io/git.ts:23), --git-common-dir 6,383 (commonDir, src/io/git.ts:133), --show-toplevel 4,319 and --show-prefix 3,768. Then symbolic-ref 6,638, branch 5,959, for-each-ref 5,341, git grep 4,181 and worktree 3,672, much of it the ticket store reading every ticket's live state (src/io/ticket-git.ts) each time a command loads it. What I want, with no behaviour, output, message or scenario changing: (1) within one command, the CLI asks git for each of those four fixed facts once per directory and reuses the answer. Never reuse a failure, and never let an answer outlive the command: the tests run many commands in one process against repositories and worktrees that are created and removed in between, and a command such as worktree add or init creates the repository it then asks about. (2) Where one command loads the tickets' live state more than once with nothing written in between, load it once; skip this part wherever you cannot show it is safe, and say so. (3) The test run puts the real git binary first on PATH when git on PATH is Apple's launcher (find it once, for example with xcrun -f git, in tests/global-setup.ts), and does nothing on other systems or when that fails. Report the number of git processes and the full suite's wall clock before and after, measured with the real git first on PATH in both runs so the two effects are told apart. The aim is under 5 minutes.

---
id: TASK-010
type: task
title: The partition guard fails when it finds no suite, or a partitioned test file it does not check
status: done
stage: null
touches: [PIP-009]
violates: []
depends_on: [TASK-008]
changed: []
questions: []
---
Follow-up from TASK-008's review. `tests/cli/partitioned-suites.test.ts` takes suites only from files named `tests/cli/<name>-suite.ts`. A partitioned file with another name is never checked, and with no `-suite.ts` file at all the guard passes having compared nothing. What I want: the guard fails when its suite list is empty, and when any file under `tests/` that imports `partitioned-it.ts` is not covered by one of the suites it checks. Test-only change; no behaviour changes.

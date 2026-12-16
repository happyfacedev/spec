---
id: TASK-011
type: task
title: The test-run turn signal tests pass under heavy machine load
status: done
stage: null
touches: [PIP-009]
violates: []
depends_on: []
changed: []
questions: []
---
PIP-009/S24 ("Interrupting the holder stops its test command and frees the turn", SIGINT and SIGTERM variants), PIP-009/S27 ("A run inside a holder's test command does not wait for its own parent") and PIP-009/S16 failed under load (1-minute load 20-26 on 12 cores) and passed on the rerun; they refused TASK-008's and PROP-134's merges (2026-11-29/30). A reviewer also saw S24 fail when run alone right after a signal (the child still alive). What I want: these tests wait on the condition they check (process exit, lock file removal, a line printed) with a bounded poll up to the test timeout instead of fixed short sleeps or a 10-second wait, so they pass at load 30 and still fail if the behaviour is wrong. Test-only change; no behaviour changes.

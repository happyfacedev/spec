---
id: PROP-183
type: proposal
title: Merges and advances stop re-running the full suite when nothing they test has changed
status: open
stage: null
touches: [WSP-011, PIP-024, PIP-009, WSP-007]
violates: []
depends_on: []
changed: []
questions: []
---
Field findings from running spec on itself, 2026-12-06. The owner is away; decisions are written here.

1. `spec merge BUG-005` ran the full suite for six minutes, then refused with 'main moved while testing; run spec merge BUG-005 again'. Main had only gained commits that change tickets/*.md (ticket new, ticket close). What I want: when main moves during a merge test run and the new base commits change only ticket files (tickets/**), the merge rebases them in and keeps its test result; any other path in the move still forces a retest as now.
2. A tester advance that lists documents now runs the whole suite twice (the stage tree and the proof run on the base): PROP-164's advance took 18 minutes for six fix-text scenarios, PROP-135's 17 minutes. What I want: the proof run runs only the test files that hold the claimed tests (the runner's file filter, as the rerun of failing stage tests already does), not every test. If the runner has no file filter, keep today's full run.

Must still hold: a merge never lands code that was not tested against the base it lands on, except for ticket-file-only differences; every documents claim is still verified on the proof tree.

From PROP-246: A merge refused for failing tests keeps the failing tests' output and says where

On 2026-12-17 `spec merge PROP-181` was refused twice with only the test's name ("tests fail (a run that runs the tests of a file leaves none)"). The assertion output that names the leftover folders was lost, so neither failure could be diagnosed and no later run reproduced it. When a merge is refused because tests fail, keep the full output of the failing run, and of the rerun when there is one, in a file under the project's spec state, and name that file and the failing tests' first assertion lines in the refusal. Keep at most the latest few kept outputs per ticket.

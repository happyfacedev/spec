---
id: INS-022
title: Name the merge that carried a history offender
module: install
status: active
invariants: [INV-030]
---
## Intent
When `spec verify-history` reports a commit brought onto the base by a merge, show which merge carried it and which ticket the merge names.

## Behaviour
### S1: An offending side commit names the base merge that introduced it
Given after the baseline a trailerless governed commit D was made directly on "main"
And a first-parent merge M carried a trailerless governed side commit C into "main", with a valid done ticket definition, event log and footer `Spec-Ticket: TASK-900` and, in separate runs, no attribution, `Co-Authored-By: Alice` in the same paragraph or `Co-Authored-By: Alice` in its own final paragraph. The merge has the subject `Merge ticket/TASK-901: feature`
And D was already reachable from M's first parent, and a later merge N already has C in its first parent's history
When the user runs `spec verify-history --base main --since <baseline>`
Then stdout lists C as `- <C sha> <C subject> (merged by <M sha>, TASK-900): <reason> (<paths>)` and exits 1 (R1, INV-030)
And stdout lists D as `- <D sha> <D subject>: <reason> (<paths>)` (R1)
And with `--format json` it exits 1 and returns the same offenders, each with exactly `commit`, `subject`, `paths` and `reason` (R1)

### S2: A base merge can supply its ticket label in its subject
Given a first-parent merge M brought a trailerless governed commit C into the base after the baseline
And M has no ticket trailer and its subject is `Merge ticket/TASK-900: feature`
When the user runs `spec verify-history`
Then stdout lists C with `(merged by <M sha>, TASK-900)` immediately after its subject and exits 1 (R1, INV-030)

### S3: A merge SHA is shown even without a ticket label
Given a first-parent merge M brought a trailerless governed commit C into the base after the baseline
And M has no ticket trailer and its subject is `Merge feature branch`
When the user runs `spec verify-history`
Then stdout lists C with `(merged by <M sha>)` immediately after its subject and exits 1 (R1, INV-030)

## Rules
- R1: The merge that carried an offender is the commit on the selected base's first-parent chain that first made it reachable through a later parent. In text, add ` (merged by <merge sha>, <TICKET>)` after the offender's subject, using the same SHA abbreviation as for the offender. Read the footer under INS-026/R1. Use a single well-formed `Spec-Ticket` trailer for the label, including when accompanied by attribution under INS-026/R2. Otherwise use a single unambiguous ticket ID in the merge subject. If there is no label, add ` (merged by <merge sha>)`. An offender on the first-parent chain has no suffix. History validation and JSON reporting follow INS-015/S5 (INV-030).

## Out of scope
- The evidence that authorizes a commit: INS-015.

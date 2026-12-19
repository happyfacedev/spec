---
id: INS-023
title: Verify Git history
module: install
status: active
decisions: [ADR-068]
invariants: [INV-030]
---
## Intent
Select the base history a maintainer wants to verify and report the result in text or JSON.

## Behaviour
### S1: History flags select the first-parent range
Given full Git history and history enforcement enabled
When the user runs `spec verify-history --base <ref> --since <ref>`
Then the base flag selects the tip and only first-parent commits in the Git range after the since ref through that tip count towards "scanned" (R1, INS-015/R12)
And without `--since` it uses the configured history baseline, or scans the full first-parent chain when no baseline is configured (R1)
And a clean text result prints "history clean (<n> first-parent commits checked on <base>)" and exits 0 (R2)
And with `--format json` the clean result has "since" holding the selected baseline or null, "base" holding the selected base name or ref, "scanned" holding the count and "offenders" holding an empty array, and exits 0 (R2)

### S2: History verification checks usage even when disabled
Given format.EnforceConfig.history is false
When the user runs `spec verify-history` with any positional argument
Then it reports cli.UsageError with first line "usage: spec verify-history [--since <ref>] [--base <ref>] [--format json]" (R2)
When the user runs `spec verify-history` without positionals
Then it prints "history enforcement disabled" on stdout, or with `--format json` the object `{ "enabled": false, "offenders": [] }`, and exits 0 (R2)

### S3: History command reports verification errors
Given history enforcement is enabled
When the user runs `spec verify-history --base <ref>` for a ref that does not resolve to a commit
Then stdout is empty, and stderr prints "spec verify-history: base ref <ref> does not exist" and the command exits 1 (R2)
And when the command uses `--format json`, stdout carries the verification result with an "error" of "base ref <ref> does not exist", "base" equal to the requested ref, "scanned" zero and no offenders, stderr is empty, and the command exits 1 (R2)
And when an existing base is selected but `--since <ref>` is invalid, the error is "invalid --since ref <ref>" (R1, R2)

### S4: History violations have a text and JSON form
Given enabled history enforcement scans a range with one or more governed offenders
When the user runs `spec verify-history`
Then stdout starts "1 history violation:" for one offender or "<n> history violations:" for more, followed by one line per offender in the form "- <commit> <subject>: <reason> (<paths>)" with a 12-character commit hash, comma-space separated paths and any merge attribution from INS-022/R1 after the subject (R2, INV-030)
And with `--format json` each "offenders" entry instead has "commit", "subject", "reason" and "paths", with the same hash abbreviation and paths as an array (R2)
And either form exits 1 (R2)

## Rules
- R1: `spec verify-history` uses `--base` for the tip when supplied, with the configured local base, its origin-tracking ref and HEAD tried in that order otherwise (INS-015/R12). `--since` overrides `enforceSince` as the exclusive lower bound. If neither is set, scan the full first-parent chain of the selected base. Scan from oldest to newest, validating incoming history as in INS-016/R1 and INS-016/R2. Count only the first-parent commits towards "scanned".
- R2: `spec verify-history` rejects positionals before checking whether history enforcement is off. A disabled check reports the result of S2. Enabled checks return the text or JSON of S1, S3 and S4. Text goes to stdout for a clean or violating result and to stderr with prefix "spec verify-history: " for a verification error. JSON results of enabled checks have "since", "base", "scanned" and "offenders" and include "error" when verification failed. Verification errors and any offenders give exit 1, and clean checks give exit 0.

## Out of scope
- History authorization and merge attribution rules (INS-015, INS-016 and INS-022).

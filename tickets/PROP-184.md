---
id: PROP-184
type: proposal
title: Report checks catch caller mistakes without spending an attempt, and resolve against the ticket's branch
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-004, PIP-008, PIP-029, PIP-007]
violates: []
depends_on: []
changed: []
questions: []
---
Field findings from running spec on itself, 2026-12-06. The owner is away; decisions are written here.

1. A report whose role is not the running stage's role ('the report says role implementer, but this stage is reviewer') is refused AND counted as attempt 1 of 3. What I want: a role or ticket mismatch is refused before any check runs and does not count as an attempt; the message names the running stage's role.
2. `spec check-report <role> <ID>` run from the main checkout resolves cites against main's spec, so a valid report citing units new on the ticket's branch is 'rejected: cites X, which does not exist'. What I want: check-report resolves cites against the ticket's branch whatever the working directory, as advance does.
3. A tester marked a failing scenario test `it.fails`, so the implementer's fix made it fail and forced a tests-only hand-off. What I want: the tester prompt says a scenario test is never marked expected-to-fail, skipped or todo, and the tester's stage check refuses a test titled with a scenario ID that uses it.fails, test.failing, it.skip/skip, todo or xfail (per adapter where the runner reports it as skipped or expected-failure), naming the test.
4. An owner override of a reviewer verdict is done today by rewording findings until the approval heuristic stops firing. What I want: `spec ticket answer <ID> --override-verdict approve "<reason>"` on a done reviewer stage with verdict changes records an owner decision in history and lets merge proceed; the reason is required and shown in history and plan.

Must still hold: every other refusal still counts; a reviewer's changes still route as today unless overridden.

From PROP-197: A relative --report-file path resolves against the current directory, and a missing file names the absolute path

Addendum to PROP-184 (2026-12-07). I ran `check-report ... --report-file ../PROP-180-tester-report-r2.md` from the ticket worktree. It said the file does not exist, because it resolved the relative path against the main checkout. The same command resolves cites against the worktree. The owner is away; decisions are written here.

What I want: a relative --report-file path resolves against the current directory for check-report and ticket advance. A missing file's message prints the absolute path it tried.

Must still hold: an absolute path behaves as today.

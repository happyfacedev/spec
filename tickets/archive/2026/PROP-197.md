---
id: PROP-197
type: proposal
title: A relative --report-file path resolves against the current directory, and a missing file names the absolute path
status: absorbed
absorbed_into: PROP-184
stage: null
touches: [PIP-004, PIP-008]
violates: []
depends_on: []
changed: []
questions: []
---
Addendum to PROP-184 (2026-12-07). I ran `check-report ... --report-file ../PROP-180-tester-report-r2.md` from the ticket worktree. It said the file does not exist, because it resolved the relative path against the main checkout. The same command resolves cites against the worktree. The owner is away; decisions are written here.

What I want: a relative --report-file path resolves against the current directory for check-report and ticket advance. A missing file's message prints the absolute path it tried.

Must still hold: an absolute path behaves as today.

---
id: PROP-278
type: proposal
title: Split the hub features that sit at their line budget (re-filed; run alone after PROP-258)
status: absorbed
resolved_by: ADR-085
stage: null
touches: [INS-015]
violates: []
depends_on: []
changed: []
questions: []
---
Re-filed from PROP-266, which split eight hub features (PIP-002/004/006/008/009, TKT-011, INS-015, CLI-009) in a spec-writer stage and was then parked: its committed edits blocked five queued tool tickets and its new IDs collided (I20). Its branch ticket/PROP-266 keeps the prepared split and its ID map (report: /Users/alexpavelm/dev/happyface/spec.worktrees/PROP-266-spec-writer-report.md). Run this ALONE when no ticket is in flight on those features, after PROP-258 (ID reservation), and make spec split rewrite test titles (157 references in 25 files) or give the tester a route for title-only changes.

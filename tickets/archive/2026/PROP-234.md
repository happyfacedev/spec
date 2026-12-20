---
id: PROP-234
type: proposal
title: Follow-up findings from approved reviews are collected for the person instead of lost
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-008, CLI-007]
violates: []
depends_on: []
changed: []
questions: []
---
Reviewers and spec reviews that approve often list findings starting "Follow-up:" for the overseer (on 2026-12-16, about 25 across nine tickets, several real bugs: a missing JSON field, a context injection through an environment variable, a stash race). Nothing keeps them: they live only in the stage record's text. Want: recording an approving review keeps each follow-up finding in a list per project (with its ticket, role, cites, class and text), `spec followups` prints the open ones, and a person can file one as a ticket draft or dismiss it with a reason. No follow-up blocks the ticket it came from.

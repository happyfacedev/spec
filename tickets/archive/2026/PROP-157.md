---
id: PROP-157
type: proposal
title: The implementer's tests-only hand-off limit is set in the config and defaults to four
status: absorbed
absorbed_into: PROP-166
stage: null
touches: [PIP-008, FMT-002]
violates: []
depends_on: []
changed: []
questions: []
---
Field report from astro (notes 44, 32), 2026-12-01, and seen on this repository (PROP-136 used both hand-offs on fixture fixes). The owner is away; decisions are written here.

An implementer may hand a ticket back to the tester at most twice (PIP-008/R13); a third is stashed with a question for a person. Three astro tickets hit that limit on one-line fixture edits, turning trivial test fixes into person work.

What I want: `spec/config.json` may set `maxHandoffs` (an integer 1 to 10, default 4). PIP-008/R13's "two implementer records with blockers" becomes "maxHandoffs". The implementer's brief and the hand-off output say how many hand-offs remain ("hand-off 2 of 4"). The role prompts that state the limit (implementer and tester, PIP-008/R15) say "the configured limit (default four)" instead of "two". Lint reports a value out of range; `spec config set maxHandoffs` accepts it.

Must still hold: a hand-off whose changes touch a test or spec file, fail a check command or leave a SPEC-STUB is still refused; the limit still exists, and reaching it still blocks the ticket on a person with the work kept.

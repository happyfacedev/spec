---
id: TASK-033
type: task
title: This repository's installed role prompts are the ones it ships
status: absorbed
absorbed_into: TASK-035
stage: null
touches: [PIP-072]
violates: []
depends_on: []
changed: []
questions: []
---
From the review of PROP-347. The prompts under `spec/roles/` in this repository are older than those in `roles/`, which it ships: all four differed already before PROP-347. So the spec review here is never told that it can give exact texts, and the rounds that PROP-347 saves are not saved here.

Wanted: update the installed prompts with the tool's own update command, never by hand, and keep the `*.local.md` files as they are. Say in the report what changed in each prompt.

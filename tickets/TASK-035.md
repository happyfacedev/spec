---
id: TASK-035
type: task
title: This repository's installed role prompts are the ones it ships
status: open
stage: null
touches: [spec/roles]
violates: []
depends_on: []
changed: []
questions: []
---
From the review of PROP-347. The prompts under `spec/roles/` in this repository are older than those in `roles/`, which it ships: all four differed already before PROP-347. So the spec review here is never told that it can give exact texts, and the rounds that PROP-347 saves are not saved here.

Wanted: update the installed prompts with the tool's own update command, never by hand, and keep the `*.local.md` files as they are. Say in the report what changed in each prompt.

Takes the place of TASK-033, whose `touches` named a unit, so that its stage was not allowed to change these files.

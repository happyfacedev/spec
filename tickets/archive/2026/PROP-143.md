---
id: PROP-143
type: proposal
title: A refused advance ends with a one-line refused summary, and a widened scope says what the ticket now waits for
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-008]
violates: []
depends_on: []
changed: []
questions: []
---
Field report from running the astro project through spec (notes items 18, 24). The owner is away; decisions are written here.

1. A refused report's reasons are printed before the status line, so wrapper scripts that keep the last lines lose them ("PROP-102 still has its tester stage running" with no cause). What I want: the text output of a refused `ticket advance` (and `check-report`) ends with exactly one line `refused: <first problem> (+<n> more)` (no `(+…)` when there is one problem), after every other line. JSON output gets a `summary` field with the same text.

2. When recording widens a ticket's scope ("scope: added TKT-008 to changed"), it now makes other tickets wait, silently. What I want: after each scope line, advance prints the tickets the widened scope now conflicts with and which of them must now wait for this one, or "no new waits" when none. Data only: nothing else changes.

Must still hold: exit codes and the set of problems are unchanged; accepted output is unchanged apart from the wait lines. PIP-008 is at 244 of 250 lines: put new scenarios in a new pipeline feature.

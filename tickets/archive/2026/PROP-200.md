---
id: PROP-200
type: proposal
title: "Follow-ups from the unresolved-alias ticket: count errors, several aliases, build refusal and valid aliases"
status: absorbed
absorbed_into: PROP-194
stage: null
touches: [LNT-004, GRF-001]
violates: []
depends_on: []
changed: []
questions: []
---
Follow-up to PROP-189 (reviewer findings, 2026-12-07). The owner is away; decisions are written here.

1. An excessive-alias-count error (a 101st use of one anchor) names no alias. Amend LNT-004/R3 to say it points to line 1 of the file. A scenario pins it.
2. Several unresolved aliases in one file give one finding, at the first. State it in R3, with a scenario that has aliases on two lines.
3. An anchor written below its alias is unresolved at the alias's line. Add a scenario.
4. `spec build` on an unresolved alias stops with 'build stopped: the spec does not parse', exits 1 and writes nothing. Add a GRF-001 scenario that names an alias.
5. A valid alias in spec frontmatter still converts and lints clean. Add a scenario.
6. S24's expected text 'Unresolved alias' comes from the yaml library, which package.json pins at exactly 2.9.1. The scenario cites that pin.

Must still hold: an unresolved alias is an L001 finding with exit 1, never an internal error.

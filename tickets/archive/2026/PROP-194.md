---
id: PROP-194
type: proposal
title: "Follow-ups from the nested YAML opener ticket: two unclosed collections, a multi-line flow map and flow-in-flow"
status: done
stage: null
touches: [LNT-004, GRF-001]
violates: []
depends_on: []
changed: [GRF-001/S8, LNT-004/R2, LNT-004/R3, LNT-004/S24, LNT-004/S25, LNT-004/S26, LNT-004/S27, LNT-004/S28, LNT-004/S29, LNT-004/S30, LNT-004/S31, LNT-004/S32]
questions: []
---
Follow-up to PROP-187 (reviewer notes, 2026-12-07). The owner is away; decisions are written here.

What I want, each with a scenario:
1. Two unclosed collections in one frontmatter: each L001 finding names its own opener line, paired by position (first unclosed opener with the first parser error).
2. A flow map that spans lines and is never closed names the line of its opening brace.
3. A flow sequence inside a flow map (flow-in-flow) left unclosed names the innermost opener's line; a root-level unclosed flow collection names line 1 of the frontmatter body.

Must still hold: a single unclosed nested opener reports exactly what PROP-187 made it report.

From PROP-200: Follow-ups from the unresolved-alias ticket: count errors, several aliases, build refusal and valid aliases

Follow-up to PROP-189 (reviewer findings, 2026-12-07). The owner is away; decisions are written here.

1. An excessive-alias-count error (a 101st use of one anchor) names no alias. Amend LNT-004/R3 to say it points to line 1 of the file. A scenario pins it.
2. Several unresolved aliases in one file give one finding, at the first. State it in R3, with a scenario that has aliases on two lines.
3. An anchor written below its alias is unresolved at the alias's line. Add a scenario.
4. `spec build` on an unresolved alias stops with 'build stopped: the spec does not parse', exits 1 and writes nothing. Add a GRF-001 scenario that names an alias.
5. A valid alias in spec frontmatter still converts and lints clean. Add a scenario.
6. S24's expected text 'Unresolved alias' comes from the yaml library, which package.json pins at exactly 2.9.1. The scenario cites that pin.

Must still hold: an unresolved alias is an L001 finding with exit 1, never an internal error.

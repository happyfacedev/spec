---
id: PROP-189
type: proposal
title: Frontmatter with an unresolved YAML alias is an L001 finding, not an internal error
status: done
stage: null
touches: [LNT-004]
violates: []
depends_on: []
changed: [LNT-004, LNT-004/R3, LNT-004/S24]
questions: []
---
Found by the PROP-187 reviewer, 2026-12-07. A spec feature whose frontmatter holds an unresolved alias (for example `status: *nope`) makes `spec lint` exit 2 with 'internal error: ReferenceError: Unresolved alias'; the cause is the unguarded ydoc.toJS() in src/core/frontmatter.ts. Main behaves the same; ticket frontmatter is not affected. The owner is away; decisions are written here.

What I want: any error the YAML library raises while converting frontmatter (an unresolved alias included) is an L001 finding at the alias's line, with fix text like the other invalid-YAML findings; lint never exits 2 for a file's content. Add a scenario.

Must still hold: every other frontmatter finding keeps its line and text.

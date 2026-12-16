---
id: PROP-187
type: proposal
title: An unclosed nested flow sequence or flow map in frontmatter is reported at its opening line
status: done
stage: null
touches: [LNT-004]
violates: []
depends_on: []
changed: [LNT-004, LNT-004/R2, LNT-004/S5, LNT-004/S18, LNT-004/S19, LNT-004/S20, LNT-004/S21, LNT-004/S22, LNT-004/S23, LNT-014, LNT-014/S21]
questions: []
---
Found by the PROP-164 reviewer, 2026-12-06. PROP-164 fixed LNT-004/S5 so an unclosed top-level flow sequence is reported at its opening line. An unclosed flow sequence nested in a block item or a nested map, or an unclosed flow map, is still reported at the next key's line (probe: line 5 where the opener is line 4). Ticket history records hold nested ID lists, so a broken one there points at the wrong line. The owner is away; decisions are written here.

What I want: LNT-004/S5's rule covers every unclosed flow collection, at any depth, and a flow map: the finding names the opener's line. Add a scenario for a nested list and one for a flow map, and a second top-level key case (writes) so the rule is not keyed to the title.

Must still hold: every other frontmatter finding keeps its line.

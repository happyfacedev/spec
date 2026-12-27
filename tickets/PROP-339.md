---
id: PROP-339
type: proposal
title: A test retitled for a moved scenario ID covers the new ID without a change to its body
status: open
stage: null
touches: [PIP-033, PIP-044]
violates: []
depends_on: []
changed: [PIP-044, PIP-068, PIP-068/R1, PIP-068/R2, PIP-068/R3, PIP-068/S1, PIP-068/S2, PIP-068/S3, PIP-068/S4, PIP-068/S5, PIP-068/S6, PIP-068/S7, PIP-068/S8, PIP-068/S9, PIP-068/S10, PIP-068/S11, PIP-068/S12, PIP-068/S13, PIP-068/S14, PIP-068/S15, PIP-068/S16]
questions:
  - id: Q1
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-339 proceed?
    default: null
    cites: []
    answer: "Answered by the orchestrator while Alex is away: close both holes by refusing, not by adding machinery. The rename credit needs, on the resolved base, the stage tree and the proof tree alike, a pass whose reported test file itself declares the definition. A result without a file, or one a file gives by importing the definition, supplies none. Then one last review of only that text."
    raised_by: overseer
---
Seen in Clustr on 26 Dec 2026 (PROP-229, a docs-lane split of SES-002 into SES-023 with `moved:` mappings for S31-S38, S41 and R4-R8). Coverage matches the ID written in a test's title, so the old titles (SES-002/S31) do not cover the new IDs (SES-023/S1), and the docs-lane tester is sent in. But the tester's evidence must be a test the branch added or changed, compared without its title (PIP-033/S7), so renaming the nine titles is refused as unchanged; the only ways through are a body change made just to pass, or duplicate tests. Proposed: where the base feature records `moved: OLD -> NEW`, a test whose definition is unchanged except that its title's OLD ID became NEW counts as covering NEW, as long as it still passes on the branch and the base had it passing under OLD. Any other title or body change is judged as today. Moves and splits (spec split, PROP-143/144-style tickets) then need no test edits beyond the rename.

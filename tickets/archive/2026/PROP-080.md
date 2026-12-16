---
id: PROP-080
type: proposal
title: A blocked stage's stash leaves out the pinned CLI, and report summaries with a colon are read
status: done
stage: null
touches: [WSP-009, PIP-003]
violates: []
depends_on: []
changed: [PIP-003, PIP-003/R7, PIP-003/R8, PIP-003/S19, PIP-003/S20, WSP-009, WSP-009/R5, WSP-009/R6, WSP-009/S7]
questions: []
---
Two small frictions measured while running this repo's pipeline (SELF-HOSTING P53 and the PROP-074 follow-up). (1) PROP-074 leaves files under the generated globs out of a blocked stage's stash. The pinned `.spec/bin/spec.cjs`, which merge already treats as generated, is still stashed, so it can conflict on restore after main's CLI changes (seen on PROP-063). Treat `.spec/bin/**` like the generated globs for the stash. (2) A report whose one-line `summary:` contains ': ' ("Second fix: …") is refused as invalid YAML. Seen three times, each costing a refusal and a round trip. The report form in the role prompts shows the summary quoted, and the reader accepts an unquoted one-line summary that holds a colon.

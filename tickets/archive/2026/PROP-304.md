---
id: PROP-304
type: proposal
title: Code-linked test selection follows imports from mapped files
status: absorbed
absorbed_into: PROP-303
stage: null
touches: [PIP-059]
violates: []
depends_on: []
changed: []
questions: []
---
From process review 2026-12-20-3 section 7 item 4 and PROP-298's review. PIP-059 adds the tests of features whose mapped code file a diff changes, but traceability/code-map.json names only each contract's entry symbol file, so about 41% of source files are mapped and a change to a helper under src/core (for example src/core/brief.ts, which PROP-259 also touched) selects nothing extra. Follow static imports from mapped entry files (reusing PROP-291's import scan) so a changed file reachable from a mapped file adds that contract's feature tests; unresolved imports add nothing beyond today's selection; the PIP-041/R5 half-time limit still caps it. Also normalise map file paths (backslashes, leading ./) before matching.

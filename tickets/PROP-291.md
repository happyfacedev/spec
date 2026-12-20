---
id: PROP-291
type: proposal
title: A changed test helper selects the tests that import it
status: open
stage: null
touches: [PIP-041]
violates: []
depends_on: []
changed: [PIP-041, PIP-041/R3, PIP-041/R5, PIP-041/R7, PIP-041/R10, PIP-041/S6, PIP-041/S22, PIP-041/S23, PIP-041/S24, PIP-041/S25, PIP-041/S26, PIP-041/S27, PIP-041/S28, PIP-041/S29, PIP-041/S30]
questions: []
---
From process review 2026-12-20-1 (section 4, item 3). Today any changed path matching fullSuiteGlobs makes a stage run the whole suite, and PIP-041/R3 says the import graph supplies no files. On 2026-12-19/20, 8 of 13 kept full stage runs came from helper files with 1 to 21 importers among 330 test files; a one-notice wording change (PROP-150) used 41 minutes of the single test turn, and full stage runs were 62% of all turn use (the main throughput limit, about 31 min of turn per merged ticket). Change: when a changed file under testGlobs is not itself a test file, the stage selects the test files that import it, directly or through other helpers, via a configured related-tests command (for Vitest, `vitest related`) or a static import scan; it falls back to the full command only when the closure cannot be resolved or exceeds the existing R5 share of file time. fullSuiteGlobs keeps what no import shows (runner config, setup files, fixtures read from disk, package.json). A proof run uses the same selection. Must still hold: the merge runs the full suite; selection reads the base config (PIP-046). Expected: about 14 of 22 stage full runs become runs of 1 to 21 files; turn per ticket from about 31 to about 19 min.

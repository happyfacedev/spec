---
id: PROP-288
type: proposal
title: WSP-010/R8 names the saved merge test output file
status: open
stage: null
touches: [WSP-010]
violates: []
depends_on: []
changed: [WSP-010/R8, WSP-010/S14]
questions: []
---
CI on main is red since PROP-183 (469dd7a4, 0cd08bec): the full model suite's CLI surface report fails with '1 unlisted; path .git/spec/merge-tests-<ticket>.txt (src/cli/merge.ts:98)'. WSP-010/R8 says the merge saves its test output 'to one file per ticket in the repository's common Git directory' but does not name the file, so the surface check (every CLI path named in the spec) fails. Spec-writer: name the path in WSP-010/R8 the way other common-Git-dir files are named (e.g. `spec/merge-tests-<ticket>.txt` in the repository's common Git directory). No code or test change. This is the D14 fix for the red CI; it may merge during the freeze.

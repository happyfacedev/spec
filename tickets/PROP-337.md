---
id: PROP-337
type: proposal
title: A stage's selected test run stays selected when it is faster than the full suite
status: open
stage: null
touches: [PIP-026]
violates: []
depends_on: []
changed: []
questions: []
---
From the 25 Dec 2026 study of Clustr's tester and implementer time: /private/tmp/claude-501/-Users-alexpavelm-astro/61d80cfc-34d3-4306-9b4f-52cc918a5405/scratchpad/impl-test-speed/findings.md, rank 3. In the matched sample 46 of 97 check-reports ran the full suite (Clustr: 22 shared-file globs, 9 the half-cost threshold, 3 config), median 117 s full against 26 s selected; 9 of 10 implementer proofs ran full. (1) The half-cost threshold (src/io/stage-selection.ts:114-130, src/io/full-test-reports.ts:157-177) compares summed file seconds, which overstate wall cost under Flutter's concurrency; compare estimated wall time instead, and make the threshold a project setting. (2) A change under a shared-file glob (for Clustr: test/support/**, test/fake_agent.dart) selects the test files that import the changed helper, where imports resolve it, instead of the full suite; unresolved dynamic users, package or config changes and global setup keep the full fallback (related PROP-303). (3) Proof selects the eligible definitions of the scenarios that need evidence on the pre-change tree, falling back to full only when that fails. (4) Print the reason and the predicted files before a full run (related PROP-307). Compare against the merge result before relying on it.

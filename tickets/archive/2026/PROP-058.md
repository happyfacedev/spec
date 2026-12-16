---
id: PROP-058
type: proposal
title: A reviewer finding that asks only for tests goes straight to the tester
status: done
stage: null
touches: [PIP-001, PIP-003, PIP-004, PIP-008]
violates: []
depends_on: []
changed: [PIP-001, PIP-001/R3, PIP-001/R6, PIP-001/S10, PIP-001/S18, PIP-001/S19, PIP-003, PIP-003/R3, PIP-003/S14, PIP-004, PIP-004/R6, PIP-004/S20, PIP-012, PIP-012/R8, PIP-012/S19, pipeline.ReviewFinding, pipeline.ReviewFinding.tests, pipeline.StageRecord, pipeline.StageRecord.findings, pipeline.Verdict]
questions: []
---
Self-hosting finding P32. Today a reviewer `changes` verdict goes to the implementer, and a finding marked `spec: true` goes to the spec-writer (PROP-040). A finding that needs only new or stronger tests has no route, so it takes four stages: the implementer fixes the code, blocks because it may not edit tests (its fix is stashed), the overseer answers with `--back tester`, the tester adds the tests, and then the implementer restarts to restore the stash and rerun the suite. PROP-051 paid this twice, and PROP-016, 046 and 050 once each. Add a finding mark (for example `tests: true`) that routes the ticket to the tester first, then to the implementer as usual, with the finding in both briefs. Under INV-004's rerun rule (PIP-006/R9), the tester's new tests may pass when the code already holds. The round count is unchanged: one review round.

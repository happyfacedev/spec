---
id: PROP-238
type: proposal
title: A reviewer finding marked tests goes to the tester even when it cites a tester-documented scenario
status: absorbed
absorbed_into: PROP-165
stage: null
touches: [PIP-001, PIP-014]
violates: []
depends_on: []
changed: []
questions: []
---
Today PIP-001/R5 makes any finding that cites a scenario the tester documented a spec finding, whatever its marks, so it goes to the spec-writer; R6 sends a tests-marked finding to the tester only when none is a spec finding. Field repro (2026-12-07, PROP-193): a reviewer asked for changes with three tests-marked findings, one citing a documented scenario, and the ticket went to the spec-writer for a no-op stage and a spec-review round before the tester could fix the tests. Want: the documented-scenario route of R5 applies only to a finding with neither a spec nor a tests mark (as S36's When line already reads); a tests-marked finding on a documented scenario routes as any tests finding (R6), and a spec-marked one still goes to the spec-writer. Update R5, S36 and the stage-order model's intent checks that encode the current rule (models/pipeline/stage_order.invariants.ts 'documented citation beats tests mark', and the reviewRouting classification in stage_order.admission.invariants.ts). BUG-012 filed this as a bug, but R5 states today's behaviour, and the executable model held the code to it, so it is a rule change. BUG-012's tests and code change are kept on the branch archive/ticket-BUG-012-fix and in the stash "BUG-012 implementer: blocked" for reuse.

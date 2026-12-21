---
id: PROP-321
type: proposal
title: Let the orchestrator verify exact cuts after code review
status: open
stage: null
touches: [PIP-001/R3, PIP-004, PIP-043]
violates: []
depends_on: []
changed: []
questions: []
---
In Clustr, an extra review round can cost more than a review whose findings all spell out exact removals. When every outstanding reviewer finding names an exact cut and the cuts preserve specified behaviour, let the implementer apply just those cuts. Let the orchestrator compare the diff to the reviewer's instructions and verify the required tests and stage checks. If verification passes, record that outcome and finish without another tester-to-implementer-to-reviewer cycle.

Use the normal route if a finding needs a behaviour, test or spec change, if the cut is ambiguous or the diff contains any other edits, or if checks fail. Preserve the original review and the verification result in ticket history.

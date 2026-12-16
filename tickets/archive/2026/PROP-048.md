---
id: PROP-048
type: proposal
title: A proposal whose new scenarios document behaviour the code already has can pass its tester stage
status: done
stage: null
touches: [PIP-006]
violates: []
depends_on: []
changed: [INV-004, PIP-003, PIP-003/R4, PIP-003/S13, PIP-006, PIP-006/R3, PIP-006/R8, PIP-006/R9, PIP-006/R10, PIP-006/R11, PIP-006/S26, PIP-006/S27, PIP-006/S28, PIP-006/S29, PIP-006/S30, PIP-006/S31, PIP-006/S32, PIP-006/S33, PIP-006/S34, PIP-008, PIP-008/R11, PIP-008/S24, PIP-014, PIP-014/R4, PIP-014/S1, PIP-014/S2, PIP-014/S3, PIP-014/S4, PIP-014/S5, PIP-014/S6, PIP-014/S7, PIP-014/S8, pipeline.Report, pipeline.Report.documents, pipeline.StageRecord, pipeline.StageRecord.documents]
questions:
  - id: Q1
    kind: preference
    text: How does a proposal say its new scenarios document existing behaviour?
    default: "the spec-writer lists them under a new report key, documents: [<scenario IDs>], after running the current build on each; the tester stage then accepts passing tests for exactly those scenarios, and every other new or changed scenario still needs a failing test"
    cites: []
    answer: null
    raised_by: null
---
Self-hosting finding P28. PROP-043's spec-writer added GRF-010/S11 after running today's build and finding it already holds. The tester's test therefore passes, and INV-004 (PIP-006/R2, R3) refuses the tester stage before the first implementer stage. `ticket answer --back implementer` is refused because no implementer stage has run, and answering without --back reruns the tester into the same refusal: the ticket has no route forward. A proposal must be able to pin existing behaviour (follow-ups, spec gaps the reviewer found, P27). The exemption must be explicit and narrow, so test-first still protects every scenario that changes behaviour.

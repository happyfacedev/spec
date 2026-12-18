---
id: PROP-277
type: proposal
title: spec show --format json includes a member's supersededBy (graph.ShownUnit.supersededBy)
status: done
stage: null
touches: [FMT-006]
violates: []
depends_on: []
changed: [FMT-006/S14, GRF-005, graph.ShownUnit, graph.ShownUnit.supersededBy]
questions: []
---
Replaces BUG-015 (I98: a bug whose fix needs a contract member has no route, since a bug has no spec-writer stage). FMT-006/S14 already requires a deprecated member's supersededBy in `spec show --format json`; the response contract graph.ShownUnit lacks the optional member. Spec-writer: add graph.ShownUnit.supersededBy (optional string, present only for a shown member with an explicit replacement) to spec/modules/graph/contracts.md and cite it from FMT-006/S14. Tester: reuse BUG-015's test (patch at /Users/alexpavelm/dev/happyface/spec.worktrees/_stage-tasks/BUG-015-tester-test.patch). Implementer: src/core/show.ts already has the parsed replacement ID; expose it. D18 control-wave measurement: a solo agent did this whole fix in 2m30s.

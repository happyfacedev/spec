---
id: PROP-061
type: proposal
title: The spec-writer works through the case checklist and reports each item
status: done
stage: null
touches: [PIP-007, PIP-012, PIP-003]
violates: []
depends_on: []
changed: [ADP-002, ADP-002/S19, INV-006, PIP-003, PIP-003/R5, PIP-003/R6, PIP-003/S15, PIP-003/S16, PIP-003/S17, PIP-004, PIP-004/R7, PIP-004/S21, PIP-007, PIP-007/R5, PIP-007/R6, PIP-007/R7, PIP-007/R8, PIP-007/S11, PIP-007/S12, PIP-007/S13, PIP-007/S14, PIP-007/S15, PIP-007/S16, PIP-007/S17, PIP-007/S18, PIP-008, PIP-008/R2, PIP-008/S27, PIP-012, PIP-012/R9, PIP-012/S2, PIP-012/S20, PIP-017, PIP-017/R5, PIP-017/R6, PIP-017/S7, PIP-017/S8, PIP-017/S9, TKT-001, TKT-001/R6, TKT-001/R8, TKT-001/S15, TKT-001/S19, TKT-001/S29, TKT-002/S7, TKT-002/S12, TKT-005/R2, TKT-007, TKT-007/R2, TKT-007/S16, adopt.GapReport, adopt.GapReport.questions, pipeline.Blocker, pipeline.Blocker.external, pipeline.CaseItem, pipeline.ChecklistItem, pipeline.ChecklistItem.ids, pipeline.ChecklistItem.item, pipeline.ChecklistItem.outcome, pipeline.ChecklistItem.reason, pipeline.ChecklistOutcome, pipeline.Report, pipeline.Report.checklist, tickets.Question, tickets.Question.cites, tickets.Question.kind, tickets.QuestionKind]
questions:
  - id: Q1
    kind: blocker
    text: The test expects PROP-208 to ignore PRV-001#Q1 even though PROP-208 touches PRV-001; in-scope external questions must block.
    default: null
    cites:
      - TKT-007/S16
      - TKT-007/R2
    answer: "The spec is right: an in-scope external question blocks (TKT-007/S16, R2). The tester fixes tests/cli/external-questions.test.ts so it expects the block."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: 'Existing tests expect done spec-writer reports without checklists to pass or report only older errors; the updated spec requires missing-item problems. Its changes are kept in git stash "PROP-051 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites:
      - PIP-007/S12
      - PIP-007/R5
    answer: "The spec is right: a done spec-writer report on a proposal needs the checklist (PIP-007/S12, R5). The tester updates every existing test that builds a done spec-writer report without a checklist (sweep all such fixtures), calling each rewrite out in its commit body."
    raised_by: implementer
  - id: Q3
    kind: blocker
    text: 'tests/cli/external-questions.test.ts expects PROP-208 to be ready after answering its ticket question, while the in-scope PRV-001#Q1 external question remains open. Its changes are kept in git stash "PROP-051 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites:
      - TKT-007/S16
      - TKT-007/R2
      - INV-006
    answer: "The spec is right (TKT-007/S16: PROP-208's Q1 'and nothing else stops it'). The tester's earlier fix put the open in-scope PRV-001#Q1 into PROP-208's own fixture; the tester separates the fixtures: PROP-208 has only its own Q1 (answer → ready), and the in-scope/out-of-scope cases use other tickets. Check every assertion in that test against S16 line by line."
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: syncing ticket/PROP-051 with plugin-integration conflicts in tests/cli/next.test.ts; a person must merge
    default: null
    cites: []
    answer: "Merged plugin-integration into ticket/PROP-051 by hand (009066d): next.test.ts keeps both test sets; PIP-017 tests follow the merged spec."
    raised_by: tester
  - id: Q5
    kind: blocker
    text: 'git stash "PROP-051 implementer: blocked" does not apply to ticket/PROP-051: it conflicts in .spec/bin/spec.cjs, plugin/scripts/spec.cjs, src/generated/assets.ts. A person must apply it by hand (git stash list names it), then answer to resume.'
    default: null
    cites: []
    answer: Applied the implementer stash by hand; the three conflicting files were generated bundles (.spec/bin/spec.cjs, plugin/scripts/spec.cjs, src/generated/assets.ts) — kept the branch versions; the implementer rebuilds them.
    raised_by: implementer
  - id: Q6
    kind: blocker
    text: "Tests needed: main's tests added after this ticket began build done spec-writer reports on proposals with no checklist and now fail with 'the checklist has no entry for C1..C8': tests/cli/ticket-unknown-keys.test.ts (TKT-001/S19), tests/cli/ticket-unknown-keys-order.test.ts (TKT-001/S19, three cases), tests/cli/ticket-flow-style.test.ts (TKT-002/S7 twice, TKT-002/S12). The tester adds the checklist to each, as PROP-061#Q2 already asked for the older ones. Its changes are kept in git stash \"PROP-061 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [PIP-007/S12, PIP-007/R5]
    answer: "Yes: the tester adds the checklist to every listed test, and to any other test that builds a done spec-writer report on a proposal."
    raised_by: implementer
  - id: Q7
    kind: blocker
    text: the reviewer asked for changes 3 times; a person must decide. How should PROP-061 proceed?
    default: null
    cites: []
    answer: One more round for the one remaining finding (ticket new accepts kind external), tester first; any further finding becomes a follow-up ticket.
    raised_by: overseer
---
From docs/RETRO-PLUGIN-WORK.md (classes C1-C8). The spec-writer role prompt gains the case checklist: run `spec impact <ticket>` and cover each reached feature (C1); environment axes (C2); concurrency and ordering (C3); trust boundaries (C4); fail closed (C5); preserved behaviour as scenarios on the unchanged path (C6); external facts cited or asked (C8).

The spec-writer's report block gains `checklist:` with one entry per item C1-C6 and C8: `{ item: C1, outcome: scenarios|invariant|question|na, ids: [...], reason: "..." }`. check-report refuses a spec-writer report on a proposal or bug whose checklist is missing an item, or has `na` without a reason, or cites IDs that don't exist. Tasks are exempt.

An external fact the spec-writer could not verify becomes a ticket question (type: external), so the gate blocks until a person or a spike answers it.

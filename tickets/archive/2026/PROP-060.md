---
id: PROP-060
type: proposal
title: A spec review stage attacks the spec change before any test is written
status: done
stage: null
touches: [PIP-001, PIP-002, PIP-007, PIP-012, PIP-017]
violates: []
depends_on: []
changed: [FMT-015/R1, FMT-015/R6, FMT-015/S11, INS-001/S14, INS-001/S20, INS-001/S29, INS-005/S17, INV-003, PIP-001/R1, PIP-001/R7, PIP-001/S1, PIP-001/S14, PIP-001/S20, PIP-001/S21, PIP-001/S22, PIP-001/S23, PIP-001/S24, PIP-002/R8, PIP-002/S9, PIP-002/S30, PIP-002/S31, PIP-004/S13, PIP-004/S14, PIP-004/S19, PIP-007/R9, PIP-007/S19, PIP-007/S20, PIP-007/S21, PIP-012/R8, PIP-012/R11, PIP-012/R12, PIP-012/S2, PIP-012/S22, PIP-012/S23, PIP-017/R7, PIP-017/R8, PIP-017/S10, PIP-017/S11, TKT-001/S18, TKT-006, cli.Next, cli.Next.missingModels, cli.Next.model, format.Config, format.Config.budgets, format.StageRole, pipeline.Report, pipeline.Report.findings, pipeline.Report.verdict, pipeline.Role, pipeline.StageRecord, pipeline.StageRecord.checklist, pipeline.StageRecord.findings, pipeline.StageRecord.verdict, pipeline.UnknownRole, pipeline.Verdict]
questions:
  - id: Q1
    kind: blocker
    text: "Twenty tests still run a proposal from the spec-writer straight to the tester, or expect the old texts, which PIP-001/S1 changes: tests/cli/test-first.test.ts (5), tests/cli/dart-test-first.test.ts (5), tests/cli/documents.test.ts (3), tests/cli/mutations.test.ts S2 and S4, tests/cli/check-commands.test.ts S19 and S20, tests/cli/advance-scope.test.ts PIP-008/S19, tests/cli/failure-kind.test.ts (suite fails at start), tests/core/pipeline.test.ts 'walks each pipeline in order', tests/core/report.test.ts PIP-004/S13 (expects 'only the reviewer sets verdict'). Each now gets 'the next stage is spec-review' or the new message. They need a spec-review step (or the new text) and are the tester's to change"
    default: null
    cites: [PIP-001/S1, PIP-001/S23, PIP-004/S13]
    answer: "Yes: the tester fixes this as the blocker describes."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: tests/cli/report-checklist.test.ts PIP-007/S19 and S20 cite PRV-001/S4 as an existing ID, but chat-mini has no PRV-001/S4 until evals/reference/PROP-201.spec-writer.patch is applied (checklistFixture applies it; the new 'the spec review' tests do not). A spec review citing a missing ID is refused by PIP-007/R9, so they cannot pass until the fixture applies the patch
    default: null
    cites: [PIP-007/S19, PIP-007/S20]
    answer: "Yes: the tester fixes this as the blocker describes."
    raised_by: implementer
  - id: Q3
    kind: blocker
    text: tests/core/spec-review-brief.test.ts PIP-012/S23 first test asserts indexOf('Spec review findings') < indexOf('Assume unless told otherwise'), but PROP-201 has no preferences so the Assume group is absent (-1) and the assertion cannot hold. The group order itself is right (Review findings, Spec review findings, then Assume when present)
    default: null
    cites: [PIP-012/S23]
    answer: "Yes: the tester fixes this as the blocker describes."
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: "tests/cli/pipeline-order.test.ts PIP-001/S23 sets PROP-202's history with a replace of 'history: []', but PROP-202 in chat-mini has no such line, so its history stays empty and the next stage is spec-writer. Use PROP-201 or another ticket with 'history: []'"
    default: null
    cites: [PIP-001/S23]
    answer: "Yes: the tester fixes this as the blocker describes."
    raised_by: implementer
  - id: Q5
    kind: blocker
    text: 'npm run typecheck and npm run lint fail only in tests/core/brief.test.ts: line 12 types GROUPS as Record<StageRole, string[]> with four keys (format.StageRole now has spec-review), and line 42 indexes BUDGETS with a StageRole. BUDGETS keeps four roles for PIP-013/S1, so line 42 cannot compile either way unless the test changes. Its changes are kept in git stash "PROP-060 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [PIP-013/S1, PIP-012/S2]
    answer: "Yes: the tester fixes tests/core/brief.test.ts for the five-role StageRole (BUDGETS keeps four roles per PIP-013/S1)."
    raised_by: implementer
---
From docs/RETRO-PLUGIN-WORK.md: every piece of the plugin work needed 3-5 rounds of code review because nobody listed the cases the change must handle before code existed. Reviewers found them afterwards.

Add a stage `spec-review` between `spec-writer` and `tester` for proposals and bugs (not tasks). The spec-reviewer reads the spec delta (what the spec-writer changed), the scenarios of every feature the change reaches at depth 1 (`spec impact`), and checks it against the checklist below. It changes no files. Its report is `verdict: approve | changes` with findings that each cite unit IDs. `changes` sends the ticket back to the spec-writer with the findings in its brief (the spec-writer stage runs again); `approve` lets the tester start. The bounce limit (3) applies to the spec-writer/spec-review loop; after it the ticket blocks on a question for a person.

Checklist (each item ends as scenarios, an invariant, a question, or `not applicable: <reason>` in the spec-writer's report):
- C1 neighbours: every feature `spec impact` lists has a scenario for the interaction, or a reason it is unaffected.
- C2 environment axes: paths (symlinks, non-canonical), install layouts/versions and upgrades from every older state, platforms.
- C3 concurrency and ordering: shared state touched across an await or process boundary; a second request while the first is in progress.
- C4 trust boundaries: each input from a less-trusted party (model, repo, worker, user file): who sets it, what a forged value does, which side decides.
- C5 fail closed: unknown, missing or unverifiable input is refused, and a scenario says so.
- C6 preserved behaviour: what must behave exactly as before, as scenarios on the unchanged path.
- C8 external facts: every fact about another tool is cited (where verified) or is an open question.

The spec-review role prompt is a new file in roles/ (and spec/roles/ via init/update-roles). `spec next` delegates it like the other roles; its model key is `spec-review` in `delegation`.

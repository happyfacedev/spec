---
id: PROP-253
type: proposal
title: A gate manifest's known text cannot forge a model-failure evidence line, with the PROP-249 final-review follow-ups
status: open
stage: null
touches: [PIP-036]
violates: []
depends_on: []
changed: [PIP-032/S3, PIP-036/R3, PIP-036/R4, PIP-036/R5, PIP-036/R6, PIP-036/R7, PIP-036/R8, PIP-036/S4, PIP-036/S5, PIP-036/S6, PIP-036/S12, PIP-036/S13, PIP-036/S15, PIP-036/S16, PIP-036/S17, PIP-036/S18, PIP-036/S19, PIP-037/S3]
questions:
  - id: Q1
    kind: blocker
    text: S6 and S12 require spec/config.json to add the protocol control globs listed in src/core/protocol-controls.json. The implementer brief reserves spec edits for the spec-writer.
    default: null
    cites: [PIP-036/S6, PIP-036/S12, PIP-036/R8]
    answer: "Owner decision: spec/config.json is a spec file here, so the spec-writer adds the 29 missing control paths (list in /Users/alexpavelm/dev/happyface/spec.worktrees/_stage-tasks/PROP-253-protocol-controls.json, the ones not yet covered) to the protocol check entry's protocolGlobs, and nothing else. It must NOT land on main alone: tests/models/protocol-models.test.ts (PIP-036/S12) pins that list, so the tester updates that test in this ticket too (a coordinator landing that skipped this broke main briefly). Route: spec-writer (config) -> spec-review -> tester (runner patch, Q3, Q4, S12 pin) -> implementer (its stash)."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: The wrapper permits editing the governed runner, but the project's models/** test glob classifies models/run.ts and models/quint.ts as tester-owned under PIP-005/R1. Recording the runner changes needs a coordinator decision.
    default: null
    cites: [PIP-005/R1, PIP-036/R3, PIP-036/R7]
    answer: "Owner decision: under this project's config, models/run.ts and models/quint.ts sit under testGlobs (models/**), so the TESTER stage applies the implementer's runner changes, saved at /Users/alexpavelm/dev/happyface/spec.worktrees/_stage-tasks/PROP-253-runner.patch. PROP-257 will move the model runners to code ownership."
    raised_by: implementer
  - id: Q3
    kind: blocker
    text: tests/models/quint.test.ts still expects 4/5 checks and MISSING inv_holds after a violation. R3 requires the follow-up check, which completes the fifth result.
    default: null
    cites: [PIP-036/S4, PIP-036/S16, PIP-036/R3]
    answer: "Tester: update tests/models/quint.test.ts to the R3 follow-up check (fifth result completes)."
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: 'tests/cli/check-commands.test.ts changes the command on the ticket and expects that command on advance. Change the command at the base tip to test cache invalidation under S19. Its changes are kept in git stash "PROP-253 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [PIP-037/S3, PIP-036/S19]
    answer: "Tester: in tests/cli/check-commands.test.ts change the command at the base tip, not on the ticket, to test cache invalidation under S19."
    raised_by: implementer
  - id: Q5
    kind: blocker
    text: 'The runner and stage checks require src/core/protocol-controls.json and the CLI changes in the PROP-253 implementer stash. The controls import prevents direct runner tests, repository lint, and typecheck from completing in the tester checkout. Its changes are kept in git stash "PROP-253 tester: blocked"; the next tester stage gets them back.'
    default: null
    cites: [PIP-036/R8, PIP-036/S12, PIP-036/S13, PIP-036/S19]
    answer: "Owner decision: move the control list out of code into models/completeness/protocol-controls.json, which this project's testGlobs give to the tester and the existing protocolGlobs entry models/completeness/** already covers (no config change). Tester: create it there with the content of /Users/alexpavelm/dev/happyface/spec.worktrees/_stage-tasks/PROP-253-protocol-controls.json (drop the src/core/protocol-controls.json entry from the list itself), and point models/run.ts at './completeness/protocol-controls.json'. Lint and typecheck then pass on your tree. The implementer will point src/io/check-commands.ts at the same file and drop src/core/protocol-controls.json from its stash work. The stale src/core/protocol-controls.json glob in spec/config.json is harmless; keep the S12 pin as is."
    raised_by: tester
---
a newline inside a manifest's `known` text can forge a `SPEC_MODEL_FAILURES` evidence line that hides a tool error. Fix it. Bundle the other PROP-249 final-review items: add `models/completeness/*` to the control list, give a new invariant in an existing run its evidence, state the base-config rule in PIP-036/R4 and S5, and note the old-pinned-bundle upgrade. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)

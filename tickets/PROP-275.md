---
id: PROP-275
type: proposal
title: A model intent edit runs the intent guard at the stage and in CI, not only at final review
status: open
stage: null
touches: [PIP-036]
violates: []
depends_on: []
changed: [CLI-008/S16, INS-001, PIP-022/R1, PIP-022/S4, PIP-036, PIP-036/R2, PIP-036/R4, PIP-036/R5, PIP-036/R9, PIP-036/R10, PIP-036/S6, PIP-036/S22, PIP-036/S23, PIP-036/S24, PIP-036/S25, PIP-036/S26, WSP-011/R2, WSP-011/S1, format.Config, format.Config.checkCommands, format.ProtocolCheckCommand, format.ProtocolCheckCommand.protocolGlobs, format.ProtocolCheckCommand.stages]
questions:
  - id: Q1
    kind: blocker
    text: 'Bootstrap: PIP-036/R9 and the overview require this project to configure an intent entry, but the pinned CLI rejects stages intent (L001) until this ticket lands, and spec/config.json is spec-writer-owned. Defer adoption: spec-writer drops the this-project clause from the overview and R9 (adoption becomes a post-merge follow-up), tester drops tests/cli/intent-checks.test.ts:144. Code is done. Its changes are kept in git stash "PROP-275 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [PIP-036/R9]
    answer: "Defer this project's adoption to a post-merge follow-up (I122): drop the 'This project's stages check changes to model intent against the stage base.' sentence from PIP-036's overview and any this-project clause from R9; the tester then drops tests/cli/intent-checks.test.ts:144; the implementer's code stays as it is."
    raised_by: implementer
---
D15/I91: PROP-270 edited a TypeScript model invariant; stage checks run only protocol models (D6), so the unapproved weakening was found only by the final reviewer, and CI compares intent only against the previous commit (an archive tip vs its first parent misses the ticket merge). Specify: when *.invariants.ts, approvals or model manifests change, the stage check runs the intent guard alone (no Quint) against the stage base and refuses an unapproved weakening; CI compares intent against the previously pushed SHA.

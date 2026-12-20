---
id: PROP-289
type: proposal
title: Only a person can approve an agent's bypass
status: done
stage: null
touches: [INS-015]
violates: []
depends_on: []
changed: [CLI-001/S1, INS-015/R2, INS-015/R8, INS-015/R14, INS-015/S8, INS-015/S13, INS-015/S19, INS-015/S33, INS-016/S13, INS-016/S21, INS-025, INS-025/R1, INS-025/R2, INS-025/R3, INS-025/R4, INS-025/R5, INS-025/R6, INS-025/S1, INS-025/S2, INS-025/S3, INS-025/S4, INS-025/S5, INS-025/S6, INV-033, PIP-046/S19, TKT-012/R9, TKT-012/S13, TKT-012/S15]
questions: []
---
From I127 (PROP-267 review), approved by the person on 2026-12-20. INS-015/R8 lets an agent open a bypass with `--approved-by-person`, but that is a flag any agent can pass, so under the default policy the person's approval is self-asserted (trust gap on the main path; `enforce.bypass: person` already refuses every agent request but is opt-in). Make the approval something an agent cannot supply on its own: for example, in an agent context the bypass asks the person to confirm on an interactive terminal (TTY) not attached to the agent, or requires a one-use token the person creates outside the agent's reach (e.g. `spec bypass --approve` run by the person, writing an approval under the Git dir that the agent's request consumes). Keep: terminal requests without agent signals behave as today; `enforce.bypass: person` still refuses every agent request; the audit record still holds harness, approval and Git user; spec-init's person-approved bypass (R8) keeps working through the new approval. The spec-writer chooses the mechanism and states how an agent's failure to get approval is reported (what to tell the person to run).

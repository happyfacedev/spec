---
id: PROP-012
type: proposal
title: --update-roles names the command skills and gets its plural right; compile-roles removes a gone role's agent
status: done
stage: null
touches: [INS-005, INS-006]
violates: []
depends_on: []
changed: [INS-005/S1, INS-005/S2, INS-005/S3, INS-005/S4, INS-005/S5, INS-005/S6, INS-005/S7, INS-005/S8, INS-005/S9, INS-005/S10, INS-005/S11, INS-006/R2, INS-006/R4, INS-006/S8, INS-006/S14, INS-006/S15, INS-006/S19, install.CompileRoles, install.RoleUpdate, install.RoleUpdate.written]
questions:
  - id: Q1
    kind: blocker
    text: "install.RoleUpdate.written says 'each agent file that changed', but INS-005/S4 lists wrote .claude/agents/tester.md although that agent file is byte-identical. Suggested wording: 'the files written: the replaced prompts, then the agent file of each replaced prompt and each other agent file that changed. Empty without --yes.' Spec-writer must change the contract."
    default: null
    cites:
      - install.RoleUpdate.written
      - INS-005/S4
    answer: "Agreed: the contract is wrong, the code and S4 are right. Reword install.RoleUpdate.written as suggested: the files written, being the replaced prompts, then the agent file of each replaced prompt and each other agent file that changed; empty without --yes."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: The implementer's code already passes every test of the new scenarios; the tester check requires at least one to fail. Tests are correct and unchanged; skip this check on the rerun.
    default: null
    cites:
      - INS-005/S1
      - INS-005/S4
      - INS-006/S19
    answer: "Agreed: no test changes; the tests are right and the code already delivers them. Skip on to the implementer, who needs no change either, then the reviewer."
    raised_by: tester
---
Review 2026-10-29. INS-005#Q2: its messages name the command skills it also compares and replaces, not only "role prompts". Bug found in drafting: with one changed file it prints "1 role prompt differ."; it should agree in number ("1 role prompt differs.").

Absorbed from PROP-013 (same role-compiling code). Review 2026-10-29, INS-006#Q1: when a role file is gone from spec/roles/, compile-roles removes its .claude/agents/<role>.md and says so.

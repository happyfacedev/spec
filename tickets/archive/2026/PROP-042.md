---
id: PROP-042
type: proposal
title: The skill passes arguments with an apostrophe intact, and pipeline.Brief.query says what R4 says
status: done
stage: null
touches: [INS-012, PIP-015]
violates: []
depends_on: []
changed: [INS-001/S4, INS-001/S11, INS-005/R2, INS-005/S7, INS-005/S11, INS-005/S12, INS-012, INS-012/R1, INS-012/R3, INS-012/R4, INS-012/R5, INS-012/S1, INS-012/S2, INS-012/S4, INS-012/S5, INS-012/S9, INS-012/S11, INS-012/S12, INS-012/S13, INS-012/S14, INS-012/S15, INS-012/S16, INS-012/S17, PIP-012, PIP-015, PIP-015/R5, PIP-015/S2, PIP-015/S21, install.LoadSkill, install.RoleChange, install.RoleChange.role, install.UpdateRoles, pipeline.Brief, pipeline.Brief.query, pipeline.Brief.stdin]
questions:
  - id: Q1
    kind: blocker
    text: tests/cli/config-and-install.test.ts INS-001/S4 still expects the old injected command with '$0' '$1' --query; the spec now requires the quoted SPEC_ARGUMENTS here-document, and tests/cli/load-skill.test.ts already holds the new INS-001/S4. The old test must be removed or updated.
    default: null
    cites:
      - INS-001/S4
      - INS-012/R3
    answer: "Right: the old INS-001/S4 test in tests/cli/config-and-install.test.ts must go or match the new here-document form; tests/cli/load-skill.test.ts holds the new one. The tester fixes it after the spec-writer's change for Q2."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: 'tests/cli/update-roles.test.ts INS-005/S11 expects update-roles to change only the five command skills; INS-012/S14 requires it to replace <name>-spec/SKILL.md too, so it now also lists .claude/skills/other-spec/SKILL.md. INS-005/S7 and S11 need the follow-up the spec-writer noted. Its changes are kept in git stash "PROP-042 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites:
      - INS-005/S11
      - INS-005/S7
      - INS-012/S14
    answer: "Right: INS-005/S7 and S11 must say --update-roles also compares and replaces <name>-spec/SKILL.md, as INS-012/S14 requires. Back to the spec-writer for that, then the tester updates both stale tests."
    raised_by: implementer
  - id: Q3
    kind: blocker
    text: 'git stash "PROP-042 implementer: blocked" does not apply to ticket/PROP-042: it conflicts in .claude/skills/spec-spec/scripts/spec.cjs. A person must apply it by hand (git stash list names it), then answer to resume.'
    default: null
    cites: []
    answer: "Applied by hand: every stashed path except the generated bundle .claude/skills/spec-spec/scripts/spec.cjs, which main rebuilt and afterMerge rebuilds again on merge. Stash dropped. Resume."
    raised_by: implementer
---
Found by PROP-019's third review.

1. templates/SKILL.md and templates/commands/{bug,change,feature}.md wrap $ARGUMENTS in single quotes in the command they inject, so a question with an apostrophe ("what's a gate") breaks the shell command and the skill loads nothing. Pass the arguments so any text reaches spec brief unchanged, apostrophes and double quotes included, and installed skills get the fixed form on init and --update-roles.
2. The pipeline.Brief.query contract still says the query is searched when it names no role. Since PROP-019, R4 and S17-S20 say a lone unit, module, ticket or term given again as the query is shown. Make the contract say the same.

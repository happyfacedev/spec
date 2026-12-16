---
id: PROP-044
type: proposal
title: spec hook exits 1 when it finds no spec root, so a broken install does not block the session
status: done
stage: null
touches: [INS-007]
violates: []
depends_on: []
changed: [CLI-005, CLI-005/R1, CLI-005/S8, INS-007, INS-007/R1, INS-007/S6, INS-007/S7, INS-007/S8, INS-007/S9, INS-007/S10, cli.InvalidSkillPointer, install.Hook]
questions:
  - id: Q1
    kind: blocker
    text: 'The implementer stage ended with an invalid report: tests fail (exit 1): see the test output. Its changes are kept in git stash "PROP-044 implementer: blocked"; the next implementer stage gets them back. Answer to resume.'
    default: null
    cites: []
    answer: "Resume: the stage check ran the full suite and it failed, although your report said all tests pass. Find which test fails, and whether it fails every time or only under load."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: "check-report rejects result done on four unrelated L020 errors: PROP-023 history[5].findings and history[10].findings; PROP-042 history[7].findings and history[11].findings. Branch and base lint both fail. Resolve live-ticket schema compatibility outside this read-only review, then revalidate a done report."
    default: null
    cites:
      - PIP-004/R4
      - PIP-004/S14
    answer: "The L020 errors come from branch skew: PROP-040 (merged) added findings to history records, and this branch's schema predates it. Restarting the stage syncs the branch with main, which brings the new schema. Review again."
    raised_by: reviewer
---
Found by PROP-014's review. `spec hook <harness> <event>` refuses an absent or unavailable spec root before it reads the event, and exits 2 (src/cli/run.ts refuses the root first). Claude Code treats exit 2 from a hook as blocking, so a moved or deleted skill folder blocks every tool call the hook is attached to. A missing spec root is a misconfiguration like an unknown harness or event: `spec hook` exits 1 with its message there, so the session goes on. Exit 2 stays only for a deliberate block (INS-010).

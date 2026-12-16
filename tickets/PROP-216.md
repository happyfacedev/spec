---
id: PROP-216
type: proposal
title: Test the untested scenarios of LNT-015, LNT-011, LNT-002, LNT-013
status: done
stage: null
lane: tests
touches: [LNT-015, LNT-011, LNT-002, LNT-013]
violates: []
depends_on: []
changed: [LNT-002/S1, LNT-002/S2, LNT-002/S3, LNT-002/S4, LNT-002/S5, LNT-002/S6, LNT-002/S7, LNT-011/S1, LNT-011/S2, LNT-011/S3, LNT-011/S4, LNT-011/S5, LNT-011/S6, LNT-011/S7, LNT-013/S1, LNT-013/S2, LNT-013/S3, LNT-013/S4, LNT-013/S5, LNT-013/S6, LNT-015/S1, LNT-015/S2, LNT-015/S3, LNT-015/S4, LNT-015/S5, LNT-015/S6, LNT-015/S7]
questions:
  - id: Q1
    kind: blocker
    text: 'The full suite hit the 600-second limit twice without test results. Subsequent verification remained queued behind other tickets, so pass or fail evidence is unavailable. Its changes are kept in git stash "PROP-216 tester: blocked"; the next tester stage gets them back.'
    default: null
    cites: [LNT-002, LNT-011, LNT-013, LNT-015]
    answer: "Only machine load blocked it: eight tickets and a mutation run shared one machine, so test runs queued past the shell's 600-second limit. Keep the 27 tests. Verify the new test file first, then run the full suite through spec test as a background command with a long timeout (it can take 20 minutes or more while other tickets hold the turn), and record the result."
    raised_by: tester
---
spec gaps lists 27 scenarios of LNT-015, LNT-011, LNT-002, LNT-013 without a test: the behaviour is specified, but no test names them, so a change could pass unnoticed: LNT-002/S1, LNT-002/S2, LNT-002/S3, LNT-002/S4, LNT-002/S5, LNT-002/S6, LNT-002/S7, LNT-011/S1, LNT-011/S2, LNT-011/S3, LNT-011/S4, LNT-011/S5, LNT-011/S6, LNT-011/S7, LNT-013/S1, LNT-013/S2, LNT-013/S3, LNT-013/S4, LNT-013/S5, LNT-013/S6, LNT-015/S1, LNT-015/S2, LNT-015/S3, LNT-015/S4, LNT-015/S5, LNT-015/S6, LNT-015/S7. Add one test per scenario, named with its scenario ID, that checks exactly what the scenario's Then lines say. Change no rule or scenario text and no code; if a scenario and the code disagree, report it rather than editing either.

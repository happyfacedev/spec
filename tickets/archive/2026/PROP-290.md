---
id: PROP-290
type: proposal
title: History verification accepts attribution trailers beside the spec trailer
status: done
stage: null
touches: [INS-016, INS-015]
violates: []
depends_on: []
changed: [INS-015/R6, INS-015/R7, INS-015/S5, INS-015/S11, INS-015/S12, INS-016/R1, INS-016/R2, INS-016/R11, INS-016/R12, INS-016/R24, INS-016/S1, INS-016/S2, INS-016/S9, INS-016/S30, INS-016/S31, INS-016/S32, INS-016/S33, INS-022/R1, INS-022/S1, INS-026, INS-026/R1, INS-026/R2, INS-026/R3, INS-026/R4, INS-026/R5, INS-026/S1, INS-026/S2, INS-026/S3, INS-026/S4, INS-026/S5, INS-026/S6, INS-026/S7, PIP-020/R13, PIP-020/S20, WSP-011/R1, WSP-011/S27]
questions: []
---
From I136 and process review 2026-12-20-1. Agents such as Claude Code add a 'Co-Authored-By: ...' trailer to every commit by default. INS-016/R1 and R12 require a governed side commit to carry exactly the 'Spec-Ticket: <ID>' trailer, so `spec verify-history` refuses the ticket's merge, and recovery needs a history rewrite of the ticket branch (3 branches on 2026-12-19: BUG-014, PROP-191, PROP-283). Every Claude Code user will meet this on their first delegated commit, and it can leave a merge stuck. Change: a governed commit may carry attribution-only trailers (at least Co-Authored-By and Signed-off-by; the spec-writer decides whether to name a closed list or any trailer key outside spec's own) beside its single spec trailer; they confer no authority. Must still hold: exactly one spec trailer (Spec-Ticket or Spec-Bypass) per governed commit, two different spec trailers refused, a forged or duplicate spec trailer refused, and the commits spec itself writes keep exactly one trailer line (R12). The refusal message for a commit that does break the rule should name the offending trailer line.

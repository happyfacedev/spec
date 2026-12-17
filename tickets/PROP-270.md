---
id: PROP-270
type: proposal
title: A remote-tracking or tag baseBranch resolves for path evidence as it did before PROP-255
status: done
stage: null
touches: [PIP-045, PIP-031]
violates: []
depends_on: []
changed: [ADR-082, INS-001, INV-022, PIP-031/R1, PIP-031/S17, PIP-045/R1, PIP-045/R2, PIP-045/R3, PIP-045/S4, PIP-045/S5, PIP-045/S6, TKT-005/R8, TKT-005/S21, TKT-012/R5, TKT-012/R11, TKT-012/S3, TKT-012/S13, TKT-014/R2, TKT-014/S3, WSP-004/R1, WSP-004/R2, WSP-004/S19, WSP-004/S20, WSP-007/R6, WSP-007/S12, WSP-007/S30, format.Config, format.Config.baseBranch, tickets.NotOnBaseBranch]
questions: []
---
PROP-255 review finding: configuredBaseCommit (src/cli/overlap.ts) accepts only refs/heads/<base> or a refs/... name, while the earlier baseCommit, recordedScope and ticketGitState also resolve remote-tracking and tag names. A project whose format.Config.baseBranch is origin/main is now refused with 'base ref origin/main does not exist' for every file-changing start. Decide which base names are valid (local branch, remote-tracking branch, tag), resolve them the same way everywhere, and add a PIP-045/S4 case for a non-local base. Also state the minimum Git version: git show-ref --exists needs 2.43 and exits 129 on older Git, which today makes every absent ticket branch unavailable with a misleading message.

---
id: PROP-068
type: proposal
title: spec ticket combine commits under a spec-owned token so the enforcement hooks accept it
status: done
stage: null
touches: [TKT-012, INS-015]
violates: []
depends_on: []
changed: [INS-015, INS-015/R4, INS-015/R6, INS-015/S9, INS-015/S11, TKT-012, TKT-012/R5, TKT-012/S3, TKT-012/S10]
questions: []
---
Found while merging S3 (enforcement) with PROP-038 (ticket combine), a C1 neighbour pair. On the base branch, S3's hooks accept a spec-owned ticket commit only with a ticket token, and commitWithToken's ticket purpose allows exactly one staged ticket file. `spec ticket combine` commits INTO and every FROM file together with a plain git commit, so once the hooks are installed it is refused on the base branch. Give combine its own token purpose (the staged set must be exactly the named tickets' files), a `Spec-Ticket:` trailer naming INTO, and the history check's acceptance of it; test it with the real hooks installed.

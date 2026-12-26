---
id: PROP-312
type: proposal
title: A ticket can carry a change to spec's own machinery
status: open
stage: null
touches: [TKT-001]
violates: []
depends_on: []
changed: [INS-014/R10, INS-014/S27, INV-002, INV-003, PIP-005/R2, PIP-005/R10, PIP-005/S24, PIP-017/R21, PIP-017/S26, PIP-035, PIP-043/R1, PIP-043/S13, PIP-046, PIP-046/R5, PIP-046/S22, TKT-001/R4, TKT-001/R15, TKT-001/S35, TKT-001/S36, TKT-005, TKT-012, WSP-007, WSP-007/R7, WSP-007/S31, tickets.Ticket.touches, workspace.PersonNeeded]
questions: []
---
Seen on Clustr: every bypass so far was for spec's own machinery (spec/config.json, spec/roles/*, the pinned .spec/bin CLI after `spec upgrade`, a shipped skill), because a ticket must touch a product unit and these changes touch none. Bypasses then become routine, which defeats spec. Wanted: a ticket route for machinery-only changes (for example a task whose touches name the machinery it changes, recorded and reviewed like any task, landed by `spec merge`), so a bypass is left for bootstrapping or a broken spec only.

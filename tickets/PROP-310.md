---
id: PROP-310
type: proposal
title: Module IDs never reach a ticket's changed list by any path
status: open
stage: null
touches: [PIP-008, PIP-031]
violates: []
depends_on: []
changed: []
questions: []
---
Follow-ups from PROP-309's spec review. (1) PIP-008/R3's last sentence still adds other stages' reported units to changed, so a tester or implementer report that lists a module ID would write it and break the TKT-001/R6 ticket schema the same way; no scenario shows that path. (2) PROP-309 covers editing a module page; nothing shows a stage that adds or removes a module page being recorded. (3) PIP-031/R1 step 4 falls back to tickets.Ticket.changed when the recorded spec diff is unreadable; a module-only edit is no longer there, so PIP-031/S12's whole-module overlap cannot be rebuilt in that fallback. Smallest consistent rule wanted.

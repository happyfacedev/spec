---
id: PROP-199
type: proposal
title: "Follow-ups from the bookkeeping dead-ends ticket: chains with no destination, combine wording and exact corpus problems"
status: absorbed
absorbed_into: PROP-205
stage: null
touches: [TKT-012, PIP-004]
violates: []
depends_on: []
changed: []
questions: []
---
Follow-up to PROP-180 (reviewer findings, 2026-12-07). The owner is away; decisions are written here.

1. An absorbed-into chain with no valid destination (a target that is not a ticket, or a cycle) fails closed under the original ID; that is right and stays. State it in TKT-012/R4 with a scenario for both cases, and say that the walk ends. The guidance must not read 'nothing to clear': say to fix absorbed_into (lint reports it as L020). Code: src/core/gate.ts:74, 159, 197.
2. Combining with an already-closed absorber as FROM prints both 'PROP-201 is absorbed: only open tickets are combined' and 'PROP-201 has absorbed PROP-208: combine into PROP-201 instead'. Print only the first when the FROM is itself absorbed (src/core/ticket-combine.ts:45, 54).
3. tests/core/report-corpus.yaml:219 marks the PIP-004/S29 TASK-101 case allows_extra_problems: true. List the bug/task spec-mark refusal in its expect and drop the flag.
4. gateTicket defaults deps to null (src/core/gate.ts:64), so a single-hop absorbed ticket gated without deps reports no destination. Fall back to the ticket's own absorbed_into.
5. Drop TKT-012/S17's last line (L020 from a pinned CLI older than chains): it cannot be tested, and R10 already states it.

Must still hold: absorbers close; nothing is invented as a replacement destination.

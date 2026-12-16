---
id: PROP-104
type: proposal
title: A ticket held mid-pipeline keeps its place ahead of tickets started later
status: done
stage: null
touches: [TKT-011, CLI-007]
violates: []
depends_on: []
changed: [TKT-011, TKT-011/R5, TKT-011/R8, TKT-011/S11, TKT-011/S27, TKT-011/S28]
questions: []
---
Self-hosting finding P68. PROP-094 finished its spec stage, was held by a footprint overlap with PROP-092, and while it waited `spec next --start` started PROP-096 and later PROP-099, both of which also touched PIP-017 or PIP-021. The plan then put PROP-094 after both ('after PROP-096', 'after PROP-099'), so a ticket that had done work lost its place to newer ones and later needed a hand merge. `spec next --start` starts the whole safe wave and cannot start one named ticket, so the session could not keep the older ticket first. Fix: in the plan, a ticket that has recorded stages and is only held goes ahead of tickets with no recorded stage when they overlap; and/or let `spec next <ID> --start` start just that ticket.

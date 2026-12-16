---
id: PROP-169
type: proposal
title: "Follow-ups from the inline-code and ticket-close tickets: span wording, close refusals and lock waits"
status: absorbed
absorbed_into: PROP-205
stage: null
touches: [FMT-005, LNT-012, TKT-013, TKT-012]
violates: []
depends_on: []
changed: []
questions: []
---
Non-blocking follow-ups from the reviews of PROP-117 and PROP-139. The owner is away; decisions are written here.

PROP-117 (inline code spans):
- R8 says 'unlike CommonMark, a span does not cross a line', and its scope sentence follows the review.
- Add a scenario for a prose or directive line that crosses into a span.
- S11's step text adds alpha.WidgetMade.name in the two-backtick span.
- LNT-012/S4 adds the writes zero-cite wording.
- R8 and R9 say how a backslash before a quote outside a value is read.
- Add a lint warning for an ID hidden by a forgotten quote.

PROP-139 (ticket close):
- --resolved-by gets the same rollout sentence as TKT-001/R14: use it only once every pinned CLI knows it.
- S5 lists 'main', 'HEAD' and '--all' as refused.
- Cite TKT-013/S8, not TKT-009/S9.
- GateBlocker.id includes a commit ID.
- `spec ticket answer --back` refuses an absorbed or resolved ticket with '<ID> is closed'.
- Advance and start say plainly when a held start lock refuses them.
- The worktree removal waits are two separate 15-minute waits.
- The WorktreeBusy and CloseRefused contracts list the start-lock refusals.

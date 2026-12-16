---
id: PROP-079
type: proposal
title: Lint knows the tests and spec marks on recorded review findings
status: done
stage: null
touches: [TKT-001]
violates: []
depends_on: []
changed: [TKT-001/R13, TKT-001/S30]
questions: []
---
Found by PROP-063's reviewer. Review findings may carry `tests: true` or `spec: true` (PIP-004), and advance keeps them in the ticket's history. Lint then reports each one as an unknown key: L020 warning 'ticket has fields this spec does not know: history[n].findings[m].tests'. That accounts for most of the 16-19 L020 warnings on this repo, and the noise hides real ones. A recorded finding's `tests`, `spec` and `class` keys are known to the ticket schema, and lint reports none of them.

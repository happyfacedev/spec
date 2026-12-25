---
id: PROP-331
type: proposal
title: spec split leaves a spec that lints clean and cites the same rules
status: open
stage: null
touches: [FMT-005]
violates: []
depends_on: []
changed: []
questions: []
---
Found while splitting Clustr's SES-001 (sign-in rules R3 and R7 and five scenarios into a new feature). The result failed lint and changed what some steps cite. (1) A short cite that continues another feature's list, as in `(WSP-015 R1, R2)` and `(WSP-001 R1, R2)`, was rewritten to `SES-001/R2`, as if R2 were the source feature's own. If lint reads the R2 as WSP-015's, split must read it the same way. (2) Prose cites inside moved rules and scenarios were left as they were: "R3's notice", "reads as R3 says", "where R3 gives", "the PATH of R3" (a rule that moved, so now R1), and "what R4 puts" and "the notice of R2" (rules that stayed, so now SES-001 R4 and R2). They now point at the wrong rule or at none. Units that stayed behind kept bare R3 and R7 too, which resolve only through moved:. (3) The new feature had none of the invariants or ui entries its moved steps cite (INV-001, INV-004, UI-001), so lint failed with L008. The source feature also failed L008 because a contract (nodejs.Download) was now cited only in a Given. Proposal: split rewrites every cite that lint resolves, prose included, the same way lint resolves it; it carries over the invariants, ui and observes entries the moved units cite; and it ends by linting the two features, naming anything still broken.

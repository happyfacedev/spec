---
id: PROP-249
type: proposal
title: A tester's model fault inputs may fail before the fix, the way its tests do
status: absorbed
resolved_by: 65a642a881f610c50977071edb47d5f4961c312f
stage: null
touches: [PIP-006, PIP-036]
violates: []
depends_on: []
changed: []
questions: []
---
Twice on 2026-12-17 (PROP-241 and PROP-248) a tester wrote model fault inputs that the ticket's new invariant correctly flags on the pre-implementation code. The all-stage model guard (format.Config.checkCommands, PIP-006/R13) then refused the tester's done report, so each ticket needed a blocked stage, a person's answer, a patch file holding the fault inputs aside, and an extra tester round after the implementer to restore them: about an hour per ticket and a model that is weaker while the ticket is in flight. Test-first already expects the tester's new tests to fail before the code changes (PIP-006/R1 to R4). Treat model fault inputs the same way: at the tester stage, a model check failure is accepted when every failing case is a fault input or witness the branch added and every failing invariant cites a scenario or rule in the ticket's changed scope, and the report lists those cases as expected failures. From the implementer stage on, every model check must pass as today, so nothing reaches merge with a failing model.

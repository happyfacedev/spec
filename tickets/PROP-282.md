---
id: PROP-282
type: proposal
title: Every decision record is referenced by the units it shapes, and no active contract uses a deprecated one
status: open
stage: null
touches: [LNT-001]
violates: []
depends_on: []
changed: []
questions: []
---
Spec-only cleanup (D8). `spec lint` on main 09b5e6a3 gives 81 L012 warnings, one per ADR (ADR-003 to ADR-083): 'nothing references ADR-NNN'. No feature, rule or contract links any decision record, so an agent reading a unit never learns which decision shaped it. Also one L005: cli.ConfigWrite.value (spec/modules/cli/contracts.md:383) uses the deprecated format.ModelsConfig; point it to format.Config.delegation.

Spec-writer: for each ADR, add a reference from the units it shapes (the ADR's own text names them), using the reference form LNT-001/FMT-008 accept; deprecate the ADRs that later ADRs replaced (the bypass records ADR-003..012, 074, 075 are landing records: deprecate or reference them from INS-007 as lint allows). Fix the L005. Done when `spec lint` shows no L012 or L005 warning. No behaviour change; keep each feature under its line budget (several are at 95-100%: put references in front matter, not prose).

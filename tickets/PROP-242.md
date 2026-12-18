---
id: PROP-242
type: proposal
title: Decide where a launcher with the plugin marker ranks against the installed plugin registry
status: open
stage: null
touches: [INS-013]
violates: []
depends_on: []
changed: [INS-013/R3, INS-013/S38]
questions:
  - id: Q1
    kind: blocker
    text: Open ticket PROP-224 introduces the launcher-marker classification and INS-013/S36. That scenario is absent at base 6621eac8. Bring PROP-224’s spec into the base before adding the conflicting-source case to INS-013/R3.
    default: null
    cites: [INS-013/R3, install.Upgrade]
    answer: "PROP-224 has landed on main (dbf89db6): INS-013/S36, INS-007/R2 and INS-007/S14–S17 are now in the base. Sync with main and specify against them."
    raised_by: spec-writer
---
INS-013/R3 says the running launcher's folder comes last, after the plugin registry (installed_plugins.json). The code (src/cli/init.ts around 529-536) gives a launcher with the plugin manifest marker priority over the registry. PROP-224's spec-writer and spec review both found this and left the rule unchanged; INS-013/S36 holds under either order, so no test tells them apart. Decide which order is right (the launcher a person just ran, or the registry Claude Code maintains), state it in R3, add a scenario where the two disagree, and change whichever side is wrong.

---
id: PROP-242
type: proposal
title: Decide where a launcher with the plugin marker ranks against the installed plugin registry
status: open
stage: null
touches: [INS-013]
violates: []
depends_on: []
changed: []
questions: []
---
INS-013/R3 says the running launcher's folder comes last, after the plugin registry (installed_plugins.json). The code (src/cli/init.ts around 529-536) gives a launcher with the plugin manifest marker priority over the registry. PROP-224's spec-writer and spec review both found this and left the rule unchanged; INS-013/S36 holds under either order, so no test tells them apart. Decide which order is right (the launcher a person just ran, or the registry Claude Code maintains), state it in R3, add a scenario where the two disagree, and change whichever side is wrong.

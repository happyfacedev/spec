---
id: PROP-097
type: proposal
title: INS-010/S10 says init registers the after-edit hook in settings; the plugin's hooks.json does
status: done
stage: null
touches: [INS-010]
violates: []
depends_on: []
changed: [INS-010, INS-010/S1, INS-010/S2, INS-010/S3, INS-010/S4, INS-010/S5, INS-010/S6, INS-010/S7, INS-010/S8, INS-010/S9, INS-010/S11]
questions: []
---
Found by PROP-067's reviewer. INS-010/S10 expects `spec init` to put a PostToolUse group with matcher "Edit|Write|MultiEdit" into install.ClaudeSettings.hooks. That contradicts INS-003/S10 (tested, passing): init copies no plugin hooks into settings; the plugin's hooks.json (install.PluginPackage.hooks) registers after-edit on PostToolUse. INS-010/S10 has no test. Restate S10 against the plugin package's hooks (where the registration really lives) so it agrees with INS-003/S10, and give it a test.

---
id: PROP-312
type: proposal
title: A ticket can carry a change to spec's own machinery
status: open
stage: null
touches: [TKT-001]
violates: []
depends_on: []
changed: []
questions: []
---
Seen on Clustr: every bypass so far was for spec's own machinery (spec/config.json, spec/roles/*, the pinned .spec/bin CLI after `spec upgrade`, a shipped skill), because a ticket must touch a product unit and these changes touch none. Bypasses then become routine, which defeats spec. Wanted: a ticket route for machinery-only changes (for example a task whose touches name the machinery it changes, recorded and reviewed like any task, landed by `spec merge`), so a bypass is left for bootstrapping or a broken spec only.

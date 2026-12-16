---
id: PROP-041
type: proposal
title: orchestrate's waiting lines name the ticket they wait for, and its syntax lines show --depth
status: done
stage: null
touches: [WSP-008]
violates: []
depends_on: []
changed: [WSP-008, WSP-008/R3, WSP-008/S22, WSP-008/S23, WSP-008/S24, WSP-008/S25, workspace.Orchestrate]
questions: []
---
Follow-ups from PROP-027's review and self-hosting finding P15.

1. Since PROP-027, a ticket held back by a conflict is listed with the bare reason (for example "both change WSP-008") and no longer names the ticket it waits for. Name it again: "after PROP-123: both change WSP-008", as spec plan writes it.
2. The orchestrate syntax in the workspace module's description and in workspace.Orchestrate shows --max but not --depth. Make both match the usage text, which names --depth once PROP-007 lands.
3. skills/spec/SKILL.md describes orchestrate's output without the Not merged: section; add it.

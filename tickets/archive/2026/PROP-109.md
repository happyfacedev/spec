---
id: PROP-109
type: proposal
title: An approval's Follow-up findings do not trip the approval-gap check
status: done
stage: null
touches: [PIP-004]
violates: []
depends_on: []
changed: [PIP-004/R5, PIP-004/S18, PIP-004/S29]
questions: []
---
Self-hosting finding P79, decided by the person on 2026-11-01. PIP-004/R5 refuses an approving report whose summary or any finding contains a gap word (APPROVAL_GAP_WORDS: 'does not', "doesn't", 'not implemented', 'missing', 'TODO'). PROP-102's reviewer approved with a finding 'Follow-up: … this unusual DTD case does not block approval.', and advance refused it ('an approval names a gap'), costing an attempt. Findings whose text starts with 'Follow-up:' are optional by definition on an approve (the reviewer and spec-review prompts already use that prefix). Check the gap words only in the summary and in findings that are not Follow-up findings; keep the refusal for an approve whose summary or a non-follow-up finding names a gap.

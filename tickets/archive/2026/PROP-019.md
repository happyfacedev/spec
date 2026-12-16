---
id: PROP-019
type: proposal
title: brief searches free text unless the first word is exactly a role
status: done
stage: null
touches: [PIP-015]
violates: []
depends_on: []
changed: [PIP-015, PIP-015/R4, PIP-015/S1, PIP-015/S2, PIP-015/S3, PIP-015/S4, PIP-015/S5, PIP-015/S6, PIP-015/S7, PIP-015/S8, PIP-015/S9, PIP-015/S10, PIP-015/S11, PIP-015/S12, PIP-015/S13, PIP-015/S14, PIP-015/S15, PIP-015/S16, PIP-015/S17, PIP-015/S18, PIP-015/S19, PIP-015/S20]
questions:
  - id: Q1
    kind: blocker
    text: "Unknown: is a query whose first word is a unit or module searched, as the PIP-015#Q1 answer says (search unless the first word is exactly a role name), or refused, as PIP-015/R4 says (neither exactly a role nor a unit)? The diff refuses it: on the real spec, 'tickets can be answered' prints 'Unknown role tickets.' and 'PIP-015/S6 what happens' prints 'Unknown role PIP-015/S6.'. The base code searched both, since its unit check ran only without a second argument. The spec-writer's default 'as today' holds only for a lone unit ID."
    default: null
    cites:
      - PIP-015
      - PIP-015/R4
      - PIP-015/S6
    answer: "Search it. With a query, only a first word that is exactly a role name is not searched; a unit, module, term or anything else as the first word starts a search. Exception (from review 2): when the query holds no word beyond the first argument itself, as the skill sends a lone ID (brief PIP-015/S3 --query PIP-015/S3), the unit or ticket is shown as stored, so S3 holds on the skill path. Add a scenario for a lone unit ID and a lone ticket ID passed this way."
    raised_by: reviewer
---
Review 2026-10-29. PIP-015#Q1: a query whose first word is only close to a role ("review fallback rules") is searched, not refused as a mistyped role. PIP-015#Q2: words of one or two letters are still dropped, but a query made only of them answers with no matches instead of "Unknown role".

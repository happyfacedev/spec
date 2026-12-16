---
id: PROP-031
type: proposal
title: Dispatch picks a model per ticket size and records each stage's duration and cost
status: done
stage: null
touches: [WSP-005, PIP-008, FMT-002, INS-001]
violates: []
depends_on: []
changed: [FMT-002, FMT-002/R6, FMT-002/S15, PIP-008, PIP-008/R8, PIP-008/S1, PIP-008/S20, WSP-005, WSP-005/R9, WSP-005/S28, WSP-005/S29, format.Config, format.Config.models, format.ModelsConfig, format.ModelsConfig.large, format.ModelsConfig.small, format.ModelsConfig.threshold, pipeline.AdvanceTicket, pipeline.AdvanceTicket.transcript, pipeline.StageRecord, pipeline.StageRecord.cost_usd, pipeline.StageRecord.duration_s, pipeline.StageRecord.model]
questions:
  - id: Q1
    kind: preference
    text: "Which number decides a ticket's size: scenarios its impact reaches, or units it must change?"
    default: scenarios its impact reaches
    cites: []
    answer: null
    raised_by: null
  - id: Q2
    kind: blocker
    text: "PIP-008/S20 test makes a refusal with an untracked notes.txt, which no check refuses for an implementer, so exit is 0 not 1; the refused-report case cannot pass. Work is in git stash 'PROP-031 implementer: blocked'."
    default: null
    cites:
      - PIP-008/S20
      - PIP-008/R8
    answer: "Tester: the PIP-008/S20 setup must make a report that a check really refuses for an implementer (for example a done report while a test fails), not an untracked notes.txt."
    raised_by: implementer
  - id: Q3
    kind: blocker
    text: "PIP-008/S1 test uses toEqual on the history entry without duration_s, but R8 says every stage records duration_s; S1 or its test must allow the extra key. Work is in git stash 'PROP-031 implementer: blocked'."
    default: null
    cites:
      - PIP-008/S1
      - PIP-008/R8
    answer: "Tester: R8 adds duration_s to every recorded stage, so PIP-008/S1's test must allow it (match the entry's other keys, or include duration_s). The implementer's code stays stashed as 'PROP-031 implementer: blocked'."
    raised_by: implementer
---
Self-hosting findings P8 and P9. Optional config models: { small: <model>, large: <model>, threshold: <scenarios> }. Dispatch sets SPEC_MODEL for a ticket from the number of scenarios its impact reaches (at or below threshold is small), unless SPEC_MODEL is already set in the environment. Each recorded stage in the ticket history gains duration_s, and model and cost_usd when the harness reports them (claude -p --output-format json), so a person can compare models per stage.

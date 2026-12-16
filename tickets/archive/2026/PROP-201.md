---
id: PROP-201
type: proposal
title: "Role guidance: unstated fail-safe edges are follow-ups, spec stages never run the suite, prefer new contract members"
status: absorbed
absorbed_into: PROP-192
stage: null
touches: [PIP-004, PIP-019, INS-001]
violates: []
depends_on: []
changed: []
questions: []
---
Addendum to PROP-192 (2026-12-07, running spec on itself). The owner is away; decisions are written here.

1. Today the reviewer role makes any observable behaviour the spec does not state a spec: true finding, so every edge case of a small fix costs a full five-stage loop (PROP-189's reviewer flagged this). What I want: an unstated edge case is a follow-up by default when its behaviour fails safe and the implementer listed it under assumed. spec: true is for behaviour that is wrong, contradicts a rule, or is unsafe.
2. Spec-writers and spec reviewers ran the full test suite. That took the shared test turn for six minutes or more and delayed advances and merges, though spec stages need no tests. What I want: the spec-writer and spec-review prompts say never to run the test suite. `spec test` run in a worktree whose running stage is spec-writer or spec-review refuses with one line naming the stage, unless --force.
3. A small ergonomics ticket edited widely used contract members (cli.Options.root, cli.UsageError), and its advance added 18 features to its changed list. What I want: the spec-writer prompt says to prefer a new contract member, or a new contract, over editing a widely used one, and to check `spec impact` before committing a contract edit. check-report warns (no refusal) when a spec-writer's contract edits reach more than 10 features.

Must still hold: wrong or unsafe behaviour is still spec: true; `spec test` outside spec stages is unchanged.

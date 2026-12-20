---
id: PROP-192
type: proposal
title: A rule the implementer adds that the spec does not state is listed as an assumption, so review sees it as spec text
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-004, PIP-019, INS-001]
violates: []
depends_on: []
changed: []
questions: []
---
Seen twice while running spec on itself (2026-12-06/07): PROP-176's implementer added a proof-matching rule and PROP-132's added an agent_id guard that no rule states. Each time the reviewer correctly raised spec: true, and the only routes were a full spec-writer → spec-review → tester → implementer → reviewer loop or an owner override plus a follow-up proposal. The owner is away; decisions are written here.

What I want:
1. The implementer prompt says: every refusal, guard, limit or fallback the code adds that no rule or scenario states is listed under assumed as { new: "<question>", value: "<the exact rule as one sentence>" }.
2. The reviewer brief shows the implementer's assumed items under a heading 'candidate spec text', and the reviewer prompt says: a finding that only asks to state a rule the code already enforces and the implementer listed is a follow-up (not spec: true), naming the assumption.
3. Merge does not wait on those follow-ups; `spec plan` lists the ticket's unstated assumptions after merge, so they can be filed as one follow-up proposal.

Must still hold: a rule that changes behaviour a scenario pins, or contradicts one, is still a spec: true finding; assumptions never widen what a scenario asserts.

From PROP-201: Role guidance: unstated fail-safe edges are follow-ups, spec stages never run the suite, prefer new contract members

Addendum to PROP-192 (2026-12-07, running spec on itself). The owner is away; decisions are written here.

1. Today the reviewer role makes any observable behaviour the spec does not state a spec: true finding, so every edge case of a small fix costs a full five-stage loop (PROP-189's reviewer flagged this). What I want: an unstated edge case is a follow-up by default when its behaviour fails safe and the implementer listed it under assumed. spec: true is for behaviour that is wrong, contradicts a rule, or is unsafe.
2. Spec-writers and spec reviewers ran the full test suite. That took the shared test turn for six minutes or more and delayed advances and merges, though spec stages need no tests. What I want: the spec-writer and spec-review prompts say never to run the test suite. `spec test` run in a worktree whose running stage is spec-writer or spec-review refuses with one line naming the stage, unless --force.
3. A small ergonomics ticket edited widely used contract members (cli.Options.root, cli.UsageError), and its advance added 18 features to its changed list. What I want: the spec-writer prompt says to prefer a new contract member, or a new contract, over editing a widely used one, and to check `spec impact` before committing a contract edit. check-report warns (no refusal) when a spec-writer's contract edits reach more than 10 features.

Must still hold: wrong or unsafe behaviour is still spec: true; `spec test` outside spec stages is unchanged.

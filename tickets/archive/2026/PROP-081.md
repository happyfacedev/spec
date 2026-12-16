---
id: PROP-081
type: proposal
title: Before its spec stage, a ticket's footprint is its touches, not a guess through widely read members
status: done
stage: null
touches: [PIP-011]
violates: []
depends_on: []
changed: [PIP-002, PIP-002/R2, PIP-002/S32, PIP-002/S33, PIP-007, PIP-007/R10, PIP-007/S22, TKT-011, TKT-011/R2, TKT-011/R9, TKT-011/R10, TKT-011/S1, TKT-011/S18, TKT-011/S22, TKT-011/S25, TKT-011/S26]
questions:
  - id: Q1
    kind: blocker
    text: "tests: true. TKT-011/S1, S18, S26 and tests/core/plan.test.ts (plus tests/core/__snapshots__/chat-mini.plan.txt) expect PROP-202 and PROP-205 in wave 3 after PROP-201 only, with BUG-301 and the three tasks in wave 1. R5 (earliest wave in which nothing the ticket conflicts with runs) cannot give that: with no widening, PROP-202 and PROP-205 conflict only with PROP-201, which is in wave 2, so they take wave 1, like TASK-101, which also conflicts only with PROP-201 and is expected in wave 1. The code gives now = BUG-301, PROP-202, PROP-205, TASK-101, TASK-102, TASK-103, and PROP-201 in wave 2 after six tickets. Either S1/S18/S26 and the snapshot are rederived from R5, or R5 states a rule that holds a proposal after the conflicting proposal ahead of it."
    default: null
    cites: [TKT-011/S1, TKT-011/S18, TKT-011/S26, TKT-011/R5, TKT-011/R9]
    answer: "Spec: the spec-writer rederives TKT-011/S1, S18, S26 from R5 by running the implementer's plan logic (stash 'PROP-081 implementer: blocked', or describe it): with no widening, PROP-202, PROP-205 and the tasks take wave 1 and PROP-201 wave 2. Then the tester updates the snapshot and Q3."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: "tests: true. TKT-011/S22 (tests/core/plan-scenarios.test.ts) cannot pass: (a) it expects now to be PROP-950, TASK-950, PROP-951, but now is sorted by wave and then ID (PROP-950, PROP-951, TASK-950); (b) with the spec-writer stage recorded and conversation.Message.content in changed, the gate gives PROP-950 a scope_gap (CNV-001 writes conversation.Message.content: add it to touches), so PROP-950 goes under Needs a person and is in neither now nor later, and its reach is never compared. The data needs CNV-001 in scope, or the gate must not apply here."
    default: null
    cites: [TKT-011/S22, TKT-011/R9]
    answer: "Spec: the spec-writer fixes TKT-011/S22's data (CNV-001 in scope or no scope gap) and its expected now order (wave, then ID)."
    raised_by: implementer
  - id: Q3
    kind: blocker
    text: "tests: true. PIP-007/S22 (tests/cli/report-number-collision.test.ts) never records PROP-202's spec stage: scene() does text.replace('history: []\\n', ...) but fixtures/chat-mini/tickets/PROP-202.md has no `history:` line, so the replace does nothing and PROP-202 has no history. The same test with the history inserted before `questions:` passes against this code (all six cases, including the unrecorded and merged ones). Its changes are kept in git stash \"PROP-081 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [PIP-007/S22, PIP-007/R10]
    answer: "Tests: the tester inserts PROP-202's history so its spec stage is recorded (the fixture has no history: line)."
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: 'git stash "PROP-081 implementer: blocked" does not apply to ticket/PROP-081: it conflicts in .spec/bin/spec.cjs. A person must apply it by hand (git stash list names it), then answer to resume.'
    default: null
    cites: []
    answer: "Restored by hand: the stash now holds only the six source files; the pinned bundle is rebuilt after it applies."
    raised_by: implementer
  - id: Q5
    kind: blocker
    text: "tests: true. TKT-011/S1 (tests/core/plan-scenarios.test.ts) and the plan.test.ts 'the fixture' test compare spec plan's output with tests/core/__snapshots__/chat-mini.plan.txt, which now ends after the last line with one newline. renderPlan has always ended with a blank line (output ends '\\n\\n'; src/core/plan.ts renderPlan is the same as on main, and main's snapshot ended '\\n\\n'), and the S1 block in the spec shows that blank line before its closing fence. The tester dropped the blank line from the snapshot; restore it. Everything else in the output matches."
    default: null
    cites: [TKT-011/S1]
    answer: "Yes: the tester restores the snapshot's trailing blank line."
    raised_by: implementer
  - id: Q6
    kind: blocker
    text: "tests: true. TKT-011/S22 (tests/core/plan-scenarios.test.ts line 293): after PROP-950's spec stage is recorded with conversation.Message.content in changed, the gate gives PROP-950 scope_gap 'CNV-002 writes conversation.Message.content: add it to touches', because in the fixture CNV-002 writes that member (it does not read it, as the scenario's Given says). PROP-950 then goes under Needs a person: now is PROP-951, TASK-950, later is empty. The code is right: the gate's scope-gap rule is unchanged and PROP-950 touches CNV-001 and CNV-003 only. Adding CNV-002 to PROP-950's touches would make PROP-951 (touches CNV-002) conflict with it by R3 before the spec stage, so the scenario's 'now' of all three before the stage would fail. S22 needs data where the feature PROP-951 touches only reads the changed member, or a member no other feature writes. Its changes are kept in git stash \"PROP-081 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [TKT-011/S22, TKT-011/R9]
    answer: "Yes: the tester builds S22's data so CNV-002 only reads conversation.Message.content, as the scenario's Given says."
    raised_by: implementer
  - id: Q7
    kind: blocker
    text: "tests: true. TKT-011/S22 (tests/core/plan-scenarios.test.ts:300): after PROP-950's spec stage, the plan puts PROP-950 under blocked with 'scope_gap PRV-001: PRV-001 writes conversation.Message.content: add it to touches'. The test overrides CNV-002 to only read the member, but in chat-mini PRV-001 writes it too. Make PRV-001 only read conversation.Message.content in the test's spec as well, or otherwise leave CNV-001 as the only writer outside PROP-950's touches, so the gate finds no scope gap. Its changes are kept in git stash \"PROP-081 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [TKT-011/S22]
    answer: "Yes: the tester makes PRV-001 only read conversation.Message.content in the S22 test spec."
    raised_by: implementer
---
Measured on this repo (SELF-HOSTING P36, P51). Before a ticket's spec stage, `spec plan` and the start check guess its reach through every contract member its touched features read. tickets.Ticket.status, format.Config.generated, format.Config.baseBranch and pipeline.StageRecord are read almost everywhere, so nearly every pair of tickets 'may reach' each other. On 2026-10-31 such guesses held PROP-064 (mid-pipeline) behind PROP-071, which started after it. They held PROP-068, PROP-076, PROP-078, PROP-079 and PROP-080 at various points, and they serialized the queue to one ticket at a time for hours, with no real conflict found afterwards. Collisions between scenario and rule numbers are what actually needs preventing, and two rules already cover them: 'both add to X' on the touched features, and L035 on merge. Change: until its spec stage is done, a ticket's footprint is the features in its `touches` (plus its depends_on). After the spec stage, it is the features its spec change actually changed, as today. A running ticket is never refused a later stage because of a ticket that started after it (P36).

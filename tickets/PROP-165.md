---
id: PROP-165
type: proposal
title: A reviewer's changes that ask for new tests go to the tester first, without using an implementer hand-off
status: absorbed
resolved_by: 00e06d518ee486c3292a1f9ddfcd376d6da98083
stage: null
touches: [PIP-001, PIP-008, PIP-021, PIP-014]
violates: []
depends_on: []
changed: []
questions: []
---
Seen on PROP-152 (2026-12-05). The reviewer asked for a code fix and a regression test. The ticket went to the implementer, who wrote both; recording refused because on a proposal the implementer changes code only. The implementer had to save its tests as a patch, revert them and hand off with tests: true, which used one of its two hand-offs for a test the reviewer had asked for. The owner is away; decisions are written here.

What I want: when a reviewer's changes verdict has any finding marked tests: true, the ticket goes to the tester first (as a done tester then routes to the implementer when tests fail), and that route does not count against the implementer's hand-off limit. A changes verdict with only code findings goes to the implementer as today. The reviewer prompt says to mark a finding tests: true when it asks for a new or changed test.

Must still hold: a proposal's tests are the tester's and code is the implementer's; the hand-off limit still bounds implementer-initiated hand-offs.

From PROP-196: A tests-only tester stage after an implementer block goes to the reviewer when the code is unchanged

Addendum to PROP-165 (2026-12-07). An implementer that blocks with only tests: true blockers goes to the tester, then back to the implementer. That implementer can only submit a no-op report, and it pays another full suite run. After an implementer's tests-only hand-off, the same tester stage goes straight to the reviewer. The owner is away; decisions are written here.

What I want: make the two routes agree. After a tester stage that follows an implementer stage, the next stage is the reviewer when all of these hold:
- the tester changed only tests/;
- the implementer's code is unchanged;
- the tester's run passed the full suite.

Must still hold: a proposal's tests are the tester's and code is the implementer's.

From PROP-202: A tester stage that documents every changed scenario goes straight to the reviewer, with no no-op implementer stage

Addendum to PROP-165 (2026-12-07, running spec on itself). In PROP-194 every changed scenario already held on the base. The tester listed all ten under documents, and the proof run on the base passed. The ticket still had to go through an implementer stage, which could only submit a no-op report and paid another full suite run: 337 s plus the wait for the test turn. The owner is away; decisions are written here.

What I want: when a done tester stage's documents cover every scenario in the ticket's changed list, and its proof run passed, the next stage is the reviewer. The reviewer brief says no implementer stage ran because every changed scenario was documented.

Must still hold: a ticket with any changed scenario that is not documented goes to the implementer as today.

From PROP-235: In the tests lane, a review finding about tests sends the ticket back to the tester and keeps the lane

PIP-021/R8 moves a light-lane ticket to the full lane when the reviewer marks a finding as tests. In the tests lane that adds an implementer stage with nothing to do: on 2026-12-16 PROP-216 went tester → reviewer (changes, tests) → tester → implementer (no change) → reviewer. Want: in the tests lane a tests-marked finding (no spec finding) goes back to the tester and the ticket stays in the tests lane; a spec finding still leaves the lane. Docs and build lanes keep R8 as it is.

From PROP-238: A reviewer finding marked tests goes to the tester even when it cites a tester-documented scenario

Today PIP-001/R5 makes any finding that cites a scenario the tester documented a spec finding, whatever its marks, so it goes to the spec-writer; R6 sends a tests-marked finding to the tester only when none is a spec finding. Field repro (2026-12-07, PROP-193): a reviewer asked for changes with three tests-marked findings, one citing a documented scenario, and the ticket went to the spec-writer for a no-op stage and a spec-review round before the tester could fix the tests. Want: the documented-scenario route of R5 applies only to a finding with neither a spec nor a tests mark (as S36's When line already reads); a tests-marked finding on a documented scenario routes as any tests finding (R6), and a spec-marked one still goes to the spec-writer. Update R5, S36 and the stage-order model's intent checks that encode the current rule (models/pipeline/stage_order.invariants.ts 'documented citation beats tests mark', and the reviewRouting classification in stage_order.admission.invariants.ts). BUG-012 filed this as a bug, but R5 states today's behaviour, and the executable model held the code to it, so it is a rule change. BUG-012's tests and code change are kept on the branch archive/ticket-BUG-012-fix and in the stash "BUG-012 implementer: blocked" for reuse.

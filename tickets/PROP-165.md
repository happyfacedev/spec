---
id: PROP-165
type: proposal
title: A reviewer's changes that ask for new tests go to the tester first, without using an implementer hand-off
status: open
stage: null
touches: [PIP-001, PIP-008]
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

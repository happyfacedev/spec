---
id: PROP-202
type: proposal
title: A tester stage that documents every changed scenario goes straight to the reviewer, with no no-op implementer stage
status: absorbed
absorbed_into: PROP-165
stage: null
touches: [PIP-001, PIP-008]
violates: []
depends_on: []
changed: []
questions: []
---
Addendum to PROP-165 (2026-12-07, running spec on itself). In PROP-194 every changed scenario already held on the base. The tester listed all ten under documents, and the proof run on the base passed. The ticket still had to go through an implementer stage, which could only submit a no-op report and paid another full suite run: 337 s plus the wait for the test turn. The owner is away; decisions are written here.

What I want: when a done tester stage's documents cover every scenario in the ticket's changed list, and its proof run passed, the next stage is the reviewer. The reviewer brief says no implementer stage ran because every changed scenario was documented.

Must still hold: a ticket with any changed scenario that is not documented goes to the implementer as today.

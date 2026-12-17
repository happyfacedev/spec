---
id: PROP-226
type: proposal
title: Specify the problem kinds a stage check gives, the kept check result file and three check-message details
status: absorbed
resolved_by: f67d1ab26616558585a34a4f01f58dcd624adcd2
stage: null
touches: [PIP-004, PIP-006, PIP-007, PIP-037]
violates: []
depends_on: []
changed: []
questions: []
---
Specify behaviour the code already has and no rule states, so the spec is complete. Change no code. Each item below is current behaviour; write it as rules and scenarios in the owning feature (or a new feature where none fits), and keep each scenario true of today's code.

Feature PIP-037 (order and reuse stage checks):
- [K1] The problem kinds of a stage check (20 K1 names, `PROBLEM_CLASSES` in src/core/report.ts:188-215): `unreadable` (structural: the report cannot be read); `identity` (structural: role, ticket and the ticket's current stage); `cites` (structural: changed, blockers, findings and assumed name something that exists and is in scope); `verdictOwner` (structural: a verdict or findings on a role that sets none); `findingShape` (structural: a spec-review finding's cites and marks; a reviewer finding's spec and tests marks); `findingClass` (structural: a review finding without its class); `verdict` (structural: a review's verdict, its findings and the approval gap words); `fieldOwner` (structural: a checklist or mutations list on a role that gives none); `lint` (work; the code gives no description, read its check in src/core/report.ts); `paths` (work: changed paths against the role's ownership, including the tester's test files and stubs); `protected` (work; the code gives no description, read its check in src/core/report.ts); `stubs` (work; the code gives no description, read its check in src/core/report.ts); `specChange` (work: a spec change on a ticket that may not make one); `removal` (work; the code gives no description, read its check in src/core/report.ts); `ruleShown` (work; the code gives no description, read its check in src/core/report.ts); `ledger` (work: PIP-038: the report's changed list against the branch's edits); `takenNumbers` (work; the code gives no description, read its check in src/core/report.ts); `checkCommands` (work; the code gives no description, read its check in src/core/report.ts); `generated` (work; the code gives no description, read its check in src/core/report.ts); `proof` (work; the code gives no description, read its check in src/core/report.ts). Each problem a check finds carries one of these kinds and the class `structural` or `work`; PIP-037/R1 states the two classes and what a structural problem is in words, but names none of the kinds, and PIP-038 names only `ledger` and the neighbours kind. As far as the CLI's code goes, a kind is kept in the check's internal `found` list and is not printed by `check-report` or `ticket advance`; its only visible effect is whether the check stops before running commands. Specify, for each kind, which refusal texts it covers and its class. If kinds turn out not to be observable, report that as a finding instead of inventing a surface.
- [K1] `.git/spec/check-runs/<hash>.json` (src/io/check-command-store.ts:27): the file where a successful check command's result is kept. Its name is a hash of the spec root, the ticket and the command's slot; it holds finished, root, spec, ticket, slot, command, allStages, base, tree, excludedTickets and a hash of the effective config. PIP-037/R2 states when the result is reused but names neither the file nor what it holds.

Feature PIP-006 (test-first checks):
- [K3] Draft rule: Use “?” for an unknown exit status in the finished test failure diagnostic. Why no rule states it: The standard failure message includes the exit status, while the placeholder for a finished but unavailable exit status is not stated. Code: src/core/report.ts:667 (failedRunProblem). 1 mutant(s) survived or went uncovered here.

Feature PIP-007 (spec stage checks):
- [K3] Draft rule: Leave the suggested ID unset when a conflicting screen ID has no uppercase prefix followed by a dash and a decimal number. Why no rule states it: The collision path can receive a parsed screen with a malformed ID, and the next-number rule does not specify that case. Code: src/core/lint/base.ts:61 (nextFreeIds). 1 mutant(s) survived or went uncovered here.
- [K3] Draft rule: When computing the highest used number, ignore any ID that has no uppercase prefix followed by a dash and a decimal number. Why no rule states it: The next-number rule describes numbered IDs but does not state how to handle a parsed malformed ID across the compared trees. Code: src/core/lint/base.ts:53 (nextFreeIds). 1 mutant(s) survived or went uncovered here.

If an item turns out to be wrong behaviour rather than unstated behaviour, do not specify it: report it as a finding.

---
id: PROP-227
type: proposal
title: Specify stage-record wording, the transcript file and stash lock, test-report edge cases and brief rendering
status: absorbed
resolved_by: f67d1ab26616558585a34a4f01f58dcd624adcd2
stage: null
touches: [PIP-008, PIP-010, PIP-012, PIP-015, PIP-018]
violates: []
depends_on: []
changed: []
questions: []
---
Specify behaviour the code already has and no rule states, so the spec is complete. Change no code. Each item below is current behaviour; write it as rules and scenarios in the owning feature (or a new feature where none fits), and keep each scenario true of today's code.

Feature PIP-008 (record a stage):
- [K1] `.git/spec/stash.lock` (src/io/stash.ts:47): the lock held around the stash a blocked or closed stage makes and gives back, in the repository's common Git directory. A command that cannot take it waits, then fails with '<root> is not a git repository' outside a repository or 'another spec command (pid <n>) holds <path>; try again once it ends'. PIP-008/S21 and WSP-009 state the stash, not the lock.
- [K3] Draft rule: Trim leading and trailing whitespace from the one-line summary. Why no rule states it: PIP-008/R1 requires runs of whitespace to become one space but does not specify whether to remove a space at the edges. Code: src/core/advance.ts:72 (oneLine). 1 mutant(s) survived or went uncovered here.
- [K3] Draft rule: Trim the blocker text before the hand-off refusal note and append a period when the text ends with no sentence punctuation. Why no rule states it: The hand-off refusal note is required, but the punctuation and trimming immediately before it are not stated. Code: src/core/advance.ts:99 (planAdvance). 3 mutant(s) survived or went uncovered here.
- [K3] Draft rule: Trim the last blocker’s text before a stash note and append a period when that text ends with no sentence punctuation. Why no rule states it: The existing stash wording is described, but PIP-008 does not prescribe the punctuation and whitespace immediately before the note. Code: src/core/advance.ts:98 (planAdvance). 3 mutant(s) survived or went uncovered here.
- [K3] Draft rule: When recording an invalid stage, use <ID> <role>: invalid report as the ticket store update message. Why no rule states it: The invalid report plan’s empty subject triggers the ticket-store update’s default message. The spec states the visible refusal but does not state the message sent to the store. Code: src/core/advance.ts:147 (planInvalid). 1 mutant(s) survived or went uncovered here.

Feature PIP-018 (intake a report from the session):
- [K1] `.git/spec/reports/<ticket>.transcript` (src/io/report-store.ts:23, 24, 36): the file beside the stored report that holds the path of the role's transcript, so `ticket advance` can read the model and cost (PIP-025). PIP-018/R1 says a report is 'saved with its optional transcript'; the file's name, that saving a report without a transcript removes an earlier one, and that an empty content reads as none are not stated.

Feature PIP-010 (read test reports):
- [K3] Draft rule: Preserve an XML numeric reference as literal text if its value exceeds U+10FFFF. Why no rule states it: The spec states that JUnit character references decode but leaves the handling of out-of-range values unstated. Code: src/core/test-report.ts:163 (decode). 1 mutant(s) survived or went uncovered here.
- [K3] Draft rule: When a Dart testDone event has a valid test ID and no matching testStart, list the result with an empty name and no suite identity. Why no rule states it: The Dart stream rules pair testDone with testStart but leave unmatched completion events unspecified. Code: src/core/test-report.ts:215 (parseDartEvents). 2 mutant(s) survived or went uncovered here.
- [K3] Draft rule: When a Dart testStart event has a valid test ID and no string name, record an empty test name. Why no rule states it: A Dart test takes its name from testStart, but the spec gives no fallback for a missing or invalid name. Code: src/core/test-report.ts:199 (parseDartEvents). 2 mutant(s) survived or went uncovered here.

Feature PIP-012 (brief a role on a ticket):
- [K3] Draft rule: Cap demoted ATX headings at depth six, preserve setext headings, and trim the outer whitespace of quoted Markdown. Why no rule states it: The brief rule specifies the two-level offset but does not state the six-level cap or the treatment of setext headings and outer whitespace. Code: src/core/brief.ts:92 (demote); src/core/brief.ts:96 (demote). 2 mutant(s) survived or went uncovered here.
- [K3] Draft rule: Include a decision linked by an invariant whenever the brief quotes that invariant in full. Why no rule states it: The invariant quotation rule does not say whether a decision linked by that invariant goes in the Decisions group. Code: src/core/brief.ts:330 (scopeFor). 3 mutant(s) survived or went uncovered here.
- [K3] Draft rule: Include a module solely by its quoted contract only when the ticket names that contract in its scope. Why no rule states it: PIP-012/S13 includes a touched contract’s module but does not state whether modules reached only through quoted contracts are also included. Code: src/core/brief.ts:306 (scopeFor). 1 mutant(s) survived or went uncovered here.
- [K3] Draft rule: When a quoted contract member cannot be resolved, show its member heading followed by “(not defined)” under the contract head. Why no rule states it: The contract quotation rule describes existing members but does not state the rendering of an unresolved member. Code: src/core/brief.ts:766 (renderGroup). 1 mutant(s) survived or went uncovered here.
- [K3] Draft rule: When an in-scope contract cannot be resolved, show its ID under Contracts followed by “(not defined)”. Why no rule states it: The scope rule describes existing contracts, leaving the placeholder for a missing contract unstated. The scope rule describes existing contracts, leaving the rendering of a missing contract in an incomplete spec unstated. Code: src/core/brief.ts:753 (renderGroup); src/core/brief.ts:754 (renderGroup). 3 mutant(s) survived or went uncovered here.

Feature PIP-015 (brief entry points):
- [K3] Draft rule: When all words of a search query are two letters or fewer, show the original query in the Search heading. Why no rule states it: PIP-015/S14 states that a query made entirely of short words matches nothing but does not specify what query appears in its Search heading. Code: src/core/brief.ts:1118 (searchBrief). 2 mutant(s) survived or went uncovered here.

If an item turns out to be wrong behaviour rather than unstated behaviour, do not specify it: report it as a finding.

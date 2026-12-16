---
id: PROP-142
type: proposal
title: Role prompts state the rules that cost refusals in the field, and the tester-implementer round trip
status: done
stage: null
touches: [PIP-017, INS-005]
violates: []
depends_on: []
changed: [PIP-008/R15, PIP-008/S30, PIP-017/R17, PIP-017/S21, PIP-029, PIP-029/S1, PIP-029/S2, PIP-029/S3, PIP-029/S4, PIP-029/S5, PIP-029/S6, PIP-029/S7, PIP-029/S8, PIP-029/S9, PIP-029/S10]
questions: []
---
Field report from running the astro project through spec (notes items 16c, 26, 32). The owner is away; decisions are written here. Every lead brief in astro had to repeat these rules; the role prompts should carry them.

What I want in the shipped role prompts (roles/*.md) and therefore in every installed project after `spec init --update-roles`:
- tester and implementer: run the commands in `checkCommands` in `spec/config.json` (such as lint and typecheck) and check the files you changed before you report, since a stage check runs them;
- tester and implementer: `changed` holds unit IDs only (features, scenarios, contracts), never file paths;
- tester: name a mutation for every scenario in the ticket's changed list, including scenarios another role changed and you did not touch;
- tester: do not restructure a test file other tickets also edit (move a harness, rename shared helpers) inside a bug ticket; such restructuring is its own task, merged first;
- tester: after a hand-off, if the test is right and the code is wrong, leave the test failing, cite its scenario and report `result: done`; never bend a test to the code. A blocked report stops for a person; done with failing tests returns to the implementer without a report refusal. The implementer can hand off at most twice.
- tester: report blocked if you cannot judge which side is right or cannot write a bug's test without restructuring a shared test file; cite the ambiguous scenario or name the file in the blocker text so a person decides.
- spec-writer: write the smallest spec delta, adding no invariant, state, field or message unless a needed scenario requires it; list added scenarios that document existing behaviour under `documents` and units new on the branch under `changed`.
- every role: name only repository-shipped skills and tools; never read the operator's home or plugins outside the repository.
- tester and implementer: do not run package managers in worktrees whose dependencies are linked from the main checkout.
- shared report instructions: tester, implementer and reviewer run `spec check-report` at most once because recording checks again, including through the stop hook; only the spec-writer and spec review may repeat the check.

Whatever rule the prompts state must be one the CLI really applies; scenarios should check each prompt holds its rule (wording checks may follow the project's existing role-prompt tests). Keep the prompts short: one line per rule.

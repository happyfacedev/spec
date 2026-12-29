---
id: PIP-013
title: Keep each brief within its role's budget
module: pipeline
status: active
decisions: [ADR-019]
---
## Intent
A brief that grows with the spec stops being small. Each role has a token budget, and a brief over it drops detail in a fixed order until it fits, the neighbours' scenarios first. What a ticket's branch changed is what the work is about, as the CLI compares it (PIP-014/R1); a spec-writer's own `changed:` list is a claim and reads as no part of it. A ticket whose scope spans many features would still hand every stage the full text of all of them, so the scenarios and rules the ticket neither changed nor cites shrink to one line each, ID and title, feature by feature, then to a count; the contracts, invariants, decisions and the re-verify ring that only that context needed shrink with them, and so do the screens the work is not about. A role then reads the rest with `spec show <ID>`. What a role must have (the ticket and the ID and title of everything the branch changed) is never dropped, and a brief still over budget says so in its second line. The scenarios and rules the work is about stay whole for every role that reviews, tests or builds them, even when they alone are over the budget, since the role would fetch them anyway; only the spec-writer's brief may list them by title, last of all but the contracts. A project may set its own budgets. The reviewer's inline patches have a separate budget. The omitted-file listing counts toward the warning, but does not displace any other part of the brief.

## Behaviour
### S1: The default budgets
Given a config whose `budgets` holds no "brief.<role>" key
When pipeline.Brief runs
Then the budgets, in tokens of 4 characters rounded up, are (R1):
| role | budget |
| spec-writer | 10000 |
| implementer | 6000 |
| tester | 4000 |
| reviewer | 8000 |

### S2: A project's own budget
Given the config's `budgets` holds "brief.implementer": 2000
When `spec brief implementer TASK-101` runs through pipeline.Brief
Then the implementer's budget is 2000 tokens (R1)

### S3: Decisions lose their consequences before anything required
Given the full implementer brief for "TASK-101" holds "#### Consequences", and its budget is 20 tokens less than that brief's size
When `spec brief implementer TASK-101` runs through pipeline.Brief
Then the brief holds no "#### Consequences" and no "> Warning"
And it still holds "File: modules/providers/features/PRV-002-fall-back-on-rate-limit.md" (R2)
And every scenario of "PRV-001" and "PRV-002" is still quoted in full, with no "Listed by title to fit the budget" line (R2)

### S4: The order things are cut in
Given a brief over its budget
When pipeline.Brief shrinks it
Then it applies these cuts one at a time, in order, stopping as soon as it fits (R2):
| step | cut |
| 0 | the entire advisory "## IDs in flight" group, when present (PIP-035/R6) |
| 1 | each neighbour feature, from the last, is cut to one line (R4) |
| 2 | each module keeps only its first paragraph |
| 3 | each decision keeps its Decision and loses its Consequences |
| 4 | a contract no scenario step cites is listed by ID, unless the ticket cites it or its branch changed it (R5) |
| 5 | every feature after the first keeps only its scenarios and its kept rules (R5) |
| 6 | each feature in scope, from the first, lists every scenario and rule that is not kept by ID and title (R6) |
| 7 | each contract that no kept scenario or rule needs is listed by ID, then each screen that is not the brief's own (R11) is listed by ID and title (R6) |
| 8 | the implementer's merge failures are cut from the end, one entry at a time, keeping at least the first three (R3) |
| 9 | a kept scenario or rule that is not core, cited by the ticket's text alone, is listed by ID and title (R9) |
| 10 | the listing of the units that are not kept is one count line for each feature, and the contracts listed by ID that no cited or kept unit needs are one count line (R9) |
| 11 | invariants that no core unit cites and the ticket does not touch or violate, and every decision, are listed by title; the re-verify ring is one line with its count; answered questions in the ticket are one line each; the contracts only a kept unit needs are listed by ID (R9) |
| 12 | in the spec-writer's brief only, the core units of each feature after the first are listed by title, from the last feature (R9) |
| 13 | each contract that only a core unit's steps need, and the ticket does not touch or violate and its branch did not change, is listed by ID, one at a time in the group's order (R9) |
| 14 | every invariant is listed by ID and title, and every stage record in the ticket by one line (R9) |
| 15 | in the spec-writer's brief only, the core units of the first feature are listed by title (R9) |
| 16 | every contract is listed by ID (R9) |
But for a spec-writer brief that fits once the IDs-in-flight group is removed, its neighbours and every later group remain in full (R2, R4)

### S5: Still over budget after every cut
Given the implementer budget is 300 tokens
When `spec brief implementer TASK-101` runs through pipeline.Brief
Then the second line starts "> Warning: this brief is about " followed by the token count and " tokens, over the implementer budget of 300. Nothing required was dropped."
And the brief still holds the "ticket" fence and the line "- INV-002 API keys never appear in logs, exports or error messages" (R3, R9)
And each feature of "PRV-001" and "PRV-002" says how many scenarios and rules it does not list, with the line "run `spec show PRV-002`", since "TASK-101" names no scenario (R3, R9)
And no scenario is quoted, and only the first feature keeps its "File: " line

### S6: The reviewer warning counts listings, not inline patches
Given the reviewer's brief outside "## Diff" fits the base tip's "brief.reviewer" budget, but would exceed it with the omitted-file listing
And the checkout's own config sets a "brief.reviewer" budget below even the required text
And the ordinary patches alone exceed "brief.reviewer", the base format.Config.budgets sets "brief.reviewer.diff" below their size, and there are no generated changes
When pipeline.Brief runs for the reviewer
Then "## Diff" lists the ordinary changes whose patches do not fit, and the second-line warning counts the listing, without cutting text outside "## Diff" (R1, R2, R3, R7, PIP-016/R4)
But when only "brief.reviewer.diff" is raised to fit all ordinary patches, they are inline, the other groups are unchanged, and there is no warning (R2, R3, R7)
And when "brief.reviewer" is then lowered below the required text, the brief warns without cutting the inline patches (R2, R3)

### S7: Neighbours are cut first, each to a spec show line
Given the tester's brief for "PROP-201" holds "## Neighbours" with "CNV-001" and then "PRV-003", and its budget lies between the brief's size with "PRV-003" cut and its size with neither cut
When `spec brief tester PROP-201` runs through pipeline.Brief
Then "## Neighbours" still holds "### CNV-001: Send a message" with its scenarios, and in place of "PRV-003" the one line "Cut to fit the budget; run `spec show <ID>`: PRV-003" (R4)
And nothing else in the brief is cut, and it has no "> Warning" (R2)
And with a budget so small that every cut is made, every neighbour is in that line, and the warning still ends "Nothing required was dropped." (R3, R4)

### S8: The scenario a bug violates stays whole while the rest are listed by title
Given the tester's brief for "BUG-301", which violates "PRV-002/S3", and a tester budget below that brief's size after the first five cuts
When `spec brief tester BUG-301` runs through pipeline.Brief
Then "### PRV-002: Fall back when a provider rate-limits" still holds "##### S3: Fallback provider also rate-limits" with all its steps, and the rule "- R2: One fallback per reply. No chains.", which that scenario cites (R5)
And after them the feature holds the line "Listed by title to fit the budget; run `spec show <ID>` for the full text:" followed by "- PRV-002/S1 Fallback enabled", "- PRV-002/S2 Fallback disabled", "- PRV-002/S4 Fallback provider not enabled" and "- PRV-002/R1 The fallback is used only when it is enabled in this workspace (INV-001)" (R6)
And the brief holds no "##### S1: Fallback enabled", "##### S2: Fallback disabled" or "##### S4: Fallback provider not enabled" (R6)

### S9: Contracts follow the scenarios that stay
Given the tester's brief for "BUG-301" with a budget just below its size after the cuts of steps 1 to 8
When `spec brief tester BUG-301` runs through pipeline.Brief
Then "## Contracts" still quotes in full "providers.ProviderConfig", "providers.RateLimited" and "conversation.Message.meta", which "PRV-002/S3" names, and "conversation.DeliveryMeta" and "providers.ProviderId", which those use (R6)
And "providers.FallbackTriggered", which only "PRV-002/S1" names, is in the line "Listed by ID to fit the budget; run `spec show <ID>` for the full text:" (R6)
And "### INV-001: A conversation goes only to enabled providers" is still quoted in full (R3)

### S10: Features are listed by title one at a time, from the first
Given "TASK-101", which touches the features "PRV-001" and "PRV-002" and names none of their scenarios, and an implementer budget at least the brief's size with only "PRV-001" listed by title, and below its size after the first five cuts
When `spec brief implementer TASK-101` runs through pipeline.Brief
Then the scenarios of "PRV-001" are lines such as "- PRV-001/S1 Streams tokens", since a feature named whole keeps none of its scenarios (R5, R6)
And "PRV-002" still quotes "##### S4: Fallback provider not enabled" with its steps, and the brief has no "> Warning" (R2, R6)

### S11: What the ticket's branch changed is never dropped from any role's brief
Given the spec-writer of "PROP-201" added PRV-001/S4, titled "Streams from gemini", on its branch, and every role's budget is 1 token, including the base config's reviewer budget
And an ordinary code patch on that branch exceeds the reviewer's separate diff budget
When pipeline.Brief runs on "PROP-201" for the spec-writer, the spec review, the tester, the implementer and the reviewer
Then the spec-writer's "## Features in scope" holds the line "- PRV-001/S4 Streams from gemini", and the tester's, the implementer's and the reviewer's "## New in the spec" holds "- PRV-001/S4 Streams from gemini (added)" (R3, R9)
And the briefs of the spec review, the tester, the implementer and the reviewer still quote "##### S4: Streams from gemini" with its steps, and the spec-writer's does not (R3, R9)
And the spec review's "## Spec delta" is whole, and the reviewer's "## Diff" still lists the omitted code patch with its counts and command (R2, R7, PIP-016/R5)
And with a budget that holds the brief after the cut of step 11, each of the five briefs quotes "##### S4: Streams from gemini" with its steps, and none quotes "##### S1: Streams tokens" (R5, R6)
But when the project is not a git repository or the base branch cannot be found, nothing counts as changed (R5)
And with no base tip, the reviewer uses the 8,000-token default and quotes PRV-001/S4 in full, with no line for it by title (R7)
And the other roles still use the checkout's budgets and, with nothing changed, list PRV-001's scenarios and rules only as a count, with no full scenario (R1, R9)

### S12: The default inline diff budget
Given the base revision's format.Config.budgets has no "brief.reviewer.diff" key
And the reviewer has just one ordinary patch whose complete text is 90,000 characters
When pipeline.Brief runs for the reviewer
Then the patch is inline, at the default diff budget of 22,500 tokens (R7)
But when the complete patch is one character longer, the brief lists the changed path without its patch (R7, PIP-016/R4)

### S13: Merge failure entries are cut last
Given an implementer's brief with five merge failure entries and other optional groups
When pipeline.Brief shrinks it to a budget that fits four entries only after the other cuts
Then the first four entries remain inside "## Merge test failures" in report order, and a notice gives the omitted count and tells the implementer to run "spec show <ID>" for the full list (R2, R3)
And with a budget so small that all cuts are made, the first three entries and their data fence remain, and the brief warns that it is still over budget (R3)
But when the merge-failure group is absent, the brief gives no merge-failure notice or pointer (R2)

### S14: The branch's changes stand in for the ticket's own list
Given a proposal "PROP-296" that touches "PRV-001", whose `changed:` names "PRV-002/S1", and whose branch added "PRV-001/S4" and changed nothing else
When `spec brief tester PROP-296` runs through pipeline.Brief
Then "## Ticket" has no `changed:` line, and holds the line "# changed: 1 units, not listed; the branch's own delta is under "## New in the spec"" (R8, PIP-012/R13)
And "## Features in scope" holds "### PRV-001" and no "### PRV-002", which only the list named (R8)
But when the branch changed no spec unit, the ticket's `changed: [PRV-002/S1]` stays and "### PRV-002" is in scope (R8)
And a spec-writer's brief still holds the `changed:` list (R8)

### S15: What the ticket's text merely cites is listed before what the branch changed is cut
Given the implementer's brief for "PROP-295", a proposal that touches "PRV-001" and "PRV-002", whose body names "PRV-002/S1", and whose branch added "PRV-001/S4"
When pipeline.Brief shrinks it past the cuts of steps 1 to 8
Then at the first such budget "PRV-002/S1", which is kept but not core, is the line "- PRV-002/S1 Fallback enabled" and "##### S4: Streams from gemini" is whole (R9)
And at a lower budget "PRV-002" holds no line for its other scenarios and says "<n> more scenarios and rules are not listed to fit the budget; run `spec show PRV-002`" instead, and "##### S4: Streams from gemini" is still whole (R9)

### S16: What the ticket's text merely names is listed by ID or title
Given an implementer's brief for "PROP-294", a proposal that touches "PRV-001" and "PRV-002", whose branch added "PRV-001/S4" with a Then step that cites "INV-002", and whose ticket holds an answered question "Q1" and an open question "Q2"
When pipeline.Brief shrinks it by the cuts of step 11
Then "## Invariants" quotes "INV-002", which that core scenario cites, and holds "- INV-001 A conversation goes only to enabled providers" under "Also bind this work; listed by title, run `spec show <ID>` for the full text:" (R9)
And "## Decisions" lists each decision as "- <ID> <title>", and "Q1" is the one line "# Q1 answered: <the first sentence of its answer>" while "Q2" stays whole (R9)
And the spec-writer's "## Re-verify" is the one line "<n> features depend on what changes; run `spec impact PROP-294`" (R9)

### S17: What the branch changed stays whole for every role but the spec-writer
Given "PROP-293", a proposal that touches "PRV-001" and "PRV-002", whose branch added "PRV-001/S4" and "PRV-002/S5"
When pipeline.Brief runs for the spec review, the tester, the implementer and the reviewer, each with a budget smaller than those two scenarios alone
Then each brief quotes "PRV-001/S4" and "PRV-002/S5" with all their steps, and its second line is the warning of S5 (R3, R9)
And each quotes no contract: it lists by ID those the two scenarios need and gives only the count of the others (R9)
And each lists every invariant by ID and title, and every stage record in the ticket by one line, so all that can be cut is cut (R9)
But as the spec-writer's budget gets smaller past the cut of step 11, its brief first lists "PRV-002/S5" by ID and title, then stops quoting any contract, then lists every invariant by ID and title, and only then lists "PRV-001/S4" by ID and title (R9)

### S19: A contract the ticket touches is the last to be listed by ID
Given the implementer's brief for "PROP-290", a proposal that touches "PRV-001" and "providers.ProviderId", whose branch added "PRV-001/S4"
When pipeline.Brief shrinks it past the cut of step 11
Then step 13 lists "providers.ProviderConfig" by ID and still quotes "providers.ProviderId" in full (R9)
And step 16, the last cut, lists "providers.ProviderId" by ID too, while "PRV-001/S4" is still quoted with its steps (R3, R9)

### S18: A contract changed only through its members is quoted by those members
Given "PROP-292", a proposal that touches "CNV-003", and a branch that changed "providers.RateLimited.retryAfterMs" and, as its only other change, the contract "providers.RateLimited" through its members
When pipeline.Brief runs for the tester with the contracts whose only change is to their members
Then "## Contracts" holds "#### providers.RateLimited.retryAfterMs" under the head of "providers.RateLimited" and no "#### providers.RateLimited.providerId" (R10)
But without that mark the whole of "providers.RateLimited" is quoted (R10)

### S20: Screens give way before the ticket's own text
Given the implementer's brief for "PROP-289", a proposal that touches "PRV-002", which links "UI-001" to "UI-004", whose body names "PRV-002/S1" and "UI-001", and whose branch added "PRV-002/S5", which cites "UI-002", changed the copy of "UI-003" and changed only the layout of "UI-004"
When pipeline.Brief shrinks it past the contracts of step 7, one budget at a time
Then "UI-001" and then "UI-002" move from their full text to the lines "- UI-001 <title>" and "- UI-002 <title>" at the end of "## Screens" (R6, R11)
And at the first budget that lists both, "PRV-002/S1" and "PRV-002/S5" are still quoted with their steps, and so are every contract and invariant those two cite (R2, R6)
And with a budget of 1 token, "UI-003", "UI-004" and "PRV-002/S5" are still quoted in full (R3, R11)
And with a budget of 1 token, `spec brief implementer UI-001`, a brief for that screen, still quotes "UI-001" in full (R3, R11)
But a "PROP-289" brief that fits once the contracts of step 7 are listed still quotes "UI-001" and "UI-002" in full (R2)

### S21: Screens are whole when the ticket or a quoted unit needs them, else listed by title
Given a proposal that touches "PRV-002", whose body names "UI-003" and "UI-006", which no feature in scope links, and whose branch changed "UI-004"
And "PRV-002" lists "UI-001" to "UI-005" under `ui`, where a step of "PRV-002/S1" cites "UI-001", its rule "PRV-002/R1" cites "UI-002", and none of its scenarios and rules cites the other three
When pipeline.Brief runs for the spec-writer, the spec review, the implementer and the reviewer, each with a budget the brief fits
Then "## Screens" quotes "UI-001", "UI-002", "UI-003", "UI-004" and "UI-006" in full, each under "### <ID>: <title>" (R11)
And after them it holds the line "Listed by title; run `spec show <ID>` for the full text:" and under it only "- UI-005 <title>" (R11)
But when the brief lists "PRV-002/S1" and "PRV-002/R1" by title in step 6 and then fits its budget, "UI-001" and "UI-002" are lines of that list too, and "UI-003", "UI-004" and "UI-006" are still whole (R6, R11)

## Rules
- R4: Neighbours (PIP-012/R10) are optional: they count toward the size, are cut after the optional IDs-in-flight group, one feature at a time from the last, and the cut features are named in one line, "Cut to fit the budget; run `spec show <ID>`: <ID>, <ID>". So once a brief is over budget, a neighbour costs it its ID, and a brief that is over budget without them carries no neighbour scenario.
- R1: A brief's size is its length in characters divided by 4, rounded up. For roles other than the reviewer, "brief.<role>" comes from the checkout's own config, or the role's default applies. The reviewer's brief and diff budgets come from the selected base tip as R7 says.
- R2: An over-budget brief is cut only by the steps in S4, in order, skipping those that do not apply; a brief that fits after a cut is not cut further. Step 8 applies only when the implementer's "## Merge test failures" group is present (WSP-010/R4, PIP-012/R2); when it omits any entries, the brief shows how many and points to `spec show <ID>` for the full list. Neither the reviewer's "## Diff" nor the spec review's "## Spec delta" counts toward deciding those cuts or is cut by those steps. The reviewer warning counts the listing (R3); inline patches have their own limit (R7).
- R3: The ticket, the ID and title of every unit the ticket touches or violates or its branch changed (R9), the ID of every contract the ticket cites, its branch changed or a scenario or rule still quoted needs, the ID and title of every invariant that applies, the ID and title of every screen in "## Screens", the text of the brief's own screens (R11), and the first three merge failure entries in their data fence (all entries if fewer than three) are never cut. Neither is the text of a core scenario or rule (R9) in the brief of any role but the spec-writer: when those units alone are over the budget, they stay all the same and the brief warns. Steps 1 to 8 also keep every kept scenario and rule (R5) whole and the ID and title of every other scenario and rule in scope; steps 9 to 15 are the only ones that cut those, and the ticket's stage records, each as R9 says. A brief still over budget warns on its second line. Only after the cuts have been decided, calculate the reviewer warning's token count from the characters in the resulting brief before inserting the warning, excluding "## Diff" except for the rendered omitted-file listing, including its headings, truncation notice and full comparison command when present (PIP-016/R5). Round the combined count as in R1. The listing affects the warning only and never changes any cut (R2).
- R5: A scenario or rule is kept when the ticket file names its full ID ("<feature>/S<n>" or "<feature>/R<n>": in its touches, violates or changed, its body, a question or a history record); when the ticket's branch added, changed or reworded it against the merge base of HEAD and the config's `baseBranch`, as PIP-014/R1 compares them, whether or not the role's brief shows "## New in the spec"; or, for a rule, when a kept scenario cites it. A proposal whose branch changed at least one spec unit names them by that comparison, not by its `changed:` list (R8). A feature's ID alone keeps none of its scenarios or rules, and with no repository or no base branch nothing counts as changed. A brief for a unit keeps that unit when it is a scenario or a rule.
- R6: Step 6 takes the features in "## Features in scope" one at a time, in the order the group lists them. In each, every scenario and rule that is not kept loses its text and is listed after the feature's kept ones, under the line "Listed by title to fit the budget; run `spec show <ID>` for the full text:", as "- <feature>/S<n> <title>" for a scenario and "- <feature>/R<n> <its text up to the end of its first sentence>" for a rule; a feature with nothing to list is unchanged. Step 7 then lists, one at a time in the group's order, each quoted contract that no kept scenario or rule names, the ticket does not cite and the branch did not change, and that no such contract uses (PIP-012/R5): the contracts cut by step 4 or 7 are named in one line at the end of "## Contracts", "Listed by ID to fit the budget; run `spec show <ID>` for the full text: <ID>, <ID>". After those contracts, step 7 lists by ID and title, one at a time in the group's order, each screen still quoted in full that is not one of the brief's own, whoever names or cites it (R11).
- R7: The reviewer's "brief.reviewer" and "brief.reviewer.diff" come from format.Config.budgets at the selected base tip (PIP-016/R1), not from the ticket's config. Each absent or invalid value takes its own default: 8,000 and 22,500 tokens respectively; only positive whole numbers are valid. This fallback does not change lint. Measure the inline budget against the combined complete patch text, including patch headers and context, at four characters per token rounded up once; exclude Markdown framing, headings, the review instruction and listings. Only whole ordinary patches are left out to meet the inline budget (PIP-016/R4).

- R8: On a proposal whose branch added, changed, reworded or removed at least one spec unit, compared as PIP-014/R1 says, the features in scope are those owning its touches, violates and those units, in that order, and the scenarios, rules and contracts it cites (R5) are those of its touches, violates, body, questions and history records plus those units. The `changed:` list in the ticket and in each of its stage records is read for none of this: the list is the spec-writer's claim, and the branch is what changed. With no such change (no repository, no base branch, a bug or a task, or a branch that changed no unit), the list stands as PIP-012/R4 and R5 say.
- R9: A unit is core when the work is about it: a scenario or rule the branch added, changed or reworded, one the ticket's touches or violates name, the unit a unit brief is for, and a rule a core scenario cites. The steps after step 8 are these. Step 9 lists the kept scenarios and rules that are not core by ID and title. Step 10 turns the listing of each feature's other scenarios and rules into the line "<n> more scenarios and rules are not listed to fit the budget; run `spec show <feature>`", and the contracts listed by ID, except those the ticket cites, its branch changed or a kept unit still quoted needs, into "<n> more contracts that the features in scope cite are not listed to fit the budget; run `spec show <ID>` on a feature to see them." In the spec-writer's brief, which has no "## New in the spec", the core units keep their line (R3). Step 11 lists by ID and title the invariants that no core unit cites and that the ticket does not touch or violate, under "Also bind this work; listed by title, run `spec show <ID>` for the full text:", and every decision as "- <ID> <title>". It turns "## Re-verify" into one line with the number of features and the command `spec impact <ID>`, each answered question in the ticket's frontmatter into one line "# <Q> answered: <the first sentence of the answer, up to 160 characters>", an open question staying whole, and lists the contracts only a kept unit needs, not one the ticket touches or violates or the branch changed, by ID. Steps 12 and 15 apply to the spec-writer's brief only (R3). Step 12 lists the core units of one feature after the first by ID and title, the last feature first, so that the text of a feature's changed units goes together. Step 13 lists by ID, in place of their text, the contracts that only a core unit's steps need, one at a time in the group's order. Step 14 lists every invariant by ID and title, and every stage record in the ticket by one line, role, result and summary, in place of the latest record of each role as stored. Step 15 lists the core units of the first feature by ID and title. Step 16 lists the contracts left by ID.
- R10: A contract whose head (kind, status, summary and decisions) the branch left as it was while it added, changed or removed one of its members is quoted by those members under its contract's head, as PIP-012/R5 says for cited members, and not whole, unless the ticket touches it. Its own ID stays in "## New in the spec" with its title.
- R11: A brief's own screens are those the ticket touches or violates, those its branch added, changed or reworded, a change to the layout alone included, and the screen a unit brief is for. "## Screens" holds them, every screen the ticket names (as R5 reads the ticket), linked or not, and every screen the features in scope link. It quotes in full its own screens, those the ticket names, and those cited by a scenario or rule of a feature in scope that the brief quotes in full. Every other one is one line, "- <ID> <title>", under "Listed by title; run `spec show <ID>` for the full text:" at the end of the group, whatever the brief's size. A brief over its budget lists more of them, but never its own (R6).

## Out of scope
- Budgets on spec files themselves, the "size.<unit>" keys (lint)

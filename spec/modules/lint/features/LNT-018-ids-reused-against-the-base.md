---
id: LNT-018
title: Report IDs a branch reuses against its base (L035)
module: lint
status: active
writes: [lint.Report.findings]
invariants: [INV-001, INV-007]
---
## Intent
Parallel branches each take the "next free" number, so two of them can give one ID two meanings, and neither branch's own spec shows it: the plugin merge found FMT-002/S17, WSP-006/S29 and S30 and LNT-003/S18 and S19 added on two branches for different behaviour. Both `spec lint --base <ref>` and the default CI comparison (R4) compare the working-tree spec with the spec at the base tip and the merge base. An ID the merge base already had is one unit on both sides, so changing or renaming it is a change, which the spec stage checks govern (PIP-007). An ID the merge base lacks that both sides define differently is a reuse (L035). The same comparison reports a unit the branch dropped without retiring its number or keeping a tombstone. Each scenario starts from the base spec of LNT-001, committed on "main" in a Git repository, with the branch "ticket/TASK-001" made from it and checked out.

## Behaviour
### S1: A scenario number both sides added with different titles
Given "main" has since gained a scenario "S2" titled "Widget sold" in "ALP-001", and the working tree adds a scenario "S2" titled "Widget painted" to "ALP-001"
When the developer runs lint.Lint with lint.Lint.base "main"
Then lint.Report.findings is exactly: error "L035" at "modules/alpha/features/ALP-001-make-a-widget.md" on the line of the working tree's "S2" heading, id "ALP-001/S2" (INV-001, R1)
And its message is "ALP-001/S2 is ''Widget painted'' here and ''Widget sold'' on main, and each side added it after they parted"
And its fix is "IDs are never reused: give this one an ID that main does not have"
And cli.CommandResult.exitCode is 1
And lint.Lint with lint.Lint.ci and no lint.Lint.base, where the committed format.Config.baseBranch is "main", gives the same finding (R4)
But when the ticket has "main" recorded at first stage admission and that ref is subsequently deleted, lint.Lint with lint.Lint.ci and no lint.Lint.base exits 2 with "base ref main does not exist" on stderr and empty stdout (R4, PIP-045/R2)
And from the original setup, if the committed config at the resolved base lacks format.Config.formatVersion or sets it to 1, the default CI invocation exits 2 with the committed policy diagnostic on stderr and empty stdout (R4, PIP-046/R3)
But when the original spec changes are checked in a detached primary checkout with no recorded routing ref and no other lint errors, lint.Lint with lint.Lint.ci and no lint.Lint.base skips L035, reports any other lint findings and exits 0 (R4)

### S2: A rule number both sides added with different text
Given "main" has since gained the rule "R2: Every widget has a name" in "ALP-001", and the working tree adds "R2: A widget is red" to "ALP-001"
When the developer runs lint.Lint with lint.Lint.base "main"
Then lint.Report.findings is exactly: error "L035" at the line of the working tree's "R2", id "ALP-001/R2", message "ALP-001/R2 is ''A widget is red'' here and ''Every widget has a name'' on main, and each side added it after they parted" (INV-001, R1)
And when both sides added the contract "alpha.Gizmo" with different text, its message is "alpha.Gizmo is defined differently here and on main, and each side added it after they parted" (R1)

### S3: A renamed scenario is not a reused one
Given the working tree retitles "ALP-001/S1" to "A widget is made" and changes its steps, while "main" retitled it "Widget built"
And "main" has since gained "ALP-001/S2" titled "Widget sold", which the working tree does not have
And both sides added "ALP-001/S3" titled "Widget painted" with the same steps
When the developer runs lint.Lint with lint.Lint.base "main"
Then lint.Report.findings contains no "L035" (R2)

### S4: A scenario dropped without retiring its number
Given the working tree deletes "ALP-001/S1", which the merge base and "main" both have, and "ALP-001" has no "retired" list
When the developer runs lint.Lint with lint.Lint.base "main"
Then lint.Report.findings is exactly: error "L035" at "modules/alpha/features/ALP-001-make-a-widget.md" line 1, id "ALP-001/S1", message "ALP-001/S1 is on main but not here; add S1 to retired in ALP-001, so its number is never reused" (INV-001, R3)
And with "retired: [S1]" in the frontmatter of "ALP-001" there is no "L035"
And deleting the event "alpha.WidgetMade" instead gives the message "alpha.WidgetMade is on main but not here; keep it as a tombstone with status: removed" at "modules/alpha/contracts.md" (R3)

### S5: Nothing to compare with
Given the base spec of LNT-001 in a folder that is not a git repository
When the developer runs lint.Lint with lint.Lint.ci
Then lint.Report.findings contains no "L035" (R4)
And plain lint.Lint, without lint.Lint.ci or lint.Lint.base, contains no "L035" in a git repository either (R4)

### S6: A base that cannot be read is refused
Given the repository has no branch, tag or commit "nope"
When the developer runs lint.Lint with lint.Lint.base "nope"
Then cli.CommandResult.exitCode is 2 and cli.CommandResult.stdout is empty
And cli.CommandResult.stderr starts with "--base nope is not a commit in this repository" (R5)

### S7: A malformed screen ID collides with a scenario ID
Given the base adds scenario "LNT-018/S1" and the working tree uses the same ID in the frontmatter of "ui/UI-001-widget-card.md"
And the merge base has no unit with that ID
When lint.Lint runs with lint.Lint.base set to the base ref
Then lint.Report.findings includes an "L035" error at "ui/UI-001-widget-card.md" line 1, id "LNT-018/S1" (INV-001, R1)
And its message is "LNT-018/S1 is defined differently here and on <ref>, and each side added it after they parted", with "<ref>" replaced by the supplied ref

### S8: Only the children differ in independently added definitions
Given the base and the working tree each add feature "LNT-018" and contract "lint.Finding", absent from the merge base
And the feature definitions differ only in the title of "LNT-018/S1" and the text of "LNT-018/R1"
And the contract definitions differ only in the text of the member "lint.Finding.message"
When lint.Lint runs with lint.Lint.base set to the base ref
Then among those definitions lint.Report.findings contains an "L035" error at each differing scenario, rule and member, and no "L035" for "LNT-018" or "lint.Finding" (INV-001, R1, R6)

## Rules
- R1: A unit that the merge base of HEAD and the base lacks, while the base and the working tree both define it, is reused when the two differ. The comparison uses a scenario's title, a rule's text and any other unit's text as delimited by R6, ignoring whitespace. An L035 error points to the working tree's definition. It quotes both titles for two scenarios and both texts for two rules. A collision between different kinds, or between two units of any other kind, uses the generic different-definition message.
- R2: A unit the merge base already has is the same unit on both sides, however either side changed or renamed it, and a unit both sides added alike is one unit; neither is an L035.
- R3: A unit that the merge base and the base both have and the working tree does not is an L035 error unless its number is in its feature's `retired:` list (a scenario or rule); any other unit must stay as a tombstone. A scenario or rule is reported at line 1 of its feature's file, any other unit at line 1 of the file that held it.
- R4: With `--ci` and no explicit `--base`, resolve the base under PIP-046/R1 and PIP-045/R2 (PIP-046/S17). Skip the comparison outside Git and before the first commit. With no recorded routing ref, also skip it if the primary checkout is detached or has no committed config to supply the base. In these cases report only the other lint findings and exit 0 when none is an error (S1, LNT-003/S29, LNT-003/S30). Exit 2 with empty stdout and the applicable reason on stderr only if a recorded or configured base ref cannot be resolved, or a committed config needed for routing or policy is unreadable, lacks format.Config.formatVersion or has a version below 2 (PIP-046/R3). A detached CI checkout can supply its comparison commit with `--base` (R5). Lint without either option compares nothing.
- R5: A `--base` that git cannot resolve to a commit is refused with exit 2 before any finding is printed.
- R6: A feature comparison uses the text outside the Behaviour and Rules bodies, including the frontmatter. A contract comparison uses the text before its member sections. Each scenario, rule and member is compared under its own ID.

## Out of scope
- Lint rule codes, which are the CLI's own and not spec units: INV-007
- The same comparison for a finished spec stage: pipeline (PIP-007)
- An ID defined twice in one tree, or a retired number taken again: LNT-007

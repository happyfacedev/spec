---
id: LNT-008
title: Report links that do not resolve or do not fit (L004)
module: lint
status: active
writes: [lint.Report.findings]
questions:
  - id: Q1
    kind: preference
    text: "A screen link of the wrong kind gets the fix written for a feature (\"list alpha.Widget under writes, or under observes if the feature's code does not use it\"), but a screen has no writes or observes. Should a screen's fix point to shows instead?"
    default: Keep the feature's fix text, as now
    cites: [LNT-008/S11]
    answer: 'Decided in review (2026-10-29): point a screen''s fix at shows or calls.'
    raised_by: null
---
## Intent
Every link must reach a unit that exists, of a kind the link can take: a frontmatter link, a cite in a step or a rule, an invariant's Applies to line, a qualified name in a type, a screen's image. A feature's or a screen's contract link must also suit the contract's kind, and this product never provides or emits what an external module's other system does. L004 reports each one, with the closest existing ID when there is one. Each scenario starts from the base spec of LNT-001 and runs lint.Lint.

## Behaviour
### S1: A frontmatter link to an ID that does not exist
Given the base spec with "invariants: [INV-009]" on line 7 of "BET-001"
When lint.Lint runs
Then lint.Report.findings holds: error "L004" at "modules/beta/features/BET-001-order-a-widget.md" line 7, id "BET-001" (R1)
And its message is "BET-001 invariants INV-009, which does not exist"
And its fix is "did you mean INV-001? Otherwise define INV-009 first"

### S2: A step that cites a member that does not exist
Given the base spec with "And alpha.Widget.size is 2 and alpha.Widget.colour is red" on line 15 of "BET-001"
When lint.Lint runs
Then lint.Report.findings holds two "L004" errors at "modules/beta/features/BET-001-order-a-widget.md" line 15, one for the derived link and one for the cite (R1, R2):
| id | message | fix |
| "BET-001" | "BET-001 reads alpha.Widget.colour, which does not exist" | "did you mean alpha.Widget.name? Otherwise define alpha.Widget.colour first" |
| "BET-001/S1" | "BET-001/S1 cites alpha.Widget.colour, which does not exist" | "did you mean alpha.Widget.name? Otherwise define alpha.Widget.colour first" |

### S3: No ID close enough to suggest
Given the base spec with the heading of "INV-001" written "### INV-1 A widget always has a size"
When lint.Lint runs
Then lint.Report.findings holds: error "L004" at "modules/alpha/features/ALP-001-make-a-widget.md" line 7, id "ALP-001", message "ALP-001 invariants INV-001, which does not exist" (R1)
And its fix is "define INV-001 first, or remove the reference"
And it holds the same for the rule, id "ALP-001/R1" on line 23, message "ALP-001/R1 cites INV-001, which does not exist"

### S4: A link to a unit of the wrong kind
Given the base spec with "Applies to: ALP-001" on line 6 of "core/invariants.md"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L004" at "core/invariants.md" line 6, id "INV-001", message "INV-001 applies ALP-001, which is a feature", fix "applies points to contract or field IDs" (R1)

### S5: A provided contract that is not an operation
Given the base spec with "provides: [alpha.Widget]" on line 7 of "ALP-001"
When lint.Lint runs
Then lint.Report.findings holds: error "L004" at "modules/alpha/features/ALP-001-make-a-widget.md" line 7, id "ALP-001", message "ALP-001 provides alpha.Widget, which is an entity" (R1)
And its fix is "list alpha.Widget under writes, or under observes if the feature's code does not use it; provides takes operation contracts"

### S6: A written event
Given the base spec with "writes: [alpha.Widget, alpha.WidgetMade]" on line 6 of "ALP-001"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L004" at "modules/alpha/features/ALP-001-make-a-widget.md" line 6, id "ALP-001", message "ALP-001 writes alpha.WidgetMade, which is an event" (R1)
And its fix is "remove it from writes: a step that names it links it (consumed in a Given or When, emitted in a Then); list it under observes if the feature's code does not use it; writes takes entity or type contracts"

### S7: Providing an external module's operation
Given the base spec with "external: true" on module "beta", without "BET-001", with an operation "beta.Pay" in "modules/beta/contracts.md", and "ALP-001" providing "beta.Pay" on line 7 and invoking it in its When
When lint.Lint runs
Then lint.Report.findings holds: error "L004" at "modules/alpha/features/ALP-001-make-a-widget.md" line 7, id "ALP-001" (R1, R3)
And its message is "ALP-001 provides beta.Pay, which belongs to external module beta"
And its fix is "call it (calls); the other system provides it"

### S8: A type that names a contract that does not exist
Given the base spec with "Type: alpha.Label" on member "alpha.Widget.name", line 8 of "modules/alpha/contracts.md"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L004" at "modules/alpha/contracts.md" line 8, id "alpha.Widget.name", message "alpha.Widget.name uses alpha.Label, which does not exist" (R1)
And its fix is "define alpha.Label first, or remove the reference"

### S9: A screen image that does not exist
Given the base spec with "image: card.png" in the frontmatter of "UI-001" and no "ui/card.png"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L004" at "ui/UI-001-widget-card.md" line 1, id "UI-001", message "image card.png does not exist", fix "add the image at ui/card.png, or remove image:" (R1)

### S10: An Applies to member that does not exist
Given the base spec with "Applies to: alpha.Widget.weight" on line 6 of "core/invariants.md"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L004" at "core/invariants.md" line 6, id "INV-001", message "INV-001 applies alpha.Widget.weight, which does not exist" (R1)
And its fix is "did you mean alpha.Widget.size? Otherwise define alpha.Widget.weight first"

### S11: A screen link that does not suit the contract's kind
Given the base spec with "calls: [alpha.Widget]" on line 5 of the frontmatter of "UI-001"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L004" at "ui/UI-001-widget-card.md" line 5, id "UI-001", message "UI-001 calls alpha.Widget, which is an entity" (R1)
And its fix is "list alpha.Widget under shows; calls takes operation contracts" (R4)

### S12: Emitting an external module's event
Given the base spec with "external: true" on module "beta", without "BET-001", with an event "beta.Paid" in "modules/beta/contracts.md", and "ALP-001" naming it in "And beta.Paid is emitted" on line 21, after its Then
When lint.Lint runs
Then lint.Report.findings holds: error "L004" at "modules/alpha/features/ALP-001-make-a-widget.md" line 21, id "ALP-001" (R1, R3)
And its message is "ALP-001 emits beta.Paid, which belongs to external module beta"
And its fix is "consume it (consumes); the other system emits it"

### S13: A screen shows an operation
Given the base spec with the operation "alpha.MakeWidget" in "modules/alpha/contracts.md" and "shows: [alpha.MakeWidget]" on line 5 of the frontmatter of "UI-001"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L004" at "ui/UI-001-widget-card.md" line 5, id "UI-001", message "UI-001 shows alpha.MakeWidget, which is an operation" (R1)
And its fix is "list alpha.MakeWidget under calls; shows takes entity or type or event or error contracts" (R4)

### S14: Literal output is not an unresolved cite
Given the base spec with a step in "BET-001/S1" reading "And the command prints `alpha.Widget.colour`"
And it is followed by "And the command also prints:" with a fence tagged "output" holding the line "alpha.Widget.colour and INV-404"
And neither "alpha.Widget.colour" nor "INV-404" exists
When lint.Lint runs
Then lint.Report.findings is empty (R5)
And the same holds when the tag is "text" instead of "output"

### S15: A bare missing ID is still an error next to literal output
Given the spec of S14 with the additional line "And alpha.Widget.colour is the name `alpha.Widget.colour`" in the same scenario
When lint.Lint runs
Then lint.Report.findings has the two "L004" errors of S2 for "alpha.Widget.colour", both at that line instead of the literal occurrences (R1, R2, R5)
And cli.CommandResult.exitCode is 1
And the same holds when an unmatched double quote or an unmatched two-backtick delimiter precedes the bare ID on that line

### S16: Check an existing format 2 project for lost links
Given the base spec in a folder without Git history or a generated graph, with its existing format 2 config and these two new lines in "BET-001/S1", in order:
| step |
| "And the first field is `alpha.Widget.name`, near `alpha.Gadget`" |
| "And the other field is `alpha.Widget.size` beside alpha.Widget.size" |
And no other step in "BET-001" cites either member, and "alpha.Gadget" does not exist
When lint.Lint runs
Then lint.Report.findings is exactly the following two "L004" errors at the first of those lines in the feature's file (R1, R6):
| id | message | fix |
| "BET-001" | "BET-001 loses reads alpha.Widget.name under literal-data rules" | "write alpha.Widget.name outside literal data if the link is intended" |
| "BET-001/S1" | "BET-001/S1 loses cites alpha.Widget.name under literal-data rules" | "write alpha.Widget.name outside literal data if the link is intended" |
And cli.CommandResult.exitCode is 1

### S17: Lost-link errors include rule cites and links from step fences
Given the spec of S16 without either of its two added lines, with "alpha.Widget.name" appearing in "BET-001/S1" only inside a fenced "text" attachment to a step
And "ALP-001/R1" also mentions "alpha.Widget.name", but only inside a double-quoted value, and still cites its invariant outside that value
When lint.Lint runs
Then lint.Report.findings holds the two loss errors of S16 at the line naming the member inside the fence, plus one for the rule's lost cite on the rule's line (R1, R6)
And there is no such finding for the invariant the rule still cites
And the fence errors still hold with a tag of "output" in place of "text"
And the rule error still holds when the rule encloses the member in backticks instead of double quotes
But writing the member bare instead in the rule clears the rule's error without clearing the fence errors

### S18: Restoring the cite clears the loss without editing the example
Given the spec of S16 with "alpha.Widget.name" also written outside the code span in the first of its two added lines
When lint.Lint runs
Then lint.Report.findings is empty and cli.CommandResult.exitCode is 0 (R6)

### S19: Lint reports a lost link even when the link kind changes
Given the spec of "FMT-008/S17", where only a code span in a When and a bare cite in a Then mention "alpha.WidgetMade" in "BET-001"
When lint.Lint runs
Then lint.Report.findings is exactly one "L004" error on the When line with id "BET-001" and message "BET-001 loses consumes alpha.WidgetMade under literal-data rules" (R1, R6)
And it reports no lost cite because "BET-001/S1" still cites the event

### S20: Literal output does not satisfy a written link
Given the base spec where "BET-001" lists "writes: [beta.Order.total]" and its only step mention of that member is in inline code in its Then
And "ALP-001" provides a declared operation "alpha.MakeWidget" and observes "beta.Order", with both links in its frontmatter
And "ALP-001" mentions "alpha.MakeWidget" only in inline code in its When and mentions "beta.Order" only in inline code in its Given
When lint.Lint runs
Then lint.Report.findings includes these "L008" errors (R5):
| id | message |
| "BET-001" | "BET-001 writes beta.Order.total, but no Then step cites it" |
| "ALP-001" | "ALP-001 provides alpha.MakeWidget, but no When step cites it" |
| "ALP-001" | "beta.Order is in observes but no step cites it" |
And there is one "L004" lost-link error for each of the three lost scenario cites, but none for the frontmatter links, which are not lost (R6)

### S21: A later quote can close a value with a forgotten closing quote
Given the base spec with the line "And the message is ''first beside alpha.Widget.colour and the label is ''last''" in "BET-001/S1", where each pair of single quotes denotes a double quote
And "alpha.Widget.colour" does not exist
When lint.Lint runs
Then it gives no finding for "alpha.Widget.colour", which is between the first and second double quotes on that line (R5)
But it reports the two "L004" errors of S2 for "alpha.Widget.colour" if "And the label is ''last''" starts a new step line instead of sharing the first line (R2, R5)
And both outcomes still hold for the line "`And the message is "first \"item beside alpha.Widget.colour and the label is "last"`": one backslash escapes the double quote before "item", and the intended closing quote after "alpha.Widget.colour" is missing

### S22: A screen image path already starts with ui/
Given the base spec with "image: ui/card.png" in the frontmatter of "UI-001", an image at "ui/card.png" and no file at "ui/ui/card.png"
When lint.Lint runs
Then lint.Report.findings contains no "L004" for the screen image (R7)
And after removing "ui/card.png" and running lint.Lint again, lint.Report.findings contains an "L004" error at "ui/UI-001-widget-card.md" line 1, id "UI-001", message "image ui/card.png does not exist", fix "add the image at ui/card.png, or remove image:" (R7)

## Rules
- R1: Every L004 finding is an error
- R2: A step that cites a missing contract or member is reported twice: once for the link the step derives, once for the cite
- R3: A feature may not provide an external module's operation nor emit its events; it may emit its errors
- R4: A screen's fix names shows or calls, never writes, provides or observes, which a screen does not have
- R5: Lint does not look for unresolved cites inside literal data as defined by FMT-005/R8. It cannot tell that an author meant a quote to close earlier than the pairing rule closes it, and it reports no unresolved cite hidden in that value.
- R6: On a format 2 spec, ordinary lint reports one L004 error for each resolving link the old reading of the same authored spec would have found but the literal-data rule removes, identified by source, kind and target. The location is the first occurrence inside literal data that contributed to the lost link. An unmasked cite that preserves the same link prevents the error. The old reading is used only to find losses: it cannot create a current link, satisfy a written link or report old unresolved targets or prose warnings. The check needs neither Git history nor a generated graph.
- R7: For a screen image path that starts with `ui/`, lint uses the path as written from the spec root. If the image is missing, the L004 fix gives that same path.

## Out of scope
- Which link takes which contract kind: format

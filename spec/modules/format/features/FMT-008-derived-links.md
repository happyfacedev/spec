---
id: FMT-008
title: Derive links from feature steps and decision citations
module: format
status: active
decisions: [ADR-054, ADR-062, ADR-065]
writes: [format.Link]
invariants: [INV-026]
---
## Intent
A feature's steps already say what it uses: the CLI reads each contract a step names as a link, and its verb follows from the contract's kind and the step that names it. An active decision's `Explains:` line also links the units it explains. Literal data does not derive links. A feature's frontmatter lists only the three facts no step can state: what the feature's code changes (`writes`), the operations it implements (`provides`) and the contracts its tests touch while its code does not (`observes`).

## Behaviour
### S1: An entity or type named in a step is read
Given the feature "BET-001" lists only "writes: [beta.Order.total]" and has the step "And alpha.Widget.size is 2" after a Given
When `spec show "alpha.Widget.size"` runs
Then format.Link.kind from "BET-001" is "reads", listed as "- BET-001 reads — Order a widget" under "Used by:" (R1)

### S2: An event named in a Given is consumed
Given the feature "BET-001" has the step "Given alpha.WidgetMade was emitted for a widget"
When `spec show "alpha.WidgetMade"` runs
Then its "Used by:" list holds "- BET-001 consumes — Order a widget", a format.Link of kind "consumes" (R1)

### S3: An operation named in a step is called
Given the feature "BET-001" has the step "When the user orders it through alpha.MakeWidget" and does not provide it
When `spec show "alpha.MakeWidget"` runs
Then its "Used by:" list holds "- BET-001 calls — Order a widget", a format.Link of kind "calls" (R1)

### S4: An error named only in a Then is emitted
Given the feature "BET-001" has the step "Then ordering fails with alpha.TooSmall" and names it in no When
When `spec show "alpha.TooSmall"` runs
Then its "Used by:" list holds "- BET-001 emits — Order a widget", a format.Link of kind "emits" (R1)

### S5: An event named in a When and a Then is consumed
Given the feature "BET-001" names the event "alpha.WidgetMade" in a When step and in a Then step
When `spec show "alpha.WidgetMade"` runs
Then its "Used by:" list holds "- BET-001 consumes — Order a widget" (R1)
And no format.Link of kind "emits" from "BET-001" to it

### S6: An error named in a Given and a Then is emitted
Given the feature "BET-001" names the error "alpha.TooSmall" in a Given step and in a Then step, and in no When
When `spec show "alpha.TooSmall"` runs
Then its "Used by:" list holds "- BET-001 emits — Order a widget" (R1)

### S7: And and But take the keyword before them
Given the feature "BET-001" has a Then step followed by the step "And alpha.WidgetMade was emitted before", and names the event nowhere else
When `spec show "alpha.WidgetMade"` runs
Then its "Used by:" list holds "- BET-001 emits — Order a widget" (R2)

### S8: An internal double quote does not end a quoted value
Given the base spec with the line "And the export is" followed by a double-quoted value and then the bare text "beside alpha.Widget.size" in "BET-001/S1"
And the value is "listed ''alpha.Widget.name'' and beta.Order", with each inner double quote written as a backslash followed by a double quote
And no other step of "BET-001" names those three IDs
When `spec build` writes "_generated/graph.json"
Then format.Scenario.cites for that scenario contains "alpha.Widget.size", not "alpha.Widget.name" or "beta.Order" (R3)
And it derives a format.Link reading "alpha.Widget.size" but no read of "alpha.Widget.name" or "beta.Order"
And the result is the same when the inner double quotes in the value are written as two single quotes each
And it is also the same when two backslashes are inserted before the closing quote to end the value with a literal backslash; the closing quote still ends the value (FMT-005/R9)

### S9: A member named in a step is covered by a link to its contract
Given the feature "ALP-001" lists "writes: [alpha.Widget]" and a step names "alpha.Widget.size"
When `spec show "alpha.Widget.size"` runs
Then its "Used by:" list holds "- ALP-001 writes alpha.Widget — Make a widget" (R4)
And no format.Link of kind "reads" from "ALP-001" to it

### S10: A written contract named only in a Then is the write it checks
Given the feature "BET-001" lists "writes: [beta.Order.total]" and adds the step "And no other beta.Order is added" after its Then
When `spec show "beta.Order"` runs
Then its "Used by:" list holds only "- BET-001 writes beta.Order.total — Order a widget" (R5)

### S11: A written contract named in a Given is read as well
Given the feature "BET-001" lists "writes: [beta.Order.total]" and has the step "And beta.Order is empty" before its When
When `spec show "beta.Order"` runs
Then its "Used by:" list holds "- BET-001 reads — Order a widget" and "- BET-001 writes beta.Order.total — Order a widget" (R5)

### S12: Observes covers what the steps name
Given the feature "BET-001" lists "observes: [alpha.WidgetMade]" and has the step "Given alpha.WidgetMade was emitted for a widget"
When `spec show "alpha.WidgetMade"` runs
Then its "Used by:" list holds "- BET-001 observes — Order a widget" (R6)
And no format.Link of kind "consumes" from "BET-001" to it

### S13: An observed event checked in a Then is not emitted
Given the feature "BET-001" lists "observes: [alpha.WidgetMade]" and has the step "And alpha.WidgetMade was emitted before" after a Then
When `spec build` writes "_generated/graph.json"
Then its "edges" hold no format.Link of kind "emits" from "BET-001" (R6)

### S14: Provides covers the operation its When invokes
Given the feature "ALP-001" lists "provides: [alpha.MakeWidget]" and has the step "When the user makes a widget of size 2 through alpha.MakeWidget"
When `spec show "alpha.MakeWidget"` runs
Then its "Used by:" list holds "- ALP-001 provides — Make a widget" (R6)
And no format.Link of kind "calls" from "ALP-001" to it

### S15: A hand-written derived link is kept
Given the feature "BET-001" lists "reads: [alpha.Widget.size]" and "consumes: [alpha.WidgetMade]" beside "writes: [beta.Order.total]"
When `spec show "alpha.Widget.size"` runs
Then its "Used by:" list holds "- BET-001 reads — Order a widget" (R7)
And `spec show "alpha.WidgetMade"` lists "- BET-001 consumes — Order a widget"

### S16: Text and output fences preserve the block without adding links
Given the base spec with the step "And the exported record is:" appended to "BET-001/S1", with a fence tagged "output" immediately below it holding the line "alpha.Widget.size and alpha.WidgetMade"
And no other step of "BET-001" cites either ID
When `spec build` writes "_generated/graph.json"
Then format.Step.data preserves the fenced block
And format.Scenario.cites does not contain either ID for that scenario, and format.Link has no edge from the feature or scenario to either ID (R3) (INV-026)
And `spec show "alpha.Widget.size"` lists neither "BET-001" under "Used by:" nor "BET-001/S1" under "Cited by:"
And the same holds for a tilde fence or with the tag "text" in place of "output", separately or together

### S17: A literal occurrence does not change what a real cite means
Given the base spec where the When in "BET-001/S1" ends with the example "alpha.WidgetMade" in inline code
And only its Then names "alpha.WidgetMade" outside literal data
When `spec show "alpha.WidgetMade"` runs
Then the backlink from "BET-001" is a format.Link of kind "emits", not "consumes" (R1, R3) (INV-026)

### S18: An active decision links the contracts and invariants it explains
Given the base spec with the active event "beta.Refunded" and the active invariant "INV-099", which has a Shown by line
And no unit references either except the decision "ADR-099", titled "Record refunds", with "status: accepted" and the Context line "Explains: beta.Refunded, INV-099."
When `spec build` writes "_generated/graph.json"
Then its "edges" hold a format.Link of kind "cites" from "ADR-099" to each of "beta.Refunded" and "INV-099" (R8)
And `spec show "beta.Refunded"` and `spec show "INV-099"` each list "- ADR-099 — Record refunds" under "Cited by:"

### S19: A decision can explain a retirement without linking the retired unit
Given the spec of S18 with both "beta.Refunded" and "INV-099" set to removed
When `spec build` writes "_generated/graph.json" and `spec lint --format json` runs
Then the graph holds no format.Link of kind "cites" from "ADR-099" to either unit (R8)
And lint.Report.findings holds no "L005" for that decision (LNT-009/R1)
And the same holds when both units are deprecated instead, each with a same-kind active replacement (LNT-009/R2)

### S20: A literal Explains line is not a citation
Given the spec of S18 with its Explains line inside a fence tagged "text" in Context
When `spec build` writes "_generated/graph.json"
Then its "edges" hold no format.Link of kind "cites" from "ADR-099" to either ID on that line (R8) (INV-026)
And the same holds when the fence is tagged "output", or when the line is instead an inline code span or a double-quoted value

### S21: A prose mention is not a citation
Given the spec of S18 without the Explains line and with "Refunds are reported by beta.Refunded." in the Decision section
When `spec build` writes "_generated/graph.json" and `spec lint --format json` runs
Then the graph holds no format.Link from "ADR-099" to "beta.Refunded" (R8)
And lint.Report.findings has an "L012" warning for "beta.Refunded" that nothing references it (LNT-013/R2)

### S22: An unknown ID on an Explains line is reported
Given the spec of S18 with "beta.Missing" added to the Explains list and no contract by that ID
When `spec build` writes "_generated/graph.json" and `spec lint --format json` runs
Then the graph holds no format.Link from "ADR-099" to "beta.Missing" (R8)
And lint.Report.findings holds an "L026" warning for "ADR-099" on the Explains line with message "ADR-099 mentions beta.Missing, which does not exist" (LNT-017/R3)

### S23: A decision citing a member reaches its contract
Given the spec of S18 with a member "beta.Refunded.orderId" on the event and the Context line replaced by "Explains: beta.Refunded.orderId, UI-001, ADR-001."
When `spec build` writes "_generated/graph.json" and `spec lint --format json` runs
Then the graph holds a format.Link of kind "cites" from "ADR-099" to "beta.Refunded.orderId" and none from it to "beta.Refunded", "UI-001" or "ADR-001" (R8)
And lint.Report.findings has no "L012" warning for "beta.Refunded" (LNT-013/R2)

## Rules
- R1: A contract a step names, and no written link covers, is linked by its kind: an entity or type is read; an operation is called; an event or error is consumed when a When names it or only a Given does, and emitted otherwise.
- R2: And and But count as the Given, When or Then before them.
- R3: Literal data in steps and step attachments, as defined by FMT-005/R8, supplies neither cites nor inputs to derived links.
- R4: A link to a contract covers all its members, and a link to a member covers its contract.
- R5: A contract the feature writes and names only in Thens adds no other link; named in a Given or When too, it is also read.
- R6: Writes, provides and observes are written in the frontmatter, and cover the steps that name what they list.
- R7: Reads, calls, consumes and emits written by hand are kept as written; a written link wins over a derived one.
- R8: An active decision's `Explains:` line (FMT-010/R5) outside literal data as defined by FMT-005/R8 creates a `cites` link to each active contract, active invariant or active member of an active contract it lists. A link to a member reaches its contract (R4, LNT-013/R2). Removed or deprecated targets are not linked. Removed decisions and ordinary decision prose create no such links.

## Out of scope
- Deriving links to screens or decisions named on an `Explains:` line
- Which link a contract's kind allows, where a written link must be named, and the warning on a hand-written derived link: lint
- Module dependencies derived from these links: graph
- Impact through these links: graph

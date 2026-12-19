---
id: FMT-005
title: Write a feature as scenarios and rules
module: format
status: active
decisions: [ADR-061, ADR-062, ADR-065]
observes: [lint.Finding.file, lint.Finding.message]
provides: [format.Split]
invariants: [INV-001, INV-026]
retired: [S9]
---
## Intent
A feature file holds one behaviour of the product: frontmatter with its ID and the links no step can state, then its intent, its scenarios as Given/When/Then steps, the rules several scenarios show, and what it leaves out. Each scenario and rule gets its own ID inside the feature, and the CLI reads IDs outside literal data as cites.

## Behaviour
### S1: A scenario heading makes a scenario
Given the feature "ALP-001" has the heading "### S1: Widget made" under "## Behaviour"
When `spec build` writes "_generated/graph.json"
Then its "scenarios" hold format.Scenario.id "ALP-001/S1" with format.Scenario.title "Widget made" and feature "ALP-001" (R1)

### S2: The IDs a step writes are its cites
Given the scenario "ALP-001/S1" has the steps "Then alpha.Widget holds a widget of size 2" and "And UI-001 is shown"
When `spec build` writes "_generated/graph.json"
Then format.Scenario.cites of "ALP-001/S1" holds "alpha.Widget" and then "UI-001" (R2)

### S3: A table under a step is its data
Given the scenario "BET-001/S1" has the step "Then the order holds:" and under it the lines "| total |" and "| 20 |"
And the table's first line is "| beta.Order.total |" instead
When `spec build` writes "_generated/graph.json"
Then format.Scenario.cites of "BET-001/S1" holds "beta.Order.total" (R3)
And format.Step.data of that step is the two table lines

### S4: A fenced block under a step is its data
Given the scenario "ALP-001/S1" has the step "And the widget is announced with:" and under it a fenced json block holding the line `{ "name": "w1" }`
When `spec lint` runs
Then it reports no finding whose lint.Finding.file is the feature's file (R3)
And format.Step.data of that step is the fenced block

### S5: A heading inside a fenced block is not a scenario
Given the scenario "ALP-001/S1" has a step whose fenced block holds the line "### S2: Not a scenario"
When `spec build` writes "_generated/graph.json"
Then its "scenarios" hold "ALP-001/S1" and no "ALP-001/S2" (R6)

### S6: A rule line makes a rule
Given the feature "ALP-001" has the line "- R1: Every widget has a size (INV-001)" under "## Rules"
When `spec show "ALP-001/R1"` runs
Then the output is "modules/alpha/features/ALP-001-make-a-widget.md:23", a blank line, and "- R1: Every widget has a size (INV-001)" (R4)
And format.Rule.text is "Every widget has a size (INV-001)"

### S7: A rule cites only the IDs outside literal data
Given two copies of the base spec with a different replacement for the rule "ALP-001/R1" in each:
| rule |
| "- R1: The output is ''alpha.Widget.name''; every widget has a size (INV-001)" |
| "- R1: The output is `alpha.Widget.name`; every widget has a size (INV-001)" |
And the pair of single quotes on each side of the name in the first copy stands for double quotes
When `spec show` runs for "INV-001" and for "alpha.Widget.name" in each copy
Then the invariant's "Cited by:" list includes "ALP-001/R1" in both copies (R4, R8)
And the member's "Cited by:" list does not include "ALP-001/R1" in either copy

### S8: A step cites a rule short or in full
Given the scenario "ALP-001/S1" has the step "Then alpha.Widget holds a widget of size 2 (R1)"
When `spec show "ALP-001/R1"` runs
Then its "Cited by:" list holds "- ALP-001/S1 — Widget made" (R5)
And it holds the same line when the step ends "(ALP-001/R1)" instead

### S10: The frontmatter keys a feature may hold
Given the feature "ALP-001" sets format.Feature.id, format.Feature.title, format.Feature.module and format.Feature.status
And it sets format.Feature.writes, format.Feature.provides, format.Feature.observes, format.Feature.invariants, format.Feature.decisions, format.Feature.ui, format.Feature.retired, format.Feature.moved, format.Feature.superseded_by and format.Feature.questions
When `spec lint` runs and each value names a unit of the right kind
Then it reports no finding whose lint.Finding.file is the feature's file and whose lint.Finding.message starts "unknown field" (R7)

### S11: Literal spans in steps and tables do not interrupt the surrounding cites
Given the base spec with a step starting "And alpha.Widget.name is shown next to" in "BET-001/S1", followed on that line by a two-backtick code span whose text is "literal `alpha.WidgetMade` and ''alpha.Widget''"
And the step has a one-row table with the cells "''alpha.Widget.size''", "`alpha.Widget`" and "beta.Order.total", where the first cell is double-quoted
And no other step in that scenario cites those IDs
When `spec build` writes "_generated/graph.json"
Then format.Scenario.cites of "BET-001/S1" contains exactly "alpha.Widget.name" followed by "beta.Order.total" (R2, R3, R8) (INV-026)

### S12: Both spellings of an inner double quote keep IDs literal
Given two copies of the base spec where a step in "BET-001/S1" prints the double-quoted value "listed ''alpha.Widget.name''" and no other step in the scenario names that member
And each inner double quote is written as one backslash and one double quote in the first copy, and as two single quotes in the second
When `spec build` writes "_generated/graph.json" for each copy
Then format.Scenario.cites for "BET-001/S1" does not contain "alpha.Widget.name" in either copy (R8, R9)

### S13: An untagged block still cites a member
Given the feature "FMT-999" called "Probe format 2 citations" has scenario "FMT-999/S1" called "An untagged block cites a member"
And its Then is "Then the record is:" with an untagged fence immediately below that holds the line "format.Step.data"
When `spec show` runs for format.Step.data
Then its "Used by:" list holds "- FMT-999 reads — Probe format 2 citations" (R3)
And its "Cited by:" list holds "- FMT-999/S1 — An untagged block cites a member"

### S14: CommonMark code spans take precedence over quote pairing
Given the base spec with this line added to "BET-001/S1": "And the example is ''`x'' and alpha.Widget.name `alpha.Widget.size`"
And each pair of single quotes in that line stands for one double quote, and no other step of that scenario cites either member
When `spec build` writes "_generated/graph.json"
Then format.Scenario.cites for that scenario contains "alpha.Widget.size" and not "alpha.Widget.name" (R8)

### S15: A longer literal fence contains copied fence lines
Given the base spec with the step "And the copied output is:" in "BET-001/S1", followed by a fence opened with four backticks and tagged "text"
And the block contains a line of three backticks, a line of five tildes, and the line "And alpha.Widget.name is printed", in that order
And a line of five backticks closes the block, followed by the step "And alpha.Widget.size is checked"
And no other step of that scenario cites either member
When `spec build` writes "_generated/graph.json"
Then format.Scenario.cites for that scenario contains "alpha.Widget.size" and not "alpha.Widget.name" (R6, R8) (INV-026)
And the same holds with tilde and backtick characters interchanged and with either the "text" or the "output" tag

### S16: A stray backtick in one table row cannot hide the next row's cite
Given the format 2 base spec of LNT-001/S1 with the Then of "BET-001/S1" replaced by "Then the order has:"
And its attached table has the rows "| ``alpha.Gadget`` | stray ` |" and "| beta.Order.total ` |", in that order
And "alpha.Gadget" does not exist and no other step in "BET-001" cites "beta.Order.total"
When `spec build` writes "_generated/graph.json" and `spec lint` checks the same spec
Then format.Scenario.cites for "BET-001/S1" contains "beta.Order.total" but not "alpha.Gadget" (R3, R8)
And lint reports neither an unresolved-cite finding for "alpha.Gadget" nor an "L004" lost-link finding for "beta.Order.total" (LNT-008/R5, LNT-008/R6)

### S17: Split units in source-file order and update live cites
Given the base spec has FMT-prefixed IDs "FMT-001" through "FMT-015", and active feature "FMT-006" holds scenario "S4", then scenario "S2", then rules "R1" and "R5" in source-file order
And FMT-006/S4 cites FMT-006/R1 using short cite "(R1)", FMT-006/S2 cites FMT-006/R5 using short cite "(R5)", active FMT-006/S1 stays behind with short cite "(R5)", and active feature "FMT-007" cites "FMT-006/S2"
When the developer runs `spec split FMT-006 FMT-006/S2 FMT-006/R5 FMT-006/S4 --into "Move feature files"` through format.Split
Then the new feature "FMT-016" is created in the same module with title "Move feature files", and the moved units are numbered "FMT-016/S1", "FMT-016/S2" and "FMT-016/R1" in source-file order; its number follows PIP-007/R11
And stdout is exactly:
```text
FMT-006/S4 -> FMT-016/S1
FMT-006/S2 -> FMT-016/S2
FMT-006/R5 -> FMT-016/R1
```
And feature "FMT-006" has "retired: [S2, S4, R5]" and "moved: {S2: FMT-016/S2, S4: FMT-016/S1, R5: FMT-016/R1}"
And the cite in moved FMT-006/S2 changes from short "(R5)" to short "(R1)", the cite in moved FMT-006/S4 changes from short "(R1)" to full "(FMT-006/R1)", and the cite in stayed FMT-006/S1 changes from short "(R5)" to full "(FMT-016/R1)" (R5)
And the new feature file is `modules/format/features/FMT-016-move-feature-files.md`, with slug "move-feature-files" from the lowercased title with non-alphanumeric runs collapsed to single hyphens and edge hyphens trimmed
And the live cite in "FMT-007" is rewritten to "FMT-016/S2"; lint reports no L005 for the moved IDs (LNT-009/R1, LNT-018/R3)
And every live cite of a moved ID in spec/ is rewritten to the form that names the new ID: a full ID becomes the new full ID; a short cite inside a moved unit to a rule that moved with it becomes the new short number; a short cite to a rule that stayed behind becomes the full old-feature ID; a short cite from a unit that stayed behind to a rule that moved becomes the full new ID
And live cites in spec steps, contract and invariant directives, and ADR Explains entries are rewritten; test files and tickets are unchanged

### S18: Literal data is not moved or rewritten
Given active feature "FMT-006" has scenario "S2" and rule "R1", and S2's attached data is:
```text
### S4: copied heading
FMT-006/R1
```
And S2 also cites FMT-006/R1 outside the literal data, has code span `FMT-006/R1` and quoted value "FMT-006/R1"
When the developer runs `spec split FMT-006 FMT-006/S2 FMT-006/R1 --into "Move feature files"` through format.Split
Then only S2 and R1 appear in format.SplitResult.moved, and the moved scenario cites the renamed rule as "FMT-016/R1" while its fenced block, code span and quoted value keep the literal text "FMT-006/R1" and copied heading (R8) (INV-026)

### S19: A moved scenario cites a rule left behind
Given active feature "FMT-006" has scenario "S2" with short cite "(R1)" and rule FMT-006/R1
When the developer runs `spec split FMT-006 FMT-006/S2 --into "Move one scenario"` through format.Split
Then the moved scenario cites the rule as full ID "(FMT-006/R1)", and FMT-006/R1 remains active (R5)

### S20: Refuse invalid feature and unit selections
Given the spec has no feature "FMT-999", active feature "FMT-006" has scenario "S2", retired moved ID "S3", and the spec defines format.Feature
When format.Split is attempted with each input:
| input | first stderr line |
| `FMT-999 FMT-999/S1 --into Move` | `spec split: unknown feature FMT-999; nothing written` |
| `FMT-006 FMT-006/S99 --into Move` | `spec split: unknown unit FMT-006/S99; nothing written` |
| `FMT-006 FMT-006/S2 FMT-006/S2 --into Move` | `spec split: duplicate unit FMT-006/S2; nothing written` |
| `FMT-006 format.Feature --into Move` | `spec split: format.Feature is not a scenario or rule of FMT-006; nothing written` |
| `FMT-006 FMT-006/S3 --into Move` | `spec split: FMT-006/S3 is already retired or moved; nothing written` |
Then each attempt fails with format.SplitRefused, its stderr starts with the listed line and its exit code is 1
And no file on disk changes

### S21: Refuse an empty or multiline title
Given active feature "FMT-006" has scenario "S2"
When format.Split is attempted with an empty title, a title containing a line break, and the title "!!!"
Then each attempt fails with format.SplitRefused, with first stderr lines "spec split: new feature title must not be empty; nothing written", "spec split: new feature title must be one line; nothing written" and "spec split: new feature title must contain a letter or digit; nothing written", and exit code 1
And no file on disk changes

### S22: Missing split arguments are usage errors
Given active feature "FMT-006" has scenario "S2"
When the developer runs `spec split FMT-006 --into "Move feature files"` and `spec split FMT-006 FMT-006/S2` through format.Split
Then each fails with cli.UsageError, stderr starts with "usage: spec split <feature> <scenario or rule IDs...> --into <new feature title>", and each exits 2
And no file on disk changes

### S23: Quote a title with a colon and double quote in YAML
Given active feature "FMT-006" has scenario "S2"
When the developer runs `spec split FMT-006 FMT-006/S2 --into 'Move: "units" \ archive'` through format.Split
Then the new feature's frontmatter contains the line `title: "Move: \"units\" \\ archive"`
And the read-back title is exactly `Move: "units" \ archive`

### S24: A test named after a moved scenario remains a test for no scenario
Given a separate gap-report fixture, not the S17 split fixture, has active feature "FMT-016" with active scenarios "S1" and "S2"
And source feature "FMT-006" has "retired: [S2, S4, R5]" and "moved: {S2: FMT-016/S2, S4: FMT-016/S1, R5: FMT-016/R1}"
And a test is named "FMT-006/S2 moved scenario" and no test names either "FMT-016/S1" or "FMT-016/S2"
When the developer runs `spec gaps` through adopt.Gaps
Then the output holds "## Tests for no scenario (1)" and then "- FMT-006/S2 moved scenario"
And adopt.GapReport.testsWithoutScenario is ["FMT-006/S2 moved scenario"] (ADP-003/S6)
And the output holds "## Scenarios without a test (2)", then "- FMT-016/S1" and "- FMT-016/S2"; adopt.GapReport.scenariosWithoutTests is ["FMT-016/S1", "FMT-016/S2"] (ADP-003/S2)

### S25: A split accepts a title longer than 80 characters
Given active feature "FMT-006" has scenario "S2"
When the developer runs `spec split FMT-006 FMT-006/S2 --into aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` through format.Split
Then the new feature keeps the full 81-character title without truncation or title-length refusal

## Rules
- R1: A scenario is a "### S<n>: <title>" heading under ## Behaviour and its step lines; its ID is <feature>/S<n>.
- R2: A step starts with Given, When, Then, And or But. Its cites are the contract, member, screen, invariant and rule IDs outside literal data in it and its attached data, in order of first appearance.
- R3: Lines starting with a pipe, or a fenced block, right under a step are that step's data.
- R4: A rule is a "- R<n>: <text>" line under ## Rules; its ID is <feature>/R<n>, and only IDs outside literal data in its text are cites.
- R5: A step cites a rule of its own feature as R<n> inside parentheses, or by its full ID.
- R6: Files are read as CommonMark 0.31.2: what a fenced block holds is never a heading. The closing fence uses the same character as the opening fence and is at least as long.
- R7: A feature's frontmatter holds id, title, module and status, and optionally superseded_by, writes, provides, observes, the derived reads, calls, consumes and emits, invariants, decisions, ui, retired, moved, questions, draft and sources; any other key is refused.
- R8: In steps, step data, rules and prose, fenced code blocks tagged `text` or `output`, CommonMark 0.31.2 inline code spans, and double-quoted values are literal data, not sources of cites. Either backticks or tildes can fence a literal block; the case-sensitive tag is the first word after the opening fence. In steps, each table row, rules, prose, and contract or invariant directives such as `Type:`, `Decisions:`, and `Applies to:`, code spans pair equal-length backtick runs left to right on one line only, and an unmatched run stays ordinary text on that line. Outside those spans and tagged literal blocks, unescaped double quotes pair left to right on each line; a quoted value never crosses a line break. An unmatched quote is ordinary text.
- R9: In a double-quoted value, a run of backslashes immediately before a double quote gives one literal backslash per pair. A remaining unpaired backslash makes that quote a literal double quote; otherwise the quote closes the value. Thus an author writes two backslashes before the closing quote for a value ending in one backslash. Backslashes elsewhere are unchanged. The older `''` spelling inside a quoted value still means one double quote.

## Out of scope
- How steps link a feature to contracts: FMT-008
- Draft markers (draft and sources): adopt
- Lint findings on section order, step keywords, missing When or Then, scenario numbering and unknown frontmatter keys: lint

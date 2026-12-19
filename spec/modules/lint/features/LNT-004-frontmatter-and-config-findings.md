---
id: LNT-004
title: Report broken frontmatter and config (L001)
module: lint
status: active
decisions: [ADR-017]
writes: [lint.Report.findings]
---
## Intent
L001 is the schema rule: a file lint cannot read as the format says, a frontmatter key that is missing, unknown or of the wrong kind, and a `config.json` that is missing, invalid or of another format version. Each scenario starts from the base spec of LNT-001 and runs lint.Lint; a finding is given as its severity, rule, file, line and unit, then its message and fix. Inside a quoted message or fix, '' stands for a double quote the text holds.

## Behaviour
### S1: A status that is not one of the statuses
Given the base spec with "status: live" on line 5 of the frontmatter of "ALP-001"
When lint.Lint runs
Then lint.Report.findings holds: error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 5, id "ALP-001" (R1)
And its message is "status: Invalid option: expected one of ''active''|''deprecated''|''removed''"
And its fix is "use one of: active, deprecated, removed"

### S2: An unknown frontmatter field
Given the base spec with "owner: bob" on line 6 of the frontmatter of "ALP-001"
When lint.Lint runs
Then lint.Report.findings holds: error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 6, id "ALP-001", message "unknown field owner in feature", fix "remove owner or fix its spelling" (R1)

### S3: A required field is missing
Given the base spec with the "title" line removed from the frontmatter of "ALP-001"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 1, id "ALP-001", message "feature is missing required field title", fix "add title to the frontmatter" (R1)

### S4: A file with no frontmatter
Given the base spec with the frontmatter block removed from "ALP-001"
When lint.Lint runs
Then lint.Report.findings holds: error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 1, id null, message "feature has no YAML frontmatter", fix "start the file with a --- frontmatter block" (R1)
And it also holds the "L008" error the lost "ui" link causes, on line 10, since the scenario still shows the screen

### S5: Frontmatter that is not valid YAML
Given the base spec with "title: [Make" on line 4 of the frontmatter of "ALP-001"
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 4, id null, whose message starts with "invalid YAML: " and whose fix is "fix the YAML syntax" (R1, R2)

### S6: No config.json
Given the base spec without "config.json"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L001" at "config.json" line 1, id null, message "the spec has no config.json", fix "add config.json; spec init writes a starter" (R1)

### S7: config.json is not JSON
Given the base spec with "{" as the whole of "config.json"
When lint.Lint runs
Then lint.Report.findings is exactly one error "L001" at "config.json" line 1, id null, whose message starts with "config.json is not valid JSON: " and whose fix is "fix the JSON syntax" (R1)

### S8: A config value of the wrong type
Given the base spec with "baseBranch": 3 in "config.json"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L001" at "config.json" line 1, id null, message "config.json baseBranch: Invalid input: expected string, received number", fix "match the config schema in docs/FORMAT.md" (R1)

### S9: An unknown config key
Given the base spec with "extra": 1 in "config.json"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L001" at "config.json" line 1, id null, fix "match the config schema in docs/FORMAT.md" (R1)
And its message is "config.json (root): Unrecognized key: ''extra''"

### S10: config.json has no formatVersion
Given the base spec without "formatVersion" in "config.json"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L001" at "config.json" line 1, id null, message "config.json has no formatVersion; this spec CLI reads format 3" (R1)
And its fix is "migrate the spec to format 3 (docs/FORMAT.md, ''From format 1''), then add ''formatVersion'': 3"

### S11: An older format version
Given the base spec with "formatVersion": 1 in "config.json"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L001" at "config.json" line 1, id null, message "config.json is format 1; this spec CLI reads format 3", fix "migrate the spec (docs/FORMAT.md), then set ''formatVersion'': 3" (R1)

### S12: A newer format version
Given the base spec with "formatVersion": 4 in "config.json"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L001" at "config.json" line 1, id null, message "config.json is format 4, newer than this spec CLI (format 3)", fix "update the spec CLI" (R1)

### S13: No test command
Given the base spec without "testCommand" in "config.json"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L001" at "config.json" line 1, id null, message "config.json testCommand: Invalid input: expected string, received undefined", fix "match the config schema in docs/FORMAT.md" (R1)

### S14: A project name that is not a slug
Given the base spec with "name": "My App" in "config.json"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L001" at "config.json" line 1, id null, message "config.json name: Invalid string: must match pattern /^[a-z][a-z0-9_-]*$/", fix "match the config schema in docs/FORMAT.md" (R1)

### S15: A budget of zero
Given the base spec with "budgets" set to "{ ''size.feature'': 0 }" in "config.json"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L001" at "config.json" line 1, id null, message "config.json budgets.size.feature: Too small: expected number to be >0", fix "match the config schema in docs/FORMAT.md" (R1)

### S16: A command store without its command
Given the base spec with "tickets" set to "{ ''adapter'': ''command'' }" in "config.json"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L001" at "config.json" line 1, id null, message "config.json tickets: Invalid input", fix "match the config schema in docs/FORMAT.md" (R1)

### S17: An unknown field in a module
Given the base spec with "depends_on: [alpha]" on line 6 of the frontmatter of "modules/beta/_module.md"
When lint.Lint runs
Then lint.Report.findings is exactly: error "L001" at "modules/beta/_module.md" line 6, id "beta", message "unknown field depends_on in module", fix "remove depends_on or fix its spelling" (R1)

### S18: An unclosed flow sequence nested in a block list
Given the base spec with the "writes" line of "ALP-001" replaced by "writes:" on line 6 and "  - [alpha.Widget" on line 7
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 7, id null, whose message starts with "invalid YAML: Flow sequence in block collection" and whose fix is "fix the YAML syntax" (R1, R2)

### S19: An unclosed flow map
Given the base spec with "title: {name: Make" on line 3 of the frontmatter of "ALP-001"
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 3, id null, whose message starts with "invalid YAML: Flow map in block collection" and whose fix is "fix the YAML syntax" (R1, R2)

### S20: An unclosed flow sequence on the writes key
Given the base spec with "writes: [alpha.Widget" on line 6 of the frontmatter of "ALP-001"
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 6, id null, whose message starts with "invalid YAML: Flow sequence in block collection" and whose fix is "fix the YAML syntax" (R1, R2)

### S21: An unclosed flow sequence followed by another block item
Given the base spec with the "writes" line of "ALP-001" replaced by "writes:" on line 6, "  - [alpha.Widget" on line 7 and "  - beta.Order" on line 8
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 7, id null, whose message starts with "invalid YAML: Flow sequence in block collection" and whose fix is "fix the YAML syntax" (R1, R2)

### S22: An unclosed multi-line flow sequence in a block item
Given the base spec with the "writes" line of "ALP-001" replaced by "writes:" on line 6, "  - [" on line 7 and "    alpha.Widget" on line 8, followed by "invariants: [INV-001]" on line 9
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 7, id null, whose message starts with "invalid YAML: Flow sequence in block collection" and whose fix is "fix the YAML syntax" (R1, R2)

### S23: A duplicate YAML key
Given the base spec with a second "writes" key, "writes: alpha.Widget", inserted on line 9 of the frontmatter of "ALP-001"
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 9, id null, whose message starts with "invalid YAML: " and whose fix is "fix the YAML syntax" (R1)

### S24: A YAML alias without an anchor
Given the base spec with "status: *nope" on line 5 of the frontmatter of "ALP-001"
And the CLI's "package.json" pins "yaml" at exactly "2.9.1", whose unresolved-alias diagnostic supplies the message prefix below
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 5, id null, whose message starts with "invalid YAML: Unresolved alias" and whose fix is "fix the YAML syntax" (R1, R3)
And cli.CommandResult.exitCode is 1

### S25: Two independent unclosed flow collections
Given the base spec with "title: {name: Make" on line 3 and "writes: [alpha.Widget" on line 6 of the frontmatter of "ALP-001"
When lint.Lint runs
Then lint.Report.findings contains exactly two "L001" errors for "modules/alpha/features/ALP-001-make-a-widget.md", each with id null and fix "fix the YAML syntax" (R1, R2)
And the first points to line 3 with a message starting with "invalid YAML: Flow map in block collection", and the second to line 6 with a message starting with "invalid YAML: Flow sequence in block collection"

### S26: An unclosed multi-line flow map
Given the base spec with the "title" line of "ALP-001" replaced by "title: {" on line 3 and "  name: Make a widget" on line 4
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 3, id null, whose message starts with "invalid YAML: Flow map in block collection" and whose fix is "fix the YAML syntax" (R1, R2)

### S27: An unclosed flow sequence inside a flow map
Given the base spec with the "title" line of "ALP-001" replaced by "title: {name:" on line 3 and "  [Make a widget" on line 4, with neither collection closed
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 4, id null, whose message starts with "invalid YAML: Flow sequence in block collection" and whose fix is "fix the YAML syntax" (R1, R2)
And the "L001" error for the enclosing map points to line 3

### S28: An unclosed root flow collection
Given the base spec with the entire frontmatter body of "ALP-001" replaced by "[" then "  alpha.Widget" on the next line, keeping both delimiters
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" file line 2, which is line 1 of the frontmatter body, with id null, a message starting with "invalid YAML: Flow sequence must end with", and fix "fix the YAML syntax" (R1, R2)

### S29: An excessive YAML alias count
Given the base spec with "title: &widget alpha.Widget" on line 3 and the inline "writes" list on line 6 containing 101 occurrences of "*widget"
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 1, id null, whose message starts with "invalid YAML: Excessive alias count", names no alias, and whose fix is "fix the YAML syntax" (R1, R3)

### S30: Several unresolved YAML aliases in one file
Given the base spec with "title: *first" on line 3 and "status: *second" on line 5 of the frontmatter of "ALP-001", with no anchor for either alias
When lint.Lint runs
Then lint.Report.findings contains exactly one "L001" error for "modules/alpha/features/ALP-001-make-a-widget.md", at line 3, id null, with a message starting with "invalid YAML: Unresolved alias" and fix "fix the YAML syntax" (R1, R3)

### S31: A YAML anchor after its alias
Given the base spec with "title: *later" on line 3 and "status: &later active" on line 5 of the frontmatter of "ALP-001"
When lint.Lint runs
Then lint.Report.findings holds an error "L001" at "modules/alpha/features/ALP-001-make-a-widget.md" line 3, id null, whose message starts with "invalid YAML: Unresolved alias" and whose fix is "fix the YAML syntax" (R1, R3)

### S32: A valid YAML alias
Given the base spec with "title: &live active" on line 3 and "status: *live" on line 5 of the frontmatter of "ALP-001"
When lint.Lint runs
Then the alias supplies "active" as the status and lint.Report.findings is empty (R3)
And cli.CommandResult.exitCode is 0

### S33: An empty list of final-review risk paths warns
Given the clean base spec with format.Config.reviewRiskGlobs omitted or set to []
When lint.Lint runs without a file selection, with "--ci", or with "--files" selecting "config.json"
Then lint.Report.findings holds one warning "L041" at "config.json" line 1, id null, and cli.CommandResult.exitCode is 0 (R4)
And its message is "reviewRiskGlobs is empty; no path matches the final-review risk list"
And its fix is "list the project's gate and pipeline paths in reviewRiskGlobs"
But a valid nonempty list, an invalid config, or a file selection omitting "config.json" gives no "L041" (R4)

## Rules
- R1: Every L001 finding about frontmatter or config.json is an error
- R2: For each YAML error about an unclosed flow sequence or map in frontmatter, at any nesting depth, the finding points to the line with that collection's opening `[` or `{`, even if it spans several lines. For independent unclosed collections, pair the errors in parser order with the unclosed openers in source order. Within a flow collection, an error for an unclosed inner collection points to the innermost matching opener, not the enclosing opener. A root collection starting immediately after the opening delimiter is reported at line 1 of the frontmatter body (line 2 of the file). The finding carries L001 for spec frontmatter and L020 for ticket frontmatter.
- R3: Any error converting spec frontmatter from YAML to values is an L001 error with no unit ID, a message starting with "invalid YAML: ", and the fix "fix the YAML syntax". An alias is unresolved if its anchor is absent or comes after it. An unresolved-alias error gives one finding on the line of the first unresolved alias in source order, even if several are unresolved. An excessive alias count error names no alias and points to line 1 of the file. A resolved alias within the limit supplies its anchored value for lint to check.
- R4: For a valid config whose format.Config.reviewRiskGlobs is omitted or empty, lint reports the L041 warning from S33. With a file selection the warning requires the selection to include "config.json". The warning leaves the config usable (FMT-002/R19).

## Out of scope
- Which keys each frontmatter and config.json may hold: format
- Other rules for a ticket's frontmatter: LNT-014

---
id: PIP-036
title: Tell a role which executable models its ticket touches
module: pipeline
status: active
---
## Intent
A project can keep executable models of its rules, files that cite the rules they were written from. A change to a rule or to the code behind it leaves such a model out of date unless someone changes it too, and nothing in a brief says so. When the project's model impact index shows that a model cites a feature the ticket touches, every role's brief names the model and says what that role does about it, so a model is not left to find out its own staleness later: the spec-writer states the intended behaviour and updates the invariants, the tester makes the model match it, the implementer keeps the models green, and the two reviewers check that the model change follows the spec change.

## Behaviour
### S1: A ticket that touches a modelled feature is told which models to update, in the words of each role
Given the project's model impact index, computed from its models and spec, lists "models/workspace/lock.qnt", whose gate manifest is "models/workspace/lock.gate.json", for "PRV-001/S1", "PRV-001/S2" and "SET-001", and "models/order.invariants.ts" for "CNV-003/R2", and "PROP-201" touches "PRV-001" and "SET-001" and not "CNV-003"
When `spec brief <role> PROP-201` runs through pipeline.Brief for the spec-writer, the spec review, the tester, the implementer and the reviewer
Then each brief holds "## Executable models" just before "## Neighbours" (R1)
And it starts the group with the line for its role: the spec-writer is told to update the invariants and witnesses in the models' "*.invariants.ts" files and to state the behaviour the models must follow; the tester to update the model variant, the gate's known findings and runs, and the witnesses so the model matches the intended behaviour, and to run `npm run models`; the implementer to keep `npm run models` green and to name a model that no longer matches as a blocker; the spec review and the reviewer to check that the model change matches the spec change and to read the guard's Review list (R1)
And it then holds the line "- models/workspace/lock.qnt (gate models/workspace/lock.gate.json): PRV-001/S1, S2; SET-001" and no line for "models/order.invariants.ts" (R1)
And the same brief cut to fit a budget by PIP-013 still holds the group whole (R1)

### S2: No index, no group
Given no model of the project cites a feature of its spec, or none cites a feature in the scope of "PROP-201"
When `spec brief <role> PROP-201` runs through pipeline.Brief for any role
Then the brief does not hold "## Executable models", and holds the groups of PIP-012/S2 as before (R1)
And a brief for a unit instead of a ticket holds none, whatever the index lists (R1)

### S3: Quint gates run for a diff that touches a modelled feature or a model file
Given the model impact index cites a rule of PIP-001 and the working-tree diff from a base revision changes only an uncited feature
When `npm run models -- --guard <base>` runs
Then it reports "SKIPPED (no modelled unit touched)" for the Quint gates and still runs the explorer and model intent guard (R2)
But a diff that changes the feature file of PIP-001 or any file under "models/" runs the Quint gates (R2)
And `npm run models` and `npm run models -- --guard <base> --all` run the Quint gates regardless of the diff (R2)

### S4: The gate accounts for its required checks
Given a Quint gate manifest requires scripted runs, an invariant, a known re-check and a witness
When the model runner runs the gate
Then it reports how many of the required checks completed and fails if any of them has no completed result (R3)
And a witness is reached when Quint reports a violation of the witness property, and is unreached if the simulation finishes without one (R3)
But a tool error or an exceeded time limit leaves the required check missing, and the runner reports "ERROR" or "TIMEOUT" respectively (R3)
And `models/workspace/check.sh` distinguishes an invariant violation from a tool error or an exceeded time limit (R3)

## Rules
- R1: When the project's model impact index lists a model for a feature in the ticket's scope (PIP-012/R4), every role's brief for that ticket holds "## Executable models" just before "## Neighbours". The index is computed when the brief is made, from the models and the spec feature files under the project root, so no edit to either leaves it stale and no committed file has to match it. It holds `units`, each cited unit ID to the model files that cite it, and `models`, each model file to its `gate` manifest when it has one. A file `models/_generated/impact.json` is only a local report of the index, written by `npm run models -- --write-impact`, ignored by git and never read. The group is one line for the role, then one line for each such model, in file order, "- <model file> (gate <gate file>): <cites>", with no gate part when the model has none. Each line for a role starts "These models cite features this ticket touches." and then says, for the spec-writer, to update the invariants and witnesses in the models' `*.invariants.ts` files with the spec change and to state in its report the behaviour the models must follow; for the tester, to update the model so it matches the intended behaviour (the variant and its constants, the gate's known findings and runs, and the witnesses), moving a known finding the change fixes into a gated run, and to run `npm run models`; for the implementer, to keep `npm run models` green and to name a model that no longer matches the code or the spec as a blocker in its report; for the spec review and the reviewer, to check that the model change matches the spec change and to read the guard's Review list (`npm run models -- --guard <base>`). The cites are, for each feature in scope the model cites, in scope order, the feature's ID followed by "/" and the rules and scenarios of it the model cites, in ID order, joined by ", " ("PRV-001/S1, S2"), or the bare ID when it cites none; the features are joined by "; ". After eight models a last line "- and <n> more: see models/_generated/impact.json" stands for the rest. No budget cut shortens the group. A brief for a unit, and a brief for a project whose models cite no feature or none in scope, have no such group.

- R2: This project's model intent gate, `npm run models -- --guard <base>`, runs the explorer and compares model intent with the supplied base. It runs the Quint gates when the diff from that base to the working tree, including non-ignored untracked files, changes any file under `models/` or a spec feature file whose feature or one of its rules or scenarios the model impact index cites, as computed from the models and the spec in the working tree. Otherwise it prints "SKIPPED (no modelled unit touched)" for Quint. With `--all` the guarded run always runs Quint. `npm run models` without a guard runs the full model suite.
- R3: When a Quint gate runs, the runner compares its required checks with the checks that completed. Each invariant in each manifest run, each known re-check, each reachability check in the optional `witnesses` list and any enabled scripted suite is required. A witness is reached when the simulation finds a violation of its negated reachability property. An unreached witness or an invariant violation fails the gate, except for a finding declared `known`. A tool error, a skipped required check or a timeout leaves the check unaccounted for and fails the gate. The runner reports missing checks and their profiles and distinguishes a run that exceeds its time limit as "TIMEOUT" from a violation. The workspace diagnostic `models/workspace/check.sh` reports "VIOLATED", "ERROR" and "TIMEOUT" for those respective outcomes. Each Quint command has a 180-second default limit, configurable in milliseconds with `QUINT_TIMEOUT_MS`. Independent gate runs may execute concurrently up to four at a time.

## Out of scope
- How the index is made. It is computed from the rule IDs the models cite, by the project's own tooling.
- What the guard's Review list holds and which changes need an approval: the project's own model tooling.

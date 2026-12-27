---
id: PIP-069
title: Keep shared units from widening a stage's test selection
module: pipeline
status: active
---
## Intent
A stage tests the features in its ticket's scope. A screen, decision or type that many features share does not bring in their tests or force the full suite.

## Behaviour
### S4: A touched screen that no scenario shows does not force a full run
Given the ticket touches "PRV-002" and "UI-001", and "SET-001" lists "UI-001" but has no scenario that shows it
And a usable report maps the two features to separate files, and no guard of PIP-041/R5 applies
When pipeline.CheckReport selects tests
Then only the selected command runs, with the files of "PRV-002" and not those of "SET-001" (R1)

### S5: A touched decision that a contract names does not force a full run
Given the ticket touches "PRV-002" and "ADR-002", and the contract "providers.ProviderConfig", which "SET-001" writes, names "ADR-002" as its decision
And a usable report maps the two features to separate files, and no guard of PIP-041/R5 applies
When pipeline.CheckReport selects tests
Then only the selected command runs, with the files of "PRV-002" and not those of "SET-001" (R1)

### S6: A changed type selects its own writers, not writers of contracts that use it
Given "BET-001" writes the type "alpha.Size", and "ALP-001" writes only "alpha.Widget", which has a member of that type
And the branch edits "alpha.Size" and no product code, so the ticket's scope holds "BET-001" and not "ALP-001" (PIP-008/R7)
And a usable report maps the two features to separate files, and no guard of PIP-041/R5 applies
When pipeline.CheckReport selects tests
Then only the selected command runs, with the files of "BET-001" and not those of "ALP-001" (R1)
But when the ticket also touches "ALP-001", the selected command receives the files of both (PIP-041/R3)

## Rules
- R1: Scenario selection takes files only under PIP-041/R3 and PIP-059/R1. Impact reaching a unit from a touched or changed one (GRF-011/R2) adds no file and is no reason to run the full command, even when that unit is reached with no scenarios.

## Out of scope
- The files a selection takes and when the full command runs (PIP-041), and files added for changed product code (PIP-059)

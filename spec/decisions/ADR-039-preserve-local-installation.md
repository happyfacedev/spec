---
id: ADR-039
title: Keep an existing project's authored installation files
status: accepted
---
## Decision
An ordinary init fills in missing setup and merges owned settings without overwriting a project's authored files, including its role prompts. Updating shipped prompts is a separate, explicit operation. Installed role prompts are self-contained.

## Consequences
Rerunning setup does not erase local project choices. A maintainer can review prompt changes separately from setup.

## Context
A project may tune its roles after installation; a later CLI install is not consent to replace them. Historical record: [DECISIONS.md](../../DECISIONS.md), X57, X61, X66.

Explains: install.Init, install.RoleFile, INS-004.

## Alternatives
Overwrite files with the installed templates on every init. It updates prompts more quickly, but at the cost of user edits.

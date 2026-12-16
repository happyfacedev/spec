---
id: ADR-041
title: Keep the authored spec outside the harness adapter
status: accepted
---
## Decision
Keep the project spec in `spec/` and the harness adapter in its own location. Resolve project-root paths from the spec's project location, with the configured override and the legacy skill layout supported.

## Consequences
Role instructions and user-authored product spec are not tied to a harness installation directory. A nested project does not inherit its parent repository's ticket paths just because that parent uses Git.

## Context
The original layout put the files a spec-writer must edit under the adapter's own folder. Using the nearest repository for paths also selected the wrong project in the nested fixture. Historical record: [DECISIONS.md](../../DECISIONS.md), X72, X73.

Explains: format.Config, cli.SkillPointer, install.Installation, FMT-001, CLI-002.

## Alternatives
Make the skill directory the spec root for every install, or always use the nearest Git root as the project. The first couples authoring to the adapter; the second cannot distinguish nested projects.

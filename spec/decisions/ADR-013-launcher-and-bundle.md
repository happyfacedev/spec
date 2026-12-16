---
id: ADR-013
title: Keep the launcher and its bundle together
status: accepted
---
## Decision
Distribute the CLI as a launcher with a companion `.cjs` bundle. Install and upgrade the pair together.

## Consequences
A copied launcher needs its matching bundle. A consuming project does not have to change its own module format to run spec.

## Context
A single extensionless bundle took its module format from the surrounding project and failed when that format disagreed with the bundle. Historical record: [DECISIONS.md](../../DECISIONS.md), X2.

Explains: install.ProjectCli.

## Alternatives
Ship one extensionless bundle, or require a shell launcher. The former made the surrounding project decide the bundle's format; the latter adds a shell requirement.

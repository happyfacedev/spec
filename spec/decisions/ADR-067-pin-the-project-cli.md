---
id: ADR-067
title: Pin the CLI separately from the harness plugin
status: accepted
---
## Decision
Install and version the project CLI with the project. The plugin supplies the harness entry points; normal project operations use the pinned copy until an explicit upgrade.

## Consequences
A project can run the same checks without the plugin, and a plugin update alone does not silently move the project to different workflow checks. Compatibility migration keeps user-edited legacy files.

## Context
Bundling the effective CLI only with the skill tied a project's checks and upgrade timing to its harness. Historical record: [DECISIONS.md](../../DECISIONS.md), X138.

Explains: install.ProjectCli, install.PluginPackage, install.Upgrade.

## Alternatives
Run whichever plugin copy happens to be installed for all commands. That makes the same project use different rules in different environments.

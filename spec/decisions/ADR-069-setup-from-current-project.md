---
id: ADR-069
title: Inspect the current project before setting it up
status: accepted
---
## Decision
Setup starts from the current repository and detected stack. Show missing role-model choices and distinguish shared configuration from local delegation settings.

## Consequences
A person can see what needs a decision rather than start with guessed models or a test command that appears to pass without a usable report.

## Context
Hand-entered paths and implicit models made setup repeat facts the project could report while leaving genuinely missing choices hidden. Historical record: [DECISIONS.md](../../DECISIONS.md), X141.

Explains: cli.Detection, cli.ConfigSet, format.LocalConfig.

## Alternatives
Assume a stack and silently fill every model, or require the person to supply all project facts. One makes unwarranted choices; the other adds ceremony without improving evidence.

---
id: PROP-072
type: proposal
title: Stack detection ignores manifests under test fixtures and nested sample projects
status: done
stage: null
touches: [CLI-008]
violates: []
depends_on: []
changed: [CLI-008, CLI-008/R3, CLI-008/R12, CLI-008/S36, CLI-008/S37, CLI-008/S38]
questions: []
---
Seen running `spec upgrade` in this repository (decision D6): it added `Bash(dart test *)`, `Bash(dart analyze*)` and `Bash(dart run build_runner *)` to `.claude/settings.json`, because stack detection found `fixtures/dart-mini/pubspec.yaml`. spec is a Node project; the Dart manifest belongs to a test fixture. Detection should read the project's own manifests (the project root, and workspace members the root manifest declares), not every manifest below it, or at least skip folders under the config's testGlobs. Upgrade on this repository then adds only the Node rules.

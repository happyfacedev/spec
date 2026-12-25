---
id: PROP-332
type: proposal
title: A hand-off reads Dart and Flutter analyze diagnostics in tester-owned files
status: open
stage: null
touches: [PIP-057]
violates: []
depends_on: []
changed: [PIP-057/R1, PIP-057/S4]
questions: []
---
Seen in Clustr (Flutter) on PROP-198: the implementer's code was done, and the only failures were three `flutter analyze` errors in a tester-owned test file (a test still called helpers that a merged task had renamed). The tests-only hand-off was refused: 'not handed to the tester: flutter analyze fails (exit 1): Resolving dependencies...; Downloading packages...'. PIP-057/R1 recognises only tsc's `path(line,col): error` and ESLint stylish diagnostics, so with checkCommands ['flutter pub get', 'flutter analyze'] no Dart compile or lint error in a test can ever be handed off, and the ticket loops between implementer and a person. Recognise `flutter analyze` / `dart analyze` lines (`  error • message • path:line:col • code`, also warning and info) as diagnostics owned by their path, and treat the pub get banner and dependency lines ('Resolving dependencies...', 'Downloading packages...', '<pkg> <v> (<v> available)', 'Got dependencies!', 'N packages have newer versions...', 'Try `flutter pub outdated`...', 'Analyzing <dir>...', 'N issues found.') as ignored lines. Alternatively let the person answering a hand-off question send the ticket to the tester.

---
id: PROP-252
type: proposal
title: A guard test keeps spec's own full-suite globs covering every shared test input
status: absorbed
resolved_by: 5bf328fda7c4e4077f08b36a42a8a16970515aaf
stage: null
touches: [PIP-041]
violates: []
depends_on: []
changed: []
questions: []
---
Spec's own stages now run scenario-selected tests (PIP-041). A change to a shared, non-test input under tests/ must force the full suite through fullSuiteGlobs. The glob matcher has no negation, so a brand-new .ts helper under tests/ (for example tests/cli/new-helper.ts) would not be matched and would fall through to selection. Add an always-run guard test, in this project's alwaysRunTestGlobs, that lists every tracked non-*.test.ts file under tests/ and fails, naming the file, when no fullSuiteGlobs entry matches it; scope its 'no glob matches a test file' check to tests/**/*.test.ts (fixtures/** and evals/** hold fixture data named *.test.ts that vitest never collects). Tests and config only; no product behaviour changes. From the reviews of the scenario-test config (2026-12-17).

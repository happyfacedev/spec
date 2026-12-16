---
id: PROP-182
type: proposal
title: The spec states how a proof test is matched to its base copy, and a moved unchanged test is not a change
status: open
stage: null
touches: [PIP-033, PIP-014, PIP-024, PIP-029]
violates: []
depends_on: [PROP-176]
changed: []
questions: []
---
Follow-up to PROP-176 (reviewer and spec-review findings, 2026-12-06). The owner is away; decisions are written here.

1. PIP-033/R1 states the matching rule the code uses (src/io/proof-tests.ts): a proof result matches its literal test title in its source file; a test whose title appears exactly once on each side and whose tokens are equal is unchanged; an ambiguous, parametrised or generated title proves nothing (fail closed).
2. Change: a test whose title and tokens equal a base test in ANY base test file is unchanged, even if it moved to another file. Formatting-only edits (quote style, trailing comma, whitespace) are unchanged: compare a normalised token stream.
3. Name the reviewer guard (PIP-014/S11) in PIP-033.
4. PIP-014/R7: call the wording-only hint a token check over quoted values, IDs and numbers, and say what it misses (unquoted changes, added or removed steps).
5. PIP-024/R5: state the proof-run 'wrote no report' reason text.
6. Glossary 'Proof run' says every test, matching PIP-024/R2.
7. On the proof tree the SPEC-STUB is absent: say a claimed test must live in a file that compiles without the stub, and that check-report names this when a claimed test's file fails to load.
8. spec/roles/*.md is the shipped roles/*.md's copy: sync spec-writer.md and say in PIP-029 that lint keeps them equal.

Must still hold: every claim is verified on the proof tree; unchanged base tests never document a changed scenario.

---
id: PROP-182
type: proposal
title: The spec states how a proof test is matched to its base copy, and a moved unchanged test is not a change
status: done
stage: null
touches: [PIP-033, PIP-014, PIP-024, PIP-029]
violates: []
depends_on: [PROP-176]
changed: [PIP-010/R2, PIP-010/S3, PIP-014/R7, PIP-014/S12, PIP-014/S14, PIP-024/R3, PIP-024/R5, PIP-024/S10, PIP-024/S16, PIP-029/R1, PIP-029/S13, PIP-032/S4, PIP-033/R1, PIP-033/S3, PIP-033/S4, PIP-033/S5, PIP-033/S6, PIP-033/S7, PIP-033/S8, PIP-033/S9, PIP-033/S10, PIP-033/S11, PIP-033/S12, PIP-033/S13, PIP-033/S14, PIP-033/S15, PIP-033/S16, PIP-033/S17, PIP-033/S18, PIP-033/S19, PIP-033/S20]
questions:
  - id: Q1
    kind: blocker
    text: "The PIP-032/S4 fixture at tests/cli/flaky-stage.test.ts:143 reports a passing SET-001/S4 proof result without a corresponding literal-title source test; add that definition to the fixture so the assertion tests rerun policy rather than bypassing proof. Not handed to the tester: SPEC-STUB is still in plugin/scripts/spec.cjs, src/core/report.ts; replace every stub with the real code"
    default: null
    cites: [PIP-032/S4, PIP-033/R1, PIP-033/S13]
    answer: "Owner: correct. The tester adds a literal-title SET-001/S4 source test to the PIP-032/S4 fixture so the case exercises rerun policy, not a proof bypass."
    raised_by: implementer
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

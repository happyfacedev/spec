# Blind forward replay: results (2026-12-16)

30 blind arms (15 held-out historical defects × 2 methods). All 30 ran on Sonnet 5.5 at high effort,
launched in random order, each with a 30-minute and 20,000-token budget.
- **Arm M:** executable checks in our style (a real-code explorer with intent invariants, or a Quint
  model plus replay).
- **Arm P:** ordinary unit and property tests.

Each arm got only the pre-fix spec and source. It had no history, tests or tickets. Replays and logs
are in `/private/tmp/claude-501/spec-bench/coord/` (`results.json`, `logs/`). The arm-to-case
mapping stayed coordinator-side until scoring.

## Pre-registered result: FAIL

| | CAUGHT | MISSED | INVALID |
|---|---:|---:|---:|
| M (models) | 1 | 5 | 9 |
| P (tests) | 1 | 1 | 13 |

The pass criterion was M ≥ 8 of 15, M ≥ P + 3, and checks no larger than half the covered code. It
fails on every count. The size condition fails too: M's checks were 4,456 lines against 4,051 lines
of code covered, and P's were 6,489 against 2,713.

## Why most runs are INVALID (validity of the kit)

- **12 arms recorded 0 covered lines although their checks ran.** These checks drive the CLI as a
  child process, and the V8 coverage hook does not capture it. The kit's rule turns zero coverage
  into INVALID. This is a kit flaw: calibration only used in-process checks.
- **5 arms did not run in the replay environment** (exit 1 or 2 with 0 cases, or a timeout), though
  each reported a passing run in its own workspace.
- **Many arms also reported side findings that survive the fix.** Under the strict rule (a clean
  pass on the fix), these make a real catch INVALID.

## Per-finding view (added after the run; reported, not substituted)

A finding counts as **discriminating** when it is reported on the pre-fix side and absent on the fix
side, with both sides running the same cases. Every discriminating finding was checked against its
fix commit. All of them name exactly the defect that commit fixed.

| Case | M | P |
|---|---|---|
| 22395fac (unused stdin read hangs `advance --report-file`) | caught | caught |
| BUG-002 (renames hide protected paths) | caught (4 findings) | not reached |
| PROP-038#R7F2 (combine refusals) | caught (2 findings) | arm did not run in replay (its own report named the same findings) |
| PROP-048#R3F1 (documented-scenario checks) | caught (3 findings) | caught |
| PROP-102#R6F2 (truncated or second JUnit root) | not reached | caught |
| the other 10 | not caught | not caught |

**Adjusted: M 4 of 15, P 3 of 15** (4 if P's PROP-038 arm had run). Even with the most generous
reading, there is **no meaningful difference between the methods, and both catch about a quarter**
of the held-out defects.

## Conclusions

1. **The claim "executable models catch most defects and can replace the LLM tester and reviewer"
   is refuted** by this experiment. Blind agents in 30 minutes catch about 25% with either method.
   What decided a catch was whether the agent happened to exercise the specific sub-behaviour, not
   the method.
2. **Spec-derived executable checks of either kind surface many real spec/code mismatches.** 45
   distinct findings survive their historical fixes, about 15 underlying issues, several found
   independently by both methods. They are being triaged against current code (stream K).
3. **What our own work showed still stands, but as additions rather than replacements:**
   - the real-code explorer found F5 and the test-first gaps;
   - the concurrency model found live bugs C3 and C4;
   - the guard and the gate work.
   The LLM tester and reviewer stay. No compiler. Models stay where they have paid off: stage order
   and concurrency.
4. **Kit fixes needed before any rerun:** coverage across child processes (`NODE_V8_COVERAGE` is
   set but only in-process code is captured; use c8 with `--all`, or measure from the CLI entry);
   replay must use each workspace's own setup; score per finding.

## Threats to validity

- Author isolation was instructed, not enforced. 11 arms wrote scratch files outside their
  workspace, and one listed the shared parent folder. All reported reading nothing outside.
  Replays used frozen checks in clean copies.
- One model, one budget, 15 cases, and a selection that favours buildable fixes.
- Some historical specs already held scenarios written for the fix, which helped both arms equally.

# Stage-order mutation testing

Run `npm run models -- --mutation` with the locked dependencies, one Stryker at a time, and run
`node --import tsx models/mutation-summary.ts` to group the resulting JSON reports. Add `--details`
for each survivor's ID, function, source span and replacement. The two suites use Stryker 9.6.1 and
the command runner on isolated source copies. The scope is `pipeline.ts`, `advance.ts`,
`finish-report.ts`, and the admission ranges of `report.ts` listed in the configuration. The
regular-expression mutator is excluded. The runs used Node 26.9.0. The Vitest suite is limited to
the 14 core files importing the units and the two files of `tests/models/`, with the four CLI
integration cases in `report-scenarios.test.ts` filtered out. Both suites use the same mutants.
A mutant that either suite kills counts for the union; the summary pairs the two reports'
mutants by file, mutator, span and replacement, as they come in a different order.
The scores use Stryker's denominator, including confirmed equivalent survivors; the table of
equivalents below gives the score without them.

## Before and after

The earlier figures (1,789 mutants, explorer 54.44%, Vitest 48.02%) were measured before the
test-first fix changed `pipeline.ts` and `report.ts`. Both suites were measured again on the fixed
code (commit `63f18c4d`, 1,871 mutants) before any change to the inputs, and then on the final code.

| Suite | Before | After |
| --- | ---: | ---: |
| explorer | 56.33% (1,052 killed, 2 timeouts, 817 survived) | 90.75% (1,696 killed, 2 timeouts, 173 survived) |
| Vitest unit tests | 48.16% (900 killed, 1 timeout, 970 survived) | 51.90% (970 killed, 1 timeout, 900 survived) |
| union (a mutant either suite kills) | 73.33% (1,372) | 92.94% (1,739 killed, 132 survived) |
| explorer, without confirmed equivalent mutants | 59.99% | 96.64% |
| union, without confirmed equivalent mutants | 78.09% | 98.98% |

Per source file, before (the re-measurement) and after:

| Source file | Explorer before | Explorer after | Vitest before | Vitest after | Union before | Union after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| advance.ts | 63.09% | 88.01% | 33.44% | 33.44% | 69.72% | 89.59% |
| finish-report.ts | 44.93% | 92.75% | 0.00% | 0.00% | 44.93% | 92.75% |
| pipeline.ts | 71.54% | 82.46% | 37.23% | 44.83% | 76.61% | 88.11% |
| report.ts | 46.91% | 95.88% | 62.14% | 65.33% | 74.79% | 96.60% |

The final run, as the summary prints it (`node --import tsx models/mutation-summary.ts`):

| Suite | Stryker score | Killed | Timeout | Survived | No coverage | Ignored | Compile error | Runtime error |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| explorer | 90.75% | 1696 | 2 | 173 | 0 | 36 | 0 | 0 |
| vitest | 51.90% | 970 | 1 | 900 | 0 | 36 | 0 | 0 |
| union | 92.94% | 1739 | 0 | 132 | 0 | 36 | 0 | 0 |

| Source file | Explorer score | Vitest score | Union score |
| --- | ---: | ---: | ---: |
| advance.ts | 88.01% | 33.44% | 89.59% |
| finish-report.ts | 92.75% | 0.00% | 92.75% |
| pipeline.ts | 82.46% | 44.83% | 88.11% |
| report.ts | 95.88% | 65.33% | 96.60% |

| Function or constant | Explorer survivors | Vitest survivors |
| --- | ---: | ---: |
| advance.ts · blockerQuestion | 1 | 1 |
| advance.ts · firstLane | 0 | 9 |
| advance.ts · nextQuestionNumber | 0 | 3 |
| advance.ts · oneLine | 0 | 1 |
| advance.ts · planAdvance | 28 | 120 |
| advance.ts · planInvalid | 2 | 13 |
| advance.ts · recordedLane | 7 | 41 |
| advance.ts · stashNote | 0 | 17 |
| advance.ts · subject | 0 | 5 |
| advance.ts · withBlocker | 0 | 1 |
| finish-report.ts · finishReport | 5 | 69 |
| pipeline.ts · LIGHT_PIPELINES | 0 | 14 |
| pipeline.ts · PIPELINES | 0 | 1 |
| pipeline.ts · activeMergeFailures | 12 | 35 |
| pipeline.ts · answeredRoundQuestions | 4 | 19 |
| pipeline.ts · backRefusal | 0 | 8 |
| pipeline.ts · changesFiles | 15 | 0 |
| pipeline.ts · compareStarts | 10 | 0 |
| pipeline.ts · hasImplementerRecord | 0 | 7 |
| pipeline.ts · hasSpecFinding | 0 | 2 |
| pipeline.ts · implementerRan | 2 | 11 |
| pipeline.ts · isBuildRecord | 3 | 13 |
| pipeline.ts · isBuildStage | 0 | 6 |
| pipeline.ts · isHandoff | 4 | 4 |
| pipeline.ts · laneOf | 3 | 16 |
| pipeline.ts · missingStartEvidence | 2 | 0 |
| pipeline.ts · nextStage | 1 | 13 |
| pipeline.ts · pipelineOf | 0 | 1 |
| pipeline.ts · routeOf | 12 | 77 |
| pipeline.ts · testerDocuments | 22 | 48 |
| pipeline.ts · testerPending | 0 | 7 |
| pipeline.ts · writerDocuments | 0 | 1 |
| report.ts · SPEC_FINDING_FOLLOW_UP | 0 | 1 |
| report.ts · approvalGap | 0 | 2 |
| report.ts · checkReport | 12 | 80 |
| report.ts · couldNotRun | 0 | 15 |
| report.ts · documentProblems | 1 | 43 |
| report.ts · extractReport | 15 | 30 |
| report.ts · followsHandoff | 2 | 0 |
| report.ts · givesUpBuild | 0 | 6 |
| report.ts · handoffCandidate | 0 | 33 |
| report.ts · handoffProblems | 0 | 4 |
| report.ts · implementerPathProblems | 0 | 4 |
| report.ts · proofProblems | 0 | 82 |
| report.ts · protectedProblems | 0 | 1 |
| report.ts · recoverSummary | 6 | 8 |
| report.ts · stagePaths | 0 | 4 |
| report.ts · testerClaims | 1 | 21 |
| report.ts · treePasses | 1 | 0 |
| report.ts · under | 2 | 3 |

`npm run models` (default, without `--mutation`) takes about 9 s (8.3 s of exploration; it took about
2 s before) for stage order: 7,295 breadth-first states, 66,544 transitions, 72 witnesses.

## What raised the explorer's score

The explorer reached admission only through the reports a role would send next, one stage at a
time. Its inputs now include, for every distinct kind of state (the running role, the ticket type
and lane, build stage, scenario delta, hand-off and tester history), a sweep of **leaf inputs**
that are checked against the rule text and never explored further (`models/explore`,
`models/pipeline/stage_order.faults.ts`). Each fault is one change to a clean report, judged as the
clean report's problems plus the one problem the rule gives. All expected problems are in the new
append-only `models/pipeline/stage_order.admission.invariants.ts` and cite their rules.

| Leaf inputs | Expected from |
| --- | --- |
| report names another role, ticket or stage; blocked without a blocker; done with one; blocker marks `tests` and `external`; assumed preferences; cited IDs that exist | PIP-004/R1–R3, R9, R14, S4–S12, S23, S31 |
| verdict and findings on roles that do not review; marks, classes and gap words on findings; spec-review cites and marks; checklist on other roles | PIP-004/R5–R8, R13, S13, S18–S22, S29, S30; PIP-007/R9 |
| lint errors, changed paths, stubs left, protected files, unmarked tester code | PIP-004/R4, PIP-005/R1–R4, S1–S14 |
| mutations for each scenario the ticket changes, earlier rounds, build stages | PIP-019/R1, R5, S1, S3, S5, S6 |
| documents of a spec-writer or tester; claims and the proof run of a tester or build stage | PIP-006/R10, R11, PIP-024/R3, PIP-033/R1 |
| test results owed: not run, no results, failing, silent, uncovered scenarios, unknown names, test first | PIP-006/R1–R5, R9, PIP-022/R1, PIP-023/R1 |
| the spec-writer's checklist, removed and retired units, changed rules, taken numbers | PIP-007/R1–R8, S1–S17 |
| raw final messages: no, two, tilde, indented, colon and recovered summaries, YAML errors, schema problems | PIP-003/R1–R7, S1–S21 |
| intake: other ticket, no run here, refusal counts, the third refusal kept, a check that could not run | PIP-018/R2, R3, PIP-022/R1 |
| recorded stages: changed units, flaky tests, blocker questions, stash note, commit subject, invalid report | PIP-008/R2–R4, R9, R11, PIP-021/R11, PIP-025 |
| hand-off candidates and what stops one | PIP-008/R13, S28, S31 |

New breadth-first inputs are a build-lane start with a scenario delta, a spec-writer that lists
documents, a build stage's mutations, mixed reviewer findings and a tester with a stub left. New
postconditions check routing after a review (PIP-001/R3, R5–R7, R12, PIP-014/R6), the stage after
a finished stage, resuming a blocked stage, the lane a record holds (PIP-021/R2–R4), the merge
reopening's excuse (WSP-010/R4, R5) and the text of a refused `--back implementer` (TKT-006/S22).
Pinned traces cover histories from before the rules (a hand-off on a pipeline with no tester, a
reopened implementer) and a limit answered for one reviewer role, not the other.

Two pure groups are plain Vitest tests under `tests/models/` instead, because they are predicates
and helpers over plain inputs (no history, no report), and a table of inputs checks each term of
their rules directly, which exploring whole tickets would not: `changesFiles`, `missingStartEvidence` and `compareStarts` (PIP-002/R2, PIP-027/S8),
which only `spec plan` and `spec merge` call, and `treePasses` and `followsHandoff` (PIP-008/R14).

## Survivors

Every explorer survivor is classified below: killed by the unit tests (covered outside the
explorer), equivalent, outside the checks, or a real gap where the rules are silent. No survivor is
left unclassified. The 36 ignored mutants are left out of every score.

| Class | Mutants |
| --- | ---: |
| Survive the explorer | 173 |
| of those, killed by the Vitest suites (covered outside the explorer) | 41 |
| survive both suites | 132 |
| equivalent (explained below) | 114 |
| outside the checks (no rule or no input to assert) | 3 |
| real gap: the rules are silent (candidate findings M1–M6 in FINDINGS.md) | 15 |

### Killed by the unit tests only

| Function | Mutants |
| --- | ---: |
| `advance.ts · planAdvance` | 5 |
| `pipeline.ts · changesFiles` | 15 |
| `pipeline.ts · compareStarts` | 10 |
| `pipeline.ts · missingStartEvidence` | 2 |
| `pipeline.ts · routeOf` | 2 |
| `report.ts · checkReport` | 4 |
| `report.ts · followsHandoff` | 2 |
| `report.ts · treePasses` | 1 |

### Confirmed equivalent survivors

IDs refer to the unchanged sources at this branch. The equivalence holds for the units' typed inputs and for what the report parser and admission let through.

| File and IDs | Mutants | Reason |
| --- | ---: | --- |
| `advance.ts` 8–12, 15, 18 | 7 | A blocked review carries no verdict (PIP-004/R14) and an approval no marked finding (PIP-004/R6), so admission leaves nothing for these terms of the widening test to separate. |
| `advance.ts` 61 | 1 | The private question builder receives a blocker citation array from every caller, so the fallback is unreachable. |
| `advance.ts` 84, 209 | 2 | A hand-off is only a blocked report (PIP-008/R13), so the second blocked test of the hand-off flag, and the done branch that follows it, cannot differ. |
| `advance.ts` 106, 125, 131, 133, 134, 142–144, 152, 171, 178, 180–183, 186, 189, 193 | 18 | The report parser always sets checklist, documents and mutations (PIP-003/R1), admission refuses them on any other role or result (PIP-004/R7, PIP-006/R11, PIP-019/R1), and a record key left undefined is not written, so the terms of the entry's conditions cannot differ. |
| `advance.ts` 314 | 1 | A lane key left undefined is not written to the ticket, so recording it as undefined is the same record. |
| `pipeline.ts` 449, 461, 463 | 3 | laneOf: a bug or task has no lane in its frontmatter or its records (PIP-021/R1), and a started lane of full returns full either way. |
| `pipeline.ts` 488, 489, 493 | 3 | The first record is not a build record (its empty prefix has no lane), and a parsed history is dense. |
| `pipeline.ts` 510, 512 | 2 | A reopened implementer entry, or a build record that blocked, is never the only implementer record of a ticket whose tester then runs: the reopening follows a done stage. |
| `pipeline.ts` 547, 550, 558, 561, 563, 565, 567, 569–571, 573, 575, 578, 580–583, 585, 587, 588, 591, 594 | 22 | Documents are kept only on a proposal's done spec-writer and tester records (PIP-006/R11, PIP-008/R11), and a tester record after an implementer record never holds them, so the early return, the slice bounds, the implementer terms and the empty fallbacks select the same record. |
| `pipeline.ts` 607, 609, 615, 622, 624–626, 632–635, 638 | 12 | activeMergeFailures scans a dense history; only implementer entries carry merge failures (WSP-010/R2), and no stage between a reopening and its implementer dismisses it differently. |
| `pipeline.ts` 657–659, 662, 673–675, 678 | 8 | Only an overseer question asks for changes, with fixed text, and hand-off blockers are kept only on a blocked implementer record (PIP-008/R13). |
| `pipeline.ts` 711, 742, 763–765, 768, 863, 896, 897, 903, 904 | 11 | Fallbacks and defaults the route never reads: callers pass the questions, every pipeline has a first role and ends with the reviewer, a passed mark is only on a done tester (PIP-008/R14), and the fix after a round goes to review in every lane (PIP-001/R3). |
| `report.ts` 915, 920, 929, 931, 933, 934, 1006, 1014 | 8 | Summary recovery for one line: a continuation, a missing summary line or an empty value leaves the original YAML error, which is the problem reported either way (PIP-003/R7). |
| `report.ts` 951, 965, 980, 981, 998 | 5 | A parsed Markdown block that starts with a report fence is a code block with a first line, so these terms and fallbacks cannot differ. |
| `report.ts` 1045, 1046, 1052, 1060 | 4 | The schema's issue paths are at most two levels deep, so the messages for deeper paths and the join of a one-key tail cannot arise (PIP-003/R2). |
| `report.ts` 1379, 1382, 1413, 1473, 1748, 1818 | 6 | Fallbacks for a hand-built report or an empty list that the report parser and the admission order never leave unset; countErrors ignores a string standing in for an error, and a code path equal to the marker text cannot occur. |
| `report.ts` 1551 | 1 | Claims reach only the tester branch of testProblems, so passing them to an implementer changes nothing. |

### Outside the checks

| File and IDs | Mutants | Reason |
| --- | ---: | --- |
| `advance.ts` 76, 305 | 2 | Default arguments of planAdvance and planInvalid that no caller leaves out: the CLI always gives the measured time. |
| `advance.ts` 239 | 1 | A refused hand-off lists several problems only with changed paths or check-command failures, which the fixture has none of, and stage_order.invariants.ts pins the single stub problem. |

### Real gaps: the rules are silent

Each is a candidate finding in [FINDINGS.md](FINDINGS.md#mutation-survivors).

| File and IDs | Mutants | Finding | Question |
| --- | ---: | --- | --- |
| `advance.ts` 278 | 1 | M6 | PIP-001/S8 and S21 give the round-limit question's kind, raiser and text; no rule says what it cites. |
| `report.ts` 983, 985–987 | 4 | M3 | PIP-003 does not say how an unclosed or one-line report fence is read. |
| `report.ts` 1094, 1096 | 2 | M5 | PIP-005 does not say what an empty spec or tickets prefix means (a spec folder at the project root). |
| `report.ts` 1220, 1222 | 2 | M4 | PIP-004/R3 lists units, the ticket and its questions as what an ID may name; the code also accepts a glossary term. |
| `report.ts` 1547 | 1 | M2 | PIP-007/R5 asks every done spec-writer report for its checklist; the code skips it for a task, which has no spec stage (PIP-005/R2). |
| `finish-report.ts` 323, 382–385 | 5 | M1 | PIP-018/R3 says session intake keeps the third refused message; no rule says when the finish hook, whose finishReport has no terminal argument, keeps one. |

The score without the equivalent survivors (114 of 1,871) is 96.64% for the explorer and 98.98% for
the union; the explorer's own 90.75% counts them as misses. The pure helpers a rule describes but
the explorer's tickets never feed (`changesFiles`, `compareStarts`, `missingStartEvidence`,
`treePasses`, `followsHandoff`) have Vitest tests under `tests/models/`; their mutants are in the
table of unit-test kills above, not among the survivors.

## Notes on the runs

- Two explorer mutants time out, and one Vitest mutant: `pipeline.ts` 610 and 611 turn the backward
  scan of `activeMergeFailures` into a loop that never ends (`i < 0` on an empty history, `i++`).
  Stryker counts a timeout as detected, which is right for these.
- The timeout was raised to 120 s plus six times the dry run (it was 15 s plus three times): the
  explorer takes about 9 s a run and the machine is shared, and a slow but honest run must not be
  counted as a kill. An earlier round of runs overlapped a second Stryker on the same sandbox
  and counted 84 spurious timeouts; it was discarded, and every figure here comes from one Stryker
  at a time.
- The explorer suite takes about 13 minutes on 8 parallel workers and the Vitest suite about 12;
  the explorer figures are from the run of the last commit before this document, and the Vitest
  figures from the full run a few commits earlier (nothing in `src/` or `tests/` changed after it,
  so the Vitest result holds).

## Coverage outside the explorer

The regular runner prints its I/O boundaries with their rule IDs. After this round the explorer
reaches `finishReport` in every mode (intake, hook and could-not-run), `planAdvance` with stash,
flaky and hand-off options, `planInvalid` with a stash, and all of `checkReport` and the admission
helpers, through fault inputs. What it still does not reach, by construction of its inputs:

| Code | Not reached |
| --- | --- |
| `pipeline.ts` | `changesFiles`, `missingStartEvidence` and `compareStarts` (checked in `tests/models/`); history shapes the report parser and admission cannot produce (equivalent survivors above). |
| `advance.ts` | default arguments of `planAdvance` and `planInvalid`; a refused hand-off with more than one problem. |
| `finish-report.ts` | the finish hook's keep rule, which no rule states (M1). |
| `report.ts` | an unclosed or one-line report fence (M3), an empty spec prefix (M5), a glossary term as a cited ID (M4), a task's checklist (M2). |

The separate hand-mutant check (`node --import tsx models/hand-mutants.ts`) kills all three
targeted routing changes: an early review-limit boundary, removal of tests-finding routing and
removal of marked-finding widening.


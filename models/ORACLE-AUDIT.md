# Oracle audit: `stage_order.admission.invariants.ts`

Every invariant and witness of the file that held the admission oracles (it was
`stage_order.invariants.more.ts`, which `specGlobs` and the append-only guard did not see), checked against
the rule **text** it cites, not against `src/`. PLAN principle 4: rules from the text, not the code.

- Rule text read from `spec/modules/pipeline/features/PIP-0xx-*.md` at this branch (`b416bc55`), plus INV-003, WSP-010, TKT-006.
- Code was read only to answer "does the code differ from the text" for the (b) and (c) items (repro: `npx tsx models/repro/oracle_audit.ts`).
- Nothing in `src/` or `spec/` was changed.

## Verdicts

- **(a)** the oracle follows the text: what it accepts or refuses, and any message the text spells out.
  A refusal message that no sentence of the text spells out (it is the code's wording) is still (a) and carries `w`.
  It is listed under "Wording" below: if the code changed its words, the oracle would follow without anyone reading a rule.
- **(b)** the oracle adds behaviour the text does not state (read off the code or chosen by the oracle's author), or stays silent where the text speaks.
- **(c)** the oracle contradicts the text.

A verdict is the worst verdict of any case an oracle judges. Cases are the inputs of `stage_order.faults.ts`.

| | (a) | (b) | (c) |
|---|---:|---:|---:|
| invariants (31), after the fixes of this branch | 19 | 12 | 0 |
| invariants (31), before the fixes | 19 | 10 | 2 |
| witnesses (19) | 19 | 0 | 0 |

The two (c) invariants are the two that failed `npm run models`: I17 and I30 below. Both now follow the text and keep (b) cases, so they count as (b) after the fixes.
No (c) remains. No (b) item is a confirmed code bug. Two are candidate code differences from the text (OA1 blank hunks, OA2 padded Follow-up), one is a latent defect of an oracle (OA4), three are spec gaps (OA5 to OA7), and OA3 (words inside words) was noticed while reading R5. They are in `FINDINGS.md`, section "Oracle audit".

## Invariants

| # | Oracle (invariant) | Rule text it implements | Verdict |
|---|---|---|---|
| I1 | a report names its stage and its ticket | PIP-004/R1 "Every rule about paths and tests applies to the role whose stage is running, not to the role the report names." S4 "the report says role tester, but this stage is implementer"; S5, S6 messages | a (`w`: S6 gives one wording for status open; the other statuses reuse it) |
| I2 | a blocked stage has a blocker and a done one has none | PIP-004/R2 "A blocked stage has at least one blocker, and may leave uncommitted changes for `ticket advance` to keep; a done stage has no blockers." S7, S8, S9. PIP-007/S21 "(a) done or a blocked spec-review report ... the spec-review edits no files" | a |
| I3 | a blocked review sets no verdict and no findings, by report | PIP-004/R14 "A blocked report of the reviewer or the spec review holds no verdict and no findings, whatever the ticket's type ... gives one problem" + S13 for the other roles | a |
| I4 | only a review role sets a verdict or findings | PIP-004/S13 "only the reviewer and the spec review set verdict and findings"; R8 puts the class rule on the review roles only | a |
| I5 | only the implementer on a proposal or bug marks a blocker tests | PIP-004/R9 "A blocker with tests true is accepted only in a blocked implementer report on a proposal or a bug, a build stage's aside (PIP-021/R12), and never with external true; each blocker that breaks this gives one problem." S23 | a |
| I6 | every ID a report names exists and an assumption is an open preference | PIP-004/R3 "Every ID in changed, in a blocker's cites or in a finding's cites is a unit of the spec, the ticket itself, or one of the ticket's questions." S10 to S12 | b (b1 below) |
| I7 | only the spec-writer gives a checklist | PIP-004/R7 "Only a spec-writer's report may hold checklist entries; a report of any other role that holds one is refused, whatever its result." | a |
| I8 | mutations are the tester and build stage's, one for each scenario changed | PIP-019/R1 "A done tester report on a proposal or a bug holds a Mutation for every scenario the ticket changes that no earlier round names one for ... A mutation for a scenario the spec does not have is refused ... Only a tester report, or a build stage's (R5), may hold mutations ... whatever its result." R5 "a report that gives up its lane aside" | a (`w`: the two message texts are not in PIP-019) |
| I9 | only a done spec-writer or tester on a proposal lists documents in scope | PIP-006/R11 "Only a done spec-writer stage or a done tester stage with no implementer stage in the ticket's history, both on a proposal, may list scenarios in documents. Each scenario must be one the branch added or changed ...; one problem per ID." S31 "says why that stage cannot list documents" | a (`w`) |
| I10 | lint errors refuse a done stage | PIP-004/R4 "Lint errors refuse a done stage ...; warnings do not." S14 (first 5, "; and <n> more"); PIP-021/R10 a build give-up is checked as a blocked report | a |
| I11 | changed paths fit the role | PIP-005/R1 to R3 and S1 to S14, INV-003; PIP-006/R6 "On a proposal, every hunk the tester makes to a file under codeGlobs ... adds a line holding SPEC-STUB; on a bug none may change" | b (b2, b3 below) |
| I12 | findings name their class, marks need changes, spec reviews cite what exists | PIP-004/R6 "A finding marked spec: true or tests: true is accepted only with verdict changes ... A finding may carry both marks." R8 class; R13 bug or task; PIP-007/R9 "Each spec-review finding, under either verdict, cites at least one ID, each ID a unit of the spec or a question of the ticket ..., and carries neither spec nor tests true" | b (b4, b5) |
| I13 | an approval names no gap | PIP-004/R5 "A reviewer's report with verdict approve is refused when its summary or a finding holds, in any case, one of the words 'does not', 'doesn't', 'not implemented', 'missing' or 'TODO' ... A finding whose text starts with 'Follow-up:' is optional by definition and is not checked." | b (b6) |
| I14 | a spec-writer on a ticket with no spec stage is refused for it | PIP-005/R2 "a spec-writer stage on a bug or a task is refused, and so is any spec change on a task by any role but the implementer". S8, S9 "the only problem is 'only proposals change the spec; BUG-301 is a bug'" | b (b7) |
| I15 | a proof run shows what the build must change and what documents claim | PIP-024/R3 "each scenario the branch added or changed ... has at least one failing test, and every failing test of it has failureKind 'assertion'; one that fails as 'error', or with no failureKind, is refused, one problem per test". PIP-033/R1 "Each claimed scenario must have at least one passing test and no failing test in the proof run; for a changed scenario at least one passing test must itself be added or changed by the branch" | a (`w`) |
| I16 | a done spec-writer reports its checklist, removals and changed rules | PIP-007/R1 to R8, S1 to S17 (checklist items, tombstones, retired, a changed rule needs a changed scenario); R11 screen numbers | b (b8) |
| I17 | a done stage has the test results it is owed | PIP-006/R1, R4, R5, R12; PIP-022/R1; PIP-023/R1; **PIP-006/R13** "An entry of type StageCheckCommand runs for every done role in the configured order, observing the build give-up exception (PIP-021/R10) ... A nonzero exit or execution failure refuses the report" | **was (c)**, fixed; now b (b9) |
| I18 | a recorded stage accumulates changed units and turns blockers into questions | PIP-008/R2 "Each blocker of a blocked report ... becomes a question on the ticket, raised by the role, with no default and no answer: of kind 'external' when external is true, else 'blocker'". R3 "A done stage adds its report's changed units". R9 stash sentence. PIP-021/R11, PIP-032/R5, PIP-025 | b (b10 to b12) |
| I19 | intake binds a report to its run, counts refusals and keeps the third | PIP-018/R2 "Intake binds to the requested ticket's running role; a different ticket or role is refused and never saved for the named ticket." R3 "Refusals ... return problems and attempts 1 through 3 ...; the third refused message is kept". PIP-022/R1 | b (b13) |
| I20 | a report refused for good blocks the ticket on a question listing the problems | PIP-008/R4 "A report that was read but fails its checks blocks the ticket with a question listing the problems, records a blocked stage, and commits nothing". S (PIP-008) "summary 'invalid report', verdict null, assumed []"; PIP-021/R2, R11 | a (`w`: the question's sentence is the scenario's) |
| I21 | a tester report is held to the documents claims of the spec-writer and of its own eligible list | PIP-006/R10 "each claim in the latest done spec-writer stage's documents or the current eligible tester report is provisional"; R11 | a |
| I22 | a blocked report is a hand-off only on the terms of PIP-008/R13 | PIP-008/R13 "A blocked implementer report on a proposal or a bug whose every blocker has tests true is a hand-off, unless the history already holds two implementer records with blockers, or the stage's changes fail a check a done implementer stage gets, failing tests aside: the path rules, each command of checkCommands and the SPEC-STUB check"; PIP-021/R12 | a |
| I23 | a recorded stage holds the lane PIP-021 says | PIP-021/R2 "Recording the first stage keeps it in that record's lane when 'docs', 'tests' or 'build' (or 'full' when that stage moves the ticket out, R3). From then on the lane is the first record's lane, or 'full' when it has none"; R4 | b (b14) |
| I24 | the fix after a review round returns to review | PIP-001/R3 "the implementer runs (R12), then the reviewer again, skipping every other stage"; PIP-021/R8 | a |
| I25 | a reviewer's changes go where the findings send them | PIP-001/R3, R5, R6, R12: spec finding to the spec-writer (bug: tester), tests mark to the tester, else implementer unless no tester finished; limit "more than 2 times"; PIP-014/R6 documented scenarios; PIP-002/R8 answered round questions | a |
| I26 | a finished stage hands over to the next stage of its lane | PIP-001/R1 "after a done stage the next is the one that follows its role in this order"; R7 spec-review approve; R9 lane; PIP-021/R1 | a |
| I27 | a blocked stage resumes after its blocker is answered | PIP-001/R2 "After a blocked stage, the same role's stage runs again, a hand-off (R8) and a build stage that gives up its lane aside"; R12 | a |
| I28 | a refused --back implementer says why | TKT-006/R4 + S22 "PROP-206 runs a tester stage and none has finished: tests come first, so go back to tester, not implementer" | a |
| I29 | a merge reopening excuses test first only until an implementer or reviewer finishes | PIP-001/R12 "Not held by it: ... a merge reopening with what resumes it (WSP-010/R2)"; WSP-010/R4 "Until a done implementer or reviewer follows the merge reopening" | b (b15) |
| I30 | a final message is read as PIP-003 says | PIP-003/R1 to R8, S1 to S21; **R2 "A report that cannot be read gives one problem and no other check runs."** | **was (c)**, fixed; now b (b16) |
| I31 | a check says ok exactly when it gives no problem | PIP-004/S1 "report ok", S3 "ok true, problems []" | a |

## Witnesses

| # | Witness | Rule | Verdict |
|---|---|---|---|
| W1 | a message with two report blocks is refused | PIP-003/S4 "the final message has 2 report blocks; end with exactly one" | a |
| W2 | a colon in a one-line summary is recovered | PIP-003/R7, S19 "the report is read again with that line quoted" | a |
| W3 to W19 | `refusal reached: <group>`, one for each of the 17 groups of cases I1 to I17 | the same sentences as the group; each fires when a case of the group expects a non-empty list of problems and the code gives exactly it | a, each reached by the case that `npm run models` prints: frame.role, blockers.none, blocked-review.verdict, verdict.stray, tests-blocker.one, cites.changed-missing, checklist-other.done, mutations-other.done, documents.done, lint.errors-1, paths.test, review.no-class, gap.summary "does not", offstage.clean, proof.claim-fails, writer.checklist-missing, tests.not-run |

The witness for I17 is changed by the fix: its predicate shares the group's `expect`, so it stays reached by `tests.not-run`.

## The (c) items, fixed

**c1 · I30, `missing-keys`, `two-problems`, `bare-values`** (rule PIP-003/R2).
Oracle: several problems, one for each faulty key (for example `report ticket: `, `report result: `, `report summary: ` for a report with only a role).
Text: "A report that cannot be read gives one problem and no other check runs"; the Intent says "gets one problem that says what to fix".
Code: commit `87bf258a` ("an unreadable report gives one problem, the first schema issue") fixed `extractReport` to R2; the oracle had been fitted to the earlier code.
Now: exactly one problem, starting `report <key>: ` with `<key>` any one of the faulty keys. The text does not say which of several faults is named, so the oracle does not either (`bare-values` had the same fault and was masked by the failure of its neighbours).

**c2 · I17, `tests.check-problems`, `tests.check-problems-two`** (rule PIP-006/R13).
Oracle: the check commands' problems are expected for the tester and implementer only (any other role: `[]`), and not judged for a build stage.
Text: PIP-006/R13, added with `format.StageCheckCommand` by commit `f53467b1` ("support spec-owned globs and all-stage check commands"): "An entry of type format.StageCheckCommand runs for every done role in the configured order, observing the build give-up exception (PIP-021/R10). A nonzero exit or execution failure refuses the report". PIP-006/S22: a done reviewer or spec-writer report runs no command "and the configured commands are strings".
Code: `checkReport` pushes `ctx.checkProblems` for every done role that does not give up a build (`p.push(...(ctx.checkProblems ?? []))`, moved out of `needsTests` by the same commit).
Now: any done role gets the problems; a build stage that reports `lane: full` gets none; a build stage that stays in its lane gets them.
The harness hands `checkProblems` in already worked out by `checkCommandProblems`, so what is checked is that `checkReport` refuses a done report of every role with them. The command runner is covered by `tests/cli/check-commands.test.ts`, not by this oracle.

## The (b) items

Rule and what the code does now. Anything marked **finding** is in `FINDINGS.md` "Oracle audit".

| # | In | Oracle says | Text | Code now | Result |
|---|---|---|---|---|---|
| b1 | I6 | `assumed: [{ new: ... }]` is accepted with no condition; a cite of a glossary term is not asserted either way (`cites.assumed-new`) | PIP-004/S12 is about `question:` assumptions only; R3 lists units, the ticket and its questions | accepts a `new:` assumption; accepts a glossary term as a cite (M4) | silence in the text; M4 already open |
| b2 | I11 | a hunk of the tester that adds only blank lines in code is accepted (`hunk.removed.length === 0 && hunk.added.every(blank)` skips it) | PIP-006/R6 "every hunk the tester makes to a file under codeGlobs and not under testGlobs adds a line holding 'SPEC-STUB'" | `unmarkedChanges` skips it ("A blank line between stubs changes nothing") | **finding OA1** |
| b3 | I11 | an implementer path under none of spec, tests, code, protected is not judged (`return null`) | PIP-005/S1 title "The implementer changes code only"; R1 and INV-003 refuse spec and test files only | passes such a path | M7 already open; unjudged, nothing asserted |
| b4 | I12 | two findings with a spec mark give `a finding marked spec: true needs verdict changes` once; spec-review marks give one problem, not one for each finding | PIP-004/R6, S19; PIP-007/S20 say "a finding with ... gives" | one problem for each report | text silent on repeats (cites say "one problem per ID") |
| b5 | I12 | a blocked **reviewer** that leaves files changed is accepted; a blocked **spec-review** is refused (`review.paths-blocked`) | PIP-004/R2 "A blocked stage ... may leave uncommitted changes"; PIP-007/S21 refuses a blocked spec-review; INV-003 "The spec review, the reviewer and the overseer change nothing" and "every other blocked stage's changes ... are stashed" | as the oracle | text conflicts between R2 and INV-003 for the reviewer; **finding OA6** |
| b6 | I13 | `  Follow-up: ...` with leading spaces is still a Follow-up (`gap.padded-follow-up`) | PIP-004/R5 "A finding whose text starts with 'Follow-up:'" | `approvalGap` trims the start of the text | **finding OA2** (also: lower-case and inner "follow-up" are checked, which follows the text) |
| b7 | I14 | on a **bug** a done spec-writer with no checklist gets the seven "has no entry" problems besides the stage problem; on a task none is judged (`offstage.no-checklist`) | PIP-007/R5 "A done spec-writer report holds exactly one ChecklistItem for each of C1 ... C8"; PIP-005/S9 "the only problem is 'only proposals change the spec; BUG-301 is a bug'"; PIP-007/S10 "a bug or a task in any stage ... none of these checks runs" | asks bugs for the checklist, not tasks (`ticket.data.type !== 'task'`) | M2 covers the task; the bug side is **finding OA5** |
| b8 | I16 | `writer.taken` expects `UI-004 is also new on ticket/PROP-9, whose spec stage is recorded; take UI-005`; `writer.taken-two` expects `one`, `two` | PIP-007/R11 "The problem is '<ID> is also new on ticket/<ticket>, whose spec stage is recorded; take <next ID>, or wait for <ticket> to merge'" | the harness injects the strings (`ctx.takenNumbers`) and `checkReport` copies them; the real message (`src/cli/lint-base.ts:67`) has the `, or wait for ... to merge` tail | oracle text is not R11's; it checks pass-through only. R11's text is exercised by the CLI tests, not here |
| b9 | I17 | `exit ?` for an unknown exit status; `the test command failed to start`, `the run timed out`, `the selected tests could not be configured`, `the test command was not run` | PIP-022/R2 "the reason is 'the test command timed out after <n>s'"; PIP-006/R12 gives the failure detail form, not these words | the harness injects the reasons (`TestRun.error`) and the code copies them | wording is the harness's; nothing in the text pins `exit ?` or `was not run` |
| b10 | I18 | the changed list is the union, deduplicated and sorted with the default string order | PIP-008/R3 "adds its report's changed units ... to the ticket's changed list" (no order, no mention of duplicates) | `planAdvance` sorts with `compareIds` (`PRV-001/S2` before `PRV-001/S10`); the default sort puts `S10` first | **finding OA4**: a latent defect of the oracle; no fixture has a two-digit number |
| b11 | I18 | `flakyTests` is kept only by a done record; a blocked one keeps none | PIP-032/R5 "When a stage is accepted and recorded, keep the names in StageRecord.flakyTests" | as the oracle | "accepted" is ambiguous for a blocked stage |
| b12 | I18 | a question's text gets a full stop added when it has none, before the stash sentence | PIP-008/R9 "the last question the stage adds says where its changes are kept"; the sentence is in the scenario | adds the stop | `w` |
| b13 | I19 | a refused message counts `bounced: 1`; a bound run's refused message with `terminal: true` is kept from attempt 3; `couldNotRun: true` (harness switch) is trusted as true | PIP-018/R3 "attempts 1 through 3 ...; the third refused message is kept"; PIP-022/R1 | as the oracle | the counters `bounced` and `checked` are not in the text; the hook's retry rule is left unjudged on purpose (M1) |
| b14 | I23 | the record of a full-lane ticket never holds a lane, and a later record of a light-lane ticket holds none, whatever the report says | PIP-021/R2 states only the first record's lane and "From then on the lane is the first record's lane, or 'full' when it has none"; INV-013 "A record with lane 'full' keeps the ticket in the full lane for good" | as the oracle | text silent on what a later record holds |
| b15 | I29 | the excuse ends when a done implementer or reviewer follows the reopening | PIP-001/R12 "a merge reopening with what resumes it (WSP-010/R2)"; WSP-010/R4 gives the span for the brief | as the oracle | WSP-010/R4's span is borrowed; PIP-001/R12 does not state when the excuse ends |
| b16 | I30 | an indented fence, a fence with a space before `report` (`` ``` report ``), and a summary line with a tab after the colon are all read | PIP-003/S1 (tilde fence) and R7; nothing on indentation or the info string | read as the oracle says; `` ```reports `` is refused | text silent; consistent with CommonMark |

### Wording the oracle takes from the code

Where a message appears in a scenario, the oracle follows the scenario. Where none does, the oracle holds the code's wording and so
changes only if the oracle is changed: I9 (`only a done spec-writer or tester on a proposal can list documents; ...`, `the tester cannot list documents after an implementer stage`),
I8 (`the report names no wrong implementation for <S>; ...`, `mutations names <S>, which is not in the spec; ...`), I15 (every proof message, `(<file>: <message>)` after a missing run),
I20 (the question sentence; PIP-008's own scenario shows it), I18 (the stash sentence), I19 (`this run is <ID>, the report names <ID2>`, `no <role> stage runs in this tree, ...`), I17 (see b9).

## Not covered by any oracle

Text a reader would expect an oracle for, and none exists: PIP-005/R4 (untracked paths of the worktree's setup) and S15 / R5 (`specGlobs` take precedence over test and code globs);
PIP-007/S7 and R4 (screens, rewording); PIP-004/S15 (reviewer's verdict messages: only through I12), S17 (unknown role), S24 to S28 (`--report-file`, stderr line);
PIP-003/S13 for a documents value that is not a list (`documents-bad` is a list with a bad item; the code agrees with S13, `OA5` control in the repro);
PIP-006/R7 (the command runner itself, tester refusal only for failures on files under `testGlobs`); PIP-006/R2 and R3 for lane `tests` cases other than through `implementerRan`.
These are the stage-order explorer's blind spots, not defects.

## What this branch changed in the oracles

| Definition | Change | Rule | Why |
|---|---|---|---|
| invariant "a final message is read as PIP-003 says" | `missing-keys`, `two-problems`, `bare-values` expect one problem naming any one faulty key | PIP-003/R2 | c1 |
| invariant "a done stage has the test results it is owed" | `tests.check-problems*` expect the problems for every done role, build give-up excepted | PIP-006/R13 | c2 |
| witness "refusal reached: a done stage has the test results it is owed" | follows the invariant's expectation | PIP-006/R13 | same |

No other definition was touched. The file was renamed and its groups written out as one object each with a literal name, because the guard reads only literal arrays named `invariants` and `witnesses` (`models/guard.ts`); the oracles' bodies were not edited in that commit.

## Resolved on `model/hygiene`

Every finding of the table above was settled by the lead's decisions; each resolution is stated in [FINDINGS.md](FINDINGS.md) with its commit.

- b2 (OA1) `1ccb1b2b`: PIP-006/R6 and S13 now exempt a hunk of only blank lines. b6 (OA2) `aefb7b8e`, `3f427354`: PIP-004/R5 and S29 say "after any leading whitespace".
- OA3 `b9889875`, `3f427354`: the gap words match whole words (code fix, PIP-004/R5, S18).
- b10 (OA4) `8af5452d`: the oracle sorts the changed list with `compareIds`.
- b7 (OA5) `6f72d441`: PIP-007/R5 and S28 state which ticket types owe the checklist.
- b5 (OA6) `c6f0dc8c`: a blocked reviewer that leaves changed files is refused (PIP-004/R15, S32); the oracles `review.paths-blocked` and `blockers.blocked-keeps-changes` follow, so b5 now agrees with the text.
- OA7 `82086816`: PIP-006's Intent names the all-stage check commands.
- `npx tsx models/repro/oracle_audit.ts` exits 0.

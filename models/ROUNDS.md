# Fewer review rounds: what the findings say, and what a check can catch

Stream U3 of the review 2 synthesis (PLAN.md). Question: which of the findings that send a proposal back can the
writer's or tester's own `check-report` refuse deterministically, and how many rounds would that save?

## Result in four lines

1. **Little of what sends work back is checkable.** Of 338 blocking findings in the last 60 proposals, the types a
   machine can decide from the stage's own files are about 5% (19: ledger and neighbour accounting). The rest are
   contradictions, missing cases, tests that cannot fail and code defects, which need judgement or a run.
2. **Reviewers enforce even those inconsistently.** The obvious check, "the C1 answer must account for every feature
   `spec impact` reaches", would refuse 49 of the 71 stages a spec review approved. A check that passes the
   false-positive bar has to be narrower than what a reviewer sometimes asks for.
3. **Two checks pass the bar and are built** (PIP-038): the report's `changed` list against the branch's edits, and a
   C1 `na` against what `spec impact` reaches. False positives: 2 of 71 approved stages (2.8%), 0 of the 15 approved
   in the first round. They catch 4 of 16 stages that had a matching finding. **Rounds saved on the mined set: 0
   strictly** (no round had only those findings); 6 of 338 blocking findings avoided in the replay, 19 at most; see "Expected effect".
4. **No third check cleared the bar.** Ten candidates were tried and are listed below with their measured numbers, so
   nobody repeats them. The levers that remain are not checks of the report text: a mutation check of the ticket's
   changed lines (23 reviewer rounds are "a test cannot fail", 8 of them with nothing else), and rules about the round
   itself (follow-ups are half of all findings).

## Method

Data: `tickets/*.md` history of the 60 latest done proposals by first stage (PROP-095 to PROP-212), 704 findings in
118 rounds with verdict `changes` (79 spec review, 39 reviewer); 338 of the findings block, 366 start "Follow-up:" or
"approved:" and do not. `models/_generated/stats-baseline.json` is `spec stats --format json` at spec@c5d6a61f
(172 tickets, 1,374 stages for a minimum of 739; spec review first-round approval 33%, 2.36 rounds; review 58%).

Classification, `models/rounds/classify.ts` (`npx tsx models/rounds/classify.ts tickets.json --sample`): ordered
rules on the finding's text, its class (C1 to C9) and its role give one type each. A random sample of 40 findings read
by hand gave about 30 right labels, the rest in `other` or a neighbouring type, so counts are good to roughly 20%;
the type-level conclusion of checkability does not depend on the borderline labels. The CLI's own classes C1 to C9
are topics, not problem types, and are not used as the types.

Replay, `models/rounds/replay.ts` and `measure.ts`: for each of the 148 spec-writer stages of the 60 proposals the
spec at the stage commit, the spec at its merge base (the base tip the ticket last synced), the ticket and the
checklist are read from Git, and the real functions of `src/core/stage-claims.ts` run on them. The stage's own
`changed` list is the ticket's gain at that commit, apart from the units the CLI adds from the spec delta. Each
stage is paired with the verdict and findings of the spec review that followed it. False positives are counted on
the stages that review approved: all 71, the 15 approved in their first round, and the first 20 in ticket order
(the fixture, `tests/fixtures/rounds/historical.json`).

## The table: types of finding that send work back

Counts for the 60 proposals. "Rounds with it" counts `changes` rounds with at least one blocking finding of the type;
"only it" counts rounds whose every blocking finding is of that type, which is what a check must remove to save the
round.

| # | Type | Blocking: spec review / reviewer | Follow-ups | Rounds with it | Rounds with only it | Checkable by a stage check | Evidence |
|---|---|---|---|---|---|---|---|
| 1 | test cannot fail: a mutation survives, a constant is compared with itself, timing decides | 0 / 40 | 7 | 23 | 8 | partly: needs mutants run on the changed lines, not text | PROP-113 r1 "S17's test cannot tell whether the record is removed"; PROP-127 "Mutation M1 survives" |
| 2 | ordering, race or crash case not specified | 28 / 10 | 40 | 31 | 5 | no | PROP-123 r1 "a user can create an untracked file ... after the initial dirty check" |
| 3 | code defect against a stated rule, reproduced | 0 / 36 | 33 | 25 | 11 | no | PROP-092 r1 "stats.ts:75-77 applies the legacy minimum of 4 ..." |
| 4 | behaviour left unspecified: lifecycle, undefined term, missing edge or error case | 30 / 0 | 47 | 19 | 1 | no | PROP-136 r1 "The sync question's lifecycle is unstated" |
| 5 | stale or inconsistent prose: Intent, glossary, docs, wording | 25 / 5 | 91 | 23 | 4 | partly: an exact sentence edited in one file and left in another; caught 1 of 31 | PROP-176 r1 "The PIP-006 Intent still ends 'Only the spec-writer may list ...'" |
| 6 | checklist answer cites a unit that does not show the claim, or na without ground | 26 / 1 | 23 | 23 | 5 | no (trigger words for C2, C3, C8 caught 0, 1, 2 of 11, 25, 6 findings) | PROP-136 r1 "The C2 answer cites PIP-017/S20 for 'pinned and legacy launchers', but ..." |
| 7 | output not pinned: exit code, message text or stream | 24 / 0 | 23 | 20 | 3 | partly: 7 of 71 approved stages do the same | PROP-107 r1 "Require exit 1 explicitly; non-zero currently permits exit 2" |
| 8 | two units of the spec disagree | 20 / 0 | 13 | 18 | 5 | no | PROP-121 r1 "R2 says the fallback walk skips every node_modules folder, but S12 expects src/node_modules/lib/stream.ts" |
| 9 | scenario cannot be built or tested as written | 17 / 0 | 6 | 15 | 2 | no | PROP-125 r1 "The scenario's Given requires .claude-plugin/notes.md ..., but its final assertion says marketplace.json was the only file" |
| 10 | neighbour accounting: the C1 answer misses what `spec impact` reaches | 11 / 0 | 5 | 10 | 1 | yes for na; no for per-neighbour cover (reviewers enforce it for some stages only) | PROP-115 r1 "The C1 answer cites 19 of the 32 re-verify features" |
| 11 | code adds behaviour no rule states (variable, file, message) | 0 / 8 | 3 | 6 | 0 | partly: a new `SPEC_` variable missing from the spec; 3 cases | PROP-113 r2 "adds three environment values the spec never names" |
| 12 | changed or touches list names units the branch does not edit | 6 / 1 | 8 | 7 | 0 | yes | PROP-139 r1 "The ticket's changed: names PIP-002, PIP-008, ... and the branch edits none of them" |
| 13 | external fact assumed, not verified (C8) | 4 / 0 | 18 | 3 | 1 | no | PROP-119 r1 "Checked on Git 2.52.0 ... a quoted bracket name also matches its neighbour" |
| 14 | other (unlabelled by the rules) | 46 / 0 | 49 | 35 | 11 | no | |

Reading the table:

- The biggest single types are the two that no text check reaches: tests that cannot fail and code defects, 76 of
  the reviewer's 101 blocking findings.
- 47 of the 118 `changes` rounds hold exactly one blocking finding. A check that caught that finding would save
  the round; of the checkable types only one such round exists (PROP-149 spec review 1, neighbour accounting).
- Half of all findings (366 of 704) are follow-ups: they do not decide a verdict but each spends the next writer's
  attention. The writer's brief does not tell them apart from a blocker once it is a `changes` round.

## Candidates tried and rejected

Every candidate was run over the same replay; "approved" is the 71 stages a spec review approved, "clean" the 15 of
them approved in round 1, "hit" a stage with a matching blocking finding that the candidate also flagged.

| Candidate | Refuses approved / clean | Hits | Why it is out |
|---|---|---|---|
| every neighbour `spec impact` reaches is cited or named in the C1 answer | 49 / 71 flagged (8 / 15 clean) | 13 of 21 stages with a C1 finding | reviewers ask for it for some tickets only; refusing it everywhere is noise |
| the same, only for features that must change and are unmentioned | 13 / 71 (1 / 15) | 1 of 10 | too many approved stages |
| the same, as a share of the reach (50% to 100% uncovered) | 11 to 28 / 65 | 2 to 6 of 21 | approved and rejected stages overlap completely |
| invariants applying to a changed contract must be cited | 26 / 71 (1 / 15) | 5 of 13 | the same |
| `changed:` stale entries, counted over the ticket's accumulated list | 27 / 71 | 7 of 12 | the writer cannot remove an entry an earlier report added; fixed by checking the report's own list (built) |
| C2, C3 or C8 `na` while the changed text has trigger words (symlink, lock, Git version) | 6, 7, 11 / 71 | 0, 1, 2 of 11, 25, 6 | the words do not separate the cases |
| rule or invariant added with no scenario that shows it | 0 / 71 | 0 | no stage does it; the writers already cite every rule (lint L023) |
| refusal step with no exit code or quoted text | 7 / 71 (0 / 15) | 7 of 37 loose matches | most matches are not the findings |
| "exits non-zero" with no number | 3 / 71 | 0 of the PROP-107 case | flags approved stages, misses the example |
| sentence edited in one spec file and left verbatim in another | 5 / 71 (1 / 15) | 1 of 31 | duplicated rule text is often meant |
| previous round's cited units left unchanged | 5 / 47 | 3 of 23 | an approval can follow a disputed finding |
| scenario's quoted text must appear in the test file | not measured as sound | | quote pairing and templated messages made it unreliable |
| file paths in spec text must exist | flags approved stages | 0 | scenarios use example paths such as `src/app.ts` |
| a count in the C1 reason ("22 neighbours") must equal the reach | 3 approved stages mismatch (PROP-100, PROP-167, PROP-170) | PROP-115 r2, PROP-134 r1 | the count's meaning is not fixed (features, or features and invariants) |

## What was built: PIP-038

Two work problems at the spec-writer's check-report (PIP-037/R1, reported together with the commands' results):

| Rule | Check | Problem text |
|---|---|---|
| PIP-038/R1 | `ledger`: the report's `changed` names an existing unit the branch does not edit against the merge base (a feature is backed by an edit to one of its scenarios or rules; a contract and its members back each other) | `changed lists 2 units the branch does not edit: A, B; remove them from changed, or make the change` |
| PIP-038/R2 | `neighbours`: C1 is `na` while `spec impact` for the ticket, with the branch's edits as its changes and not the report's own list, reaches a feature | `checklist C1 is na, but spec impact reaches 3 features (A, B, C); cite the scenarios that show they still hold, or change them too` |

Code `src/core/stage-claims.ts`, hooked in `src/core/report.ts` (kinds `ledger` and `neighbours`, class `work`);
`src/cli/report.ts` adds `specEdited` (added, changed, reworded and removed units) to the stage context. A check is
skipped when the branch could not be compared with the merge base.

Measured on the replay (`npx tsx models/rounds/measure.ts tickets.json`):

| | Approved refused | First-round approved refused | Sent-back refused | Stages with a matching finding refused |
|---|---|---|---|---|
| ledger | 2 / 71 = 2.8% (PROP-113 r2, PROP-118 r2) | 0 / 15 | 17 / 76 | 3 / 6: PROP-115 r1, PROP-139 r1, PROP-139 r2 |
| neighbours | 0 / 71 | 0 / 15 | 1 / 76 | 1 / 10: PROP-119 r1 |

The four historical examples and the first 20 approved stages are fixtures in `tests/fixtures/rounds/historical.json`
and `tests/core/stage-claims-history.test.ts`: every example is refused and none of the 20.

The 17 sent-back stages the ledger check would have refused also carried other findings, which is why the check
saves no round by itself: the writer fixes the list in the same stage instead of the review finding it, and the
round still happens for the rest.

## Expected effect on the mined set

- **Rounds saved, strictly (every blocking finding of the round caught): 0 of 118.** One `changes` round (PROP-149
  spec review 1, one C1 finding) holds only a neighbour-accounting finding, and the check does not refuse it, because
  the writer had answered C1 with scenarios, not `na`.
- **Findings removed:** the checks refuse 4 stages that had a matching finding (6 of 338 blocking findings, under
  2%) and 18 sent-back stages in all; the 19 ledger and neighbour findings are the ceiling.
- **Cost:** a refusal adds an attempt to the stage (PIP-018/R3) when the report is wrong; 2.8% of approved stages
  would have had one.
- What would move the numbers is elsewhere:
  1. **Mutation of the ticket's changed lines at the tester and implementer checks** (the audit's step 4). Type 1 is
     23 reviewer rounds, 8 of them with nothing else; the checked-in Stryker setup already exists.
  2. **Follow-ups never force a round** and are handed to the next stage or a batch ticket: 366 of 704 findings.
  3. **A cap on spec-review rounds** with open findings forwarded as assumptions: 47 rounds are one finding.
  4. Per-neighbour C1 coverage only becomes a check once the spec review enforces it on every ticket; today it is a
     coin flip, and a deterministic version would refuse 69% of approved stages.

## Reproducing

```text
npx tsx src/cli/main.ts stats --format json > models/_generated/stats-baseline.json
# tickets.json: the tickets' parsed history (id, type, status, history[]), e.g. from a YAML parse of tickets/*.md
npx tsx models/rounds/classify.ts tickets.json --sample
npx tsx models/rounds/measure.ts tickets.json --fixtures tests/fixtures/rounds/historical.json
```

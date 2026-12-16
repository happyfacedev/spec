# Stage-order behaviour before and after the test-first fix

The merge at `63f18c4d` sends a widening review to the tester, refuses an early
`--back implementer`, and refuses blocked reviews that carry a verdict. Recorded
histories from before the fix still work, and blocked verdicts in them no longer
consume rounds. The diff reports the first changed observation per example.
The intent edits predate the approval mechanism and are shown as requiring approval.

```sh
npm run --silent models -- --diff 80fe13a5 63f18c4d
```

```text
Model intent · 80fe13a5 → 63f18c4d
~ changed models/pipeline/stage_order.invariants.ts: invariant "reopening resumes the requested role" [approval required; a0177868e37eeabba53932e143552d2d3692f15d01ace2735dbd65814bb32720]
~ changed models/pipeline/stage_order.invariants.ts: invariant "report checks precede recording" [approval required; dc719eacc23eee1dfcd538cdc27b8d8d946f2d2b17ff345142229f645855f175]
- removed models/known-gaps.json: known gap "stage order / limits wait for a person and grant one round / reviewer counted blocked verdicts before asking a person"
- removed models/known-gaps.json: known gap "stage order / limits wait for a person and grant one round / spec-review counted blocked verdicts before asking a person"
- removed models/known-gaps.json: known gap "stage order / open has a permitted next stage / reviewer counted blocked verdicts before asking a person"
- removed models/known-gaps.json: known gap "stage order / open has a permitted next stage / spec-review counted blocked verdicts before asking a person"
- removed models/known-gaps.json: known gap "stage order / test first / proposal build | widened by implementer done | --back implementer"
- removed models/known-gaps.json: known gap "stage order / test first / proposal build | widened by reviewer blocked | --back implementer"
- removed models/known-gaps.json: known gap "stage order / test first / proposal build | widened by reviewer blocked | reviewer done/changes"
- removed models/known-gaps.json: known gap "stage order / test first / proposal build | widened by reviewer blocked/approve | --back implementer"
- removed models/known-gaps.json: known gap "stage order / test first / proposal build | widened by reviewer blocked/approve | reviewer done/changes"
- removed models/known-gaps.json: known gap "stage order / test first / proposal build | widened by reviewer blocked/changes | --back implementer"
- removed models/known-gaps.json: known gap "stage order / test first / proposal build | widened by reviewer blocked/changes | reviewer done/changes"
- removed models/known-gaps.json: known gap "stage order / test first / proposal build | widened by reviewer done/approve | --back implementer"
- removed models/known-gaps.json: known gap "stage order / test first / proposal build | widened by reviewer done/changes | reviewer done/changes"
- removed models/known-gaps.json: known gap "stage order / test first / proposal docs | widened by implementer blocked | implementer blocked"
- removed models/known-gaps.json: known gap "stage order / test first / proposal docs | widened by implementer done | --back implementer"
- removed models/known-gaps.json: known gap "stage order / test first / proposal docs | widened by implementer done | reviewer done/changes"
- removed models/known-gaps.json: known gap "stage order / test first / proposal docs | widened by implementer reopened | reviewer done/changes"
- removed models/known-gaps.json: known gap "stage order / test first / proposal docs | widened by reviewer blocked | reviewer done/changes"
- removed models/known-gaps.json: known gap "stage order / test first / proposal docs | widened by reviewer blocked/approve | reviewer done/changes"
- removed models/known-gaps.json: known gap "stage order / test first / proposal docs | widened by reviewer blocked/changes | reviewer done/changes"
- removed models/known-gaps.json: known gap "stage order / test first / proposal docs | widened by reviewer done/approve | reviewer done/changes"
- removed models/known-gaps.json: known gap "stage order / test first / proposal docs | widened by reviewer done/changes | reviewer done/changes"
+ added models/pipeline/stage_order.invariants.ts: invariant "--back implementer waits for a finished tester"
+ added models/pipeline/stage_order.invariants.ts: invariant "a blocked review judges nothing"
+ added models/pipeline/stage_order.invariants.ts: invariant "an answer leaves a runnable stage or a question"
+ added models/pipeline/stage_order.invariants.ts: invariant "the implementer waits for a finished tester"
+ added models/pipeline/stage_order.invariants.ts: witness "--back implementer after a finished tester"
+ added models/pipeline/stage_order.invariants.ts: witness "--back implementer is refused before a tester finished"
+ added models/pipeline/stage_order.invariants.ts: witness "answer after the limit question leaves a stage"
+ added models/pipeline/stage_order.invariants.ts: witness "answered widening implementer block resumes with the tester"
+ added models/pipeline/stage_order.invariants.ts: witness "blocked review with a verdict is refused"
+ added models/pipeline/stage_order.invariants.ts: witness "blocked reviews are not rounds"
+ added models/pipeline/stage_order.invariants.ts: witness "merge reopening still names the implementer"
+ added models/pipeline/stage_order.invariants.ts: witness "older blocked spec-review verdicts are not rounds"
+ added models/pipeline/stage_order.invariants.ts: witness "older blocked verdicts are not rounds"
+ added models/pipeline/stage_order.invariants.ts: witness "widening review runs the tester before the implementer"
Behaviour diff · stage order · 80fe13a5 → 63f18c4d
[--back implementer is refused before a tester finished] 5/5 differing traces
  proposal build → spec-writer done → spec-review approve → implementer done full → tester blocked → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"back-refused","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done mutation → reviewer blocked full → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"reviewer"},"status":"blocked","refusal":"back-refused","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done → reviewer blocked full → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"reviewer"},"status":"blocked","refusal":"back-refused","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done → reviewer blocked → answer Q1 → reviewer approve full → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"done":true},"status":"done","refusal":"back-refused","lane":"full"}
  proposal docs → spec-writer done → spec-review approve → reviewer blocked → answer Q1 → reviewer changes → implementer done full → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"reviewer"},"status":"open","refusal":"back-refused","lane":"full"}
[--back schedules a finished role] 5/5 differing traces
  proposal build → spec-writer done → spec-review approve → implementer done full → tester blocked → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"back-refused","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done mutation → reviewer blocked full → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"reviewer"},"status":"blocked","refusal":"back-refused","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done → reviewer blocked full → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"reviewer"},"status":"blocked","refusal":"back-refused","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done → reviewer blocked → answer Q1 → reviewer approve full → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"done":true},"status":"done","refusal":"back-refused","lane":"full"}
  proposal docs → spec-writer done → spec-review approve → reviewer blocked → answer Q1 → reviewer changes → implementer done full → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"reviewer"},"status":"open","refusal":"back-refused","lane":"full"}
[approval finishes] 1/1 differing traces
  proposal build → spec-writer done → spec-review approve → implementer done → reviewer blocked → answer Q1 → reviewer approve full → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"done":true},"status":"done","refusal":"back-refused","lane":"full"}
[blocked review with a verdict is refused] 10/971 differing traces
  proposal build → spec-writer done full → spec-review blocked approve
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal build → spec-writer done full → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal build → spec-writer done full → spec-review blocked changes
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal build → spec-writer done full → spec-review blocked changes full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal build → spec-writer done → spec-review blocked approve
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"build"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal build → spec-writer done → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal build → spec-writer done → spec-review blocked changes
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"build"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal build → spec-writer done → spec-review blocked changes full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal default → spec-writer done full → spec-review blocked changes full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal default → spec-writer done → spec-review blocked approve
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
[explicit full on blocked widens] 10/128 differing traces
  proposal build → spec-writer done → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal build → spec-writer done → spec-review blocked changes full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal docs → spec-writer done → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"docs"}
  proposal docs → spec-writer done → spec-review blocked changes full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"docs"}
  proposal build → spec-writer blocked without blocker → spec-writer done → spec-review blocked changes full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal build → spec-writer done → edit frontmatter to full → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal build → spec-writer done → edit frontmatter to full → spec-review blocked changes full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal build → spec-writer done → spec-review no verdict → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal build → spec-writer done → spec-review no verdict → spec-review blocked changes full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal docs → spec-writer done → edit frontmatter to full → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"docs"}
[later full record keeps the full lane] 10/447 differing traces
  proposal build → spec-writer done full → spec-review blocked approve
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal build → spec-writer done full → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal build → spec-writer done full → spec-review blocked changes
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal build → spec-writer done full → spec-review blocked changes full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal docs → spec-writer done full → spec-review blocked approve
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal docs → spec-writer done full → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal docs → spec-writer done full → spec-review blocked changes
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal docs → spec-writer done full → spec-review blocked changes full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal tests → spec-writer done full → spec-review blocked approve
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal tests → spec-writer done full → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"in_progress","refusal":"refused: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
[next] 10/16 differing traces
  proposal docs → spec-writer done → spec-review approve → reviewer changes cites document → implementer blocked full
  - {"next":{"stage":"implementer"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → spec-review approve → reviewer changes cites document → implementer blocked tests full
  - {"next":{"stage":"implementer"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → spec-review approve → reviewer changes → implementer blocked full
  - {"next":{"stage":"implementer"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → spec-review approve → reviewer changes → implementer blocked tests full
  - {"next":{"stage":"implementer"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → edit frontmatter to full → spec-review approve → reviewer changes cites document → implementer blocked full
  - {"next":{"stage":"implementer"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → edit frontmatter to full → spec-review approve → reviewer changes cites document → implementer blocked tests full
  - {"next":{"stage":"implementer"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → edit frontmatter to full → spec-review approve → reviewer changes → implementer blocked full
  - {"next":{"stage":"implementer"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → edit frontmatter to full → spec-review approve → reviewer changes → implementer blocked tests full
  - {"next":{"stage":"implementer"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → spec-review approve → reviewer changes cites document → implementer blocked tests external → implementer blocked full
  - {"next":{"stage":"implementer"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → spec-review approve → reviewer changes cites document → implementer blocked tests external → implementer blocked tests full
  - {"next":{"stage":"implementer"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"none","lane":"full"}
[older blocked spec-review verdicts are not rounds] 1/1 differing traces
  proposal default recorded [spec-writer done, spec-review blocked changes, spec-review blocked changes, spec-review blocked changes, spec-review done changes] → spec-writer done
  - {"unavailable":true}
  + {"next":{"stage":"spec-review"},"status":"open","refusal":"none","lane":"full"}
[older blocked verdicts are not rounds] 1/1 differing traces
  task default recorded [implementer done, reviewer blocked changes, reviewer blocked changes, reviewer blocked changes, reviewer done changes] → implementer done
  - {"unavailable":true}
  + {"next":{"stage":"reviewer"},"status":"open","refusal":"none","lane":"full"}
[plain changes and fix return to review] 1/1 differing traces
  task default recorded [implementer done, reviewer blocked changes, reviewer blocked changes, reviewer blocked changes, reviewer done changes] → implementer done
  - {"unavailable":true}
  + {"next":{"stage":"reviewer"},"status":"open","refusal":"none","lane":"full"}
[test first] 10/34 differing traces
  proposal docs → spec-writer done → spec-review approve → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done mutation → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → edit frontmatter to full → spec-review approve → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → spec-review approve → reviewer no verdict → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal build → spec-writer done → edit frontmatter to full → spec-review approve → implementer done mutation → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal build → spec-writer done → edit frontmatter to full → spec-review approve → implementer done → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done full → tester blocked → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"blocked","refusal":"back-refused","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done mutation → reviewer blocked full → answer Q1 --back implementer
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"reviewer"},"status":"blocked","refusal":"back-refused","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done mutation → reviewer no verdict → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
[third refusal records real planInvalid] 10/61 differing traces
  proposal build → spec-writer done full → spec-review no verdict → spec-review no verdict → spec-review blocked approve
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"blocked","refusal":"invalid: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal build → spec-writer done full → spec-review no verdict → spec-review no verdict → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"blocked","refusal":"invalid: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal build → spec-writer done full → spec-review no verdict → spec-review no verdict → spec-review blocked changes
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"blocked","refusal":"invalid: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal build → spec-writer done full → spec-review no verdict → spec-review no verdict → spec-review blocked changes full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"blocked","refusal":"invalid: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal build → spec-writer done → spec-review no verdict → spec-review no verdict → spec-review blocked approve
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"build"}
  + {"next":{"stage":"spec-review"},"status":"blocked","refusal":"invalid: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal build → spec-writer done → spec-review no verdict → spec-review no verdict → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"blocked","refusal":"invalid: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal build → spec-writer done → spec-review no verdict → spec-review no verdict → spec-review blocked changes
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"build"}
  + {"next":{"stage":"spec-review"},"status":"blocked","refusal":"invalid: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal build → spec-writer done → spec-review no verdict → spec-review no verdict → spec-review blocked changes full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"blocked","refusal":"invalid: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"build"}
  proposal default → spec-writer done → spec-review no verdict → spec-review no verdict → spec-review blocked approve
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"blocked","refusal":"invalid: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
  proposal default → spec-writer done → spec-review no verdict → spec-review no verdict → spec-review blocked approve full
  - {"next":{"stage":"spec-review"},"status":"blocked","refusal":"none","lane":"full"}
  + {"next":{"stage":"spec-review"},"status":"blocked","refusal":"invalid: a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict","lane":"full"}
[widening review runs the tester before the implementer] 10/17 differing traces
  proposal docs → spec-writer done → spec-review approve → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done mutation → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → edit frontmatter to full → spec-review approve → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal docs → spec-writer done → spec-review approve → reviewer no verdict → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal build → spec-writer done → edit frontmatter to full → spec-review approve → implementer done mutation → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal build → spec-writer done → edit frontmatter to full → spec-review approve → implementer done → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done mutation → reviewer no verdict → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal build → spec-writer done → spec-review approve → implementer done → reviewer no verdict → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
  proposal docs → spec-writer blocked → answer Q1 → spec-writer done → spec-review approve → reviewer changes full
  - {"next":{"stage":"implementer"},"status":"open","refusal":"none","lane":"full"}
  + {"next":{"stage":"tester"},"status":"open","refusal":"none","lane":"full"}
```

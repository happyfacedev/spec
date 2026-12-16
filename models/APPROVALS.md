# Model intent approvals

Export the model's `invariants` and `witnesses` as arrays from a `*.invariants.ts` file.
Use the named `check` and `seen` calls or object literals with a literal `name` and the
`violations` or `reached` predicate. A witness array can also map a literal list to names.
Keep invariant helpers in the same intent file so the guard can follow their definitions.
The guard follows the predicate, its local dependencies and the failure-shape function.
File moves and name changes count as removal and addition.

The guard also reads Quint models and their gate manifests:

- In every `models/**/*.qnt`, a top-level `val inv_<name>` or `val w_<name>` (the body runs to the next
  definition at bracket depth 0; comments and whitespace are ignored). Unlike an intent file, a witness edit counts too.
  Helper definitions (`pure def`) the property calls are not followed: edit a helper's meaning and the
  guard stays silent. Keep the meaning in the property body.
- For a gate's `main` module: its `const` parameters and `import ...(X = ...)` lines, and those of the
  modules it imports, are one "variant config".
- In `models/**/*.gate.json`: `main`, `test`, the `known` entries, each run's `samples`, `steps` and `invariants`.
  A run is identified by its `step` (`step#2` for a second run with the same step), so moving an invariant to another
  run counts as a removal.

## Who owns which model file

`models/**/*.invariants.ts`, `models/known-gaps.json`, `models/approvals.json` and `models/completeness/known-unspecified.json` (the baseline of surface the spec does not name yet) are spec-owned (`specGlobs` of
`spec/config.json`): the spec-writer states the intended behaviour there. The Quint models, the gate manifests (`models/**/*.gate.json`) and
the rest of `models/**` are test-owned (`testGlobs`): the tester makes the model match the intended behaviour, so one stage can change the
variant, the gate's `known` entries, runs and witnesses together. The guard below protects the gate manifests from being weakened.

## What needs approval, and what is only reviewed

Only a real **weakening** of what the models check needs an approval (an accepted ADR that lists its digest, below):

| Weakening (approval required, the guard fails) | Not a weakening (review-visible, never fails) |
|---|---|
| an `inv_`/`w_` (Quint) or an intent-file invariant whose body changed, or that was removed or renamed | an invariant or witness **added** (in `.qnt` or an intent file) |
| an intent-file witness **removed**, renamed or its body edited (a loosened witness can be reached trivially; lead decision 2026-12-16) | |
| a known gap (`models/known-gaps.json`), a known-unspecified entry (`models/completeness/known-unspecified.json`) or a gate `known` entry **added**, or its invariant name changed | a known entry **removed** (the finding was fixed), or its reason text reworded |
| an invariant **removed** from a gated run (or the whole run removed) | an invariant or a gated run **added** |
| a run's `samples` or `steps` **lowered** | `samples` or `steps` **raised** |
| a gate's `main` changed, or `"test": true` dropped | a **variant config** change (the constants of the gate's `main` module and its imports) |

The guard prints the review-visible changes first, under "Review (no approval needed)", and the weakenings under
"Weakenings"; only the weakenings can fail it. The reviewer reads the Review list and checks it against the spec change
(a changed variant is the model following the code; a removed `known` entry is a fixed finding). A weakening that the
change really means to make still needs the ADR; a rename or a move of an invariant counts as a removal
plus an addition, so the removal is a weakening.

`npm run models -- --guard <base>` runs the models and prints the whole table (including KNOWN-NOW-HOLDS warnings)
even when a weakening is unapproved, and then fails.

## How a weakening is approved

There are no keys and no signatures. A person accepting an ADR is the approval; the ADR is spec-owned, so the spec review reads it with the change.

1. Run the guard with the weakening in the ticket. Copy the full SHA-256 digest after `approval required`.
2. Write an ADR under `spec/decisions/` with `status: accepted` (a person accepts it) whose body lists each digest it approves, one per line, with the reason beside it:

   ```md
   ---
   id: ADR-999
   title: "Accept the weakening of inv_example"
   status: accepted
   ---
   ## Decision
   approves: <64-hex digest>  inv_example: why the change is intended
   approves: <64-hex digest>  another digest, with its reason
   ```

   A line counts when it starts with `approves: ` (a leading `- ` is allowed) followed by 64 lowercase hex digits, and then ends or goes on with a space and the reason; a digest only mentioned in prose approves nothing. One ADR can list many digests.
3. The spec-writer adds the entry to the array in `models/approvals.json`. Rerun the guard to see `approved ADR-999`.

   ```json
   { "change": "CHANGE_DIGEST", "decision": "ADR-999" }
   ```

A digest approves only when all of these hold in the changed tree: an `approvals.json` entry names it, the ADR it cites exists with `status: accepted`, and that ADR lists the digest. A `proposed` or `superseded` ADR, a missing ADR, an ADR that lists another digest and an ADR no entry cites approve nothing.

Each digest covers the operation, file and property name, and the old and new content fingerprints. A change to the predicate or gap after the ADR was written needs a new digest, so the ADR must list the new one. Everything in the right-hand column above requires no approval.

## What the landing needs approved

`main` (`5fec468a`) holds no models, so every known gap and every gate `known` entry of the integration branch is an *addition* against it.
Against that base the guard demands exactly **seven** approvals (three F3 known gaps, four concurrency `known` entries) and no other.
They were accepted at the landing as ADR-076 and ADR-077 (`spec/decisions/`), which list the digests and the reasons; `models/approvals.json`
cites them.

The history below is how the oracles and the model reached their present form. **None of it is demanded against `main`**: a weakening is
measured against the base the guard is given, and the integration branch's own earlier edits (an invariant weakened, an oracle changed) are
inside the landed models, not changes to them. They stay as the record of what the lead accepted and why. For any of them a person can
still ask for an ADR: the digests printed in the old blocks below were taken against earlier bases and are not the digests of the landing.

### `inv_runningHasWorktree` (merge `76f46a46` of `model/fix-worktree-crash`)

It was weakened in that merge: it now also holds when `st.seen` contains `("person-left", t)`, i.e. a person
moved the main tree off the ticket's branch under a running direct start. The lead accepted this on 2026-12-16 because
that is the person's act, not spec's. Against a base that holds the earlier `concurrency.qnt` (for example `model/spec-check` before that merge) the guard reports it as
`approval required`; against `main` it is part of a new model and is not demanded. The guard did not see it when it happened: it read only `*.invariants.ts` and `models/known-gaps.json`.

### Oracle changes of `stage_order.admission.invariants.ts` (branch `model/oracle-audit`)

The file was `stage_order.invariants.more.ts`, which neither `specGlobs` nor the guard read, so it was never guarded. It is now
`stage_order.admission.invariants.ts` and the guard reads every definition in it. Against `model/spec-check` they are all additions
(that base never held them), so the two changes below are **invisible to `npm run models -- --guard model/spec-check`**. The rename and the
restructure (commit `e89ab3b0`, no oracle body edited) is the base that makes them visible. Each change follows a rule text, listed in
[ORACLE-AUDIT.md](ORACLE-AUDIT.md) with the audit of the whole file.

Two definitions of the file changed and one witness shares the change. The lead accepted each as a **rule-driven change**; against an earlier base each would need an ADR that lists its digest.

1. invariant "a final message is read as PIP-003 says": the cases `missing-keys`, `two-problems` and `bare-values` expected one problem for each faulty key. PIP-003/R2
   says "A report that cannot be read gives one problem and no other check runs"; the code was fixed to that in `87bf258a`. Now each expects exactly one problem,
   whose key is any one of the faulty keys. It is a weakening in one respect (which of the faulty keys is named is no longer pinned; the text does not pin it) and a
   strengthening in another (the count is one, not the number of faults).
2. invariant "a done stage has the test results it is owed": the cases `tests.check-problems` and `tests.check-problems-two` expected the check commands' problems for the
   tester and implementer only, and were not judged for a build stage. PIP-006/R13, added with `format.StageCheckCommand` by `f53467b1`, runs an all-stage check command "for every done role ...
   observing the build give-up exception (PIP-021/R10)". Now every done role is judged, and a build stage that reports lane `full` expects none. This only widens what the oracle
   asserts. It is listed because the guard counts any edit of a predicate as a change.
3. witness "refusal reached: a done stage has the test results it is owed": the same predicate `expect`; the guard reports the witness for review and requires no approval.

The guard's output for them, base `e89ab3b0` (the commit that makes the file readable, before the two edits), exit 1:

```
Model intent · e89ab3b0 → working tree
~ changed models/pipeline/stage_order.admission.invariants.ts: invariant "a done stage has the test results it is owed" [approval required; 62e29e8a6eb3af778e56f862fd643d458a4e0422fea2d4beebfda1e3825c4b96]
~ changed models/pipeline/stage_order.admission.invariants.ts: invariant "a final message is read as PIP-003 says" [approval required; a83a73a3483810055d3f31471f9ce70735a08a18641f003fa2cbb0780567f50e]
~ changed models/pipeline/stage_order.admission.invariants.ts: witness "refusal reached: a done stage has the test results it is owed"
```

(exit 1 because both invariants need approval). `npm run models -- --guard model/spec-check` prints 50 additions for this file (31 invariants, 19 witnesses) and no `approval required`.

### Oracle changes of `model/hygiene`

Against `model/spec-check` (`3e881bbe`, which holds `stage_order.admission.invariants.ts`) the guard reports three invariants of that file as
`approval required`. Each is a **rule-driven change accepted by the lead**; against that base each would need an ADR that lists its digest.

1. invariant "a recorded stage accumulates changed units and turns blockers into questions" (finding OA4, `8af5452d`): the expected `changed` list is sorted with the
   repo's `compareIds`, as `planAdvance` sorts it, not with the default string order (`['PRV-001/S2', 'PRV-001/S10']`). PIP-008/R3 names no order. No fixture carries a
   two-digit number, so no verdict changes.
2. invariant "a blocked stage has a blocker and a done one has none" (finding OA6, `c6f0dc8c`): `blockers.blocked-keeps-changes` now expects a blocked reviewer that leaves a changed file to be
   refused, "the reviewer edits no files; revert <path>", as a blocked spec review is. PIP-004/R2 now excepts the reviewer and the spec review, and R15 states the refusal. This weakens nothing
   and strengthens one case. It was **not** among the changes the lead listed (only OA4 was): the oracle cannot keep asserting the old acceptance once the code refuses it.
3. invariant "findings name their class, marks need changes, spec reviews cite what exists" (finding OA6, `c6f0dc8c`): the same decision, in `review.paths-blocked`. Also not listed.
   The witnesses "refusal reached: a blocked stage has a blocker and a done one has none" and "refusal reached: findings name their class, marks need changes, spec reviews cite what exists" share the predicates; the guard reports them for review and requires no approval.

The guard's output, base `model/spec-check`, exit 1:

```
Model intent · 3e881bbe → working tree
~ changed models/pipeline/stage_order.admission.invariants.ts: invariant "a blocked stage has a blocker and a done one has none" [approval required; 51847d47fc6eb054f2dd2ea96f42a9674d994158ac08ae8d7ac9ee2d050af56c]
~ changed models/pipeline/stage_order.admission.invariants.ts: invariant "a recorded stage accumulates changed units and turns blockers into questions" [approval required; aae1a7b6b931f7632e8327f779045a2995b94366e38a5d31cd0f110b6473c78e]
~ changed models/pipeline/stage_order.admission.invariants.ts: invariant "findings name their class, marks need changes, spec reviews cite what exists" [approval required; fd1574d4fba7c896e86bd16de2086445d4c458c0e19d0c111bb46a4000529e9a]
~ changed models/pipeline/stage_order.admission.invariants.ts: witness "refusal reached: a blocked stage has a blocker and a done one has none"
~ changed models/pipeline/stage_order.admission.invariants.ts: witness "refusal reached: findings name their class, marks need changes, spec reviews cite what exists"
```

## Reviewed, no approval needed

Since the model-flow decision (T1, 2026-12-16) these changes are review-visible only: a variant config change, a known entry
removed or reworded, and additions to the gate are listed by the guard under "Review" and need no ADR. The entries below were
listed as pending a person's approval; each is moved here with the reason it needs none. The lines of guard output quoted
in them are from the guard of that time, which printed the review-visible changes as `approval required`.

### The `code_now` variant of `76f46a46` (`model/fix-worktree-crash`)

The same merge changed the `code_now` variant (`SETUP_PENDING = true`, `REMOVE_GUARD = true`, a strengthening) and moved
`inv_noHalfWorktree` and `inv_runningHasWorktree` out of the gate's `known` list into its checked runs. The guard now lists
these too. `npm run models -- --guard '76f46a46^1'` (the base is `model/spec-check` before that merge, `4cb83f42`) prints:

```
Model intent · 4cb83f42 → working tree
~ changed models/workspace/concurrency.qnt: invariant "inv_runningHasWorktree" [approval required; 2a26be847999af02657fb9e855a418b4a3c50e9e7ac2303a6fb6b1c21447be0d]
~ changed models/workspace/concurrency.qnt: variant config "code_now" [approval required; ac4a7b90e898e153e91a5e143c7c0d118e7c254e6102de5d17f6e318b97339ff]
- removed models/workspace/concurrency.gate.json: gate known "inv_noHalfWorktree"
- removed models/workspace/concurrency.gate.json: gate known "inv_runningHasWorktree"
+ added models/workspace/concurrency.gate.json: gate invariant "step / inv_noHalfWorktree"
+ added models/workspace/concurrency.gate.json: gate invariant "step / inv_runningHasWorktree"
+ added models/workspace/concurrency.qnt: witness "w_pendingRerun"
+ added models/workspace/concurrency.qnt: witness "w_removeRefusedRunning"
```

(exit 1). Guarding against the current `model/spec-check` base exits 0.

Reason it needs no approval: the change is a variant config change (`SETUP_PENDING = true`, `REMOVE_GUARD = true`), a strengthening that makes the model
follow the fixed code, and the gate moves are a removed `known` entry and added gated invariants. The weakening of `inv_runningHasWorktree`
named above is a separate item and stays pending.

### Model freshness (`model/model-freshness`)

The lead accepted these on 2026-12-16 as the model following PROP-210. Under the earlier rules each needed an approval; under the current rules none does (a variant config change and a reworded known reason are review-visible).
None weakens an invariant or a witness (no `inv_` or `w_` definition changed; `inv_busyNotRunning` and `w_raceReportsBusy` are additions).

1. variant config "code_now" of `concurrency.qnt`: the new parameter `BUSY_REPORT` is `true` in `code_now` and `false` in every other module (and in
   `scenarios.qnt`, which keeps replaying the blind counterexamples). Reason: PROP-210 (CLI-009/S22) reports a start lock held by a remove or a close as busy, not running,
   and `code_now` is the code as it is. It is a strengthening: the model now checks the fixed behaviour, and `prefix_prop210` keeps the old one.
2. gate known "inv_runningReportTrue": the reason changes from C2 (a remove or a close reported as running, fixed by PROP-210) to C9, the part PROP-210
   leaves: an advance holder still reports running after it recorded the stage (CLI-009/S22 keeps that). The finding stays listed; the invariant is not weakened.
3. gate known "inv_runningReportStrict": the reason changes from "C2: running reported before the running mark" to "by design (CLI-009/R1)": the loser of a start race
   reports running before the winner marks the ticket. It was never part of the C2 fix; the finding stays listed.

The guard's output, base `model/spec-check` (`09fb93e4`), exit 1:

```
Model intent · 09fb93e4 → working tree
~ changed models/workspace/concurrency.gate.json: gate known "inv_runningReportStrict" [approval required; b205f5c1032c317beef77dbe168b767f6910793396e74a8ba88a335266cd6f70]
~ changed models/workspace/concurrency.gate.json: gate known "inv_runningReportTrue" [approval required; b341bd9943e1addfe6bbaf9908b81fa1929dbbdd0d3aa72be786cb5c25d01875]
~ changed models/workspace/concurrency.qnt: variant config "code_now" [approval required; cbc1e03c2458584426e06f6f492472b898996352aff14377bf1c424a37718812]
+ added models/workspace/concurrency.gate.json: gate invariant "step / inv_busyNotRunning"
+ added models/workspace/concurrency.qnt: invariant "inv_busyNotRunning"
+ added models/workspace/concurrency.qnt: witness "w_raceReportsBusy"
```

Reason it needs no approval: item 1 is a variant config change, items 2 and 3 reword a `known` reason (the finding stays listed, no invariant is
weakened), and the rest are additions.

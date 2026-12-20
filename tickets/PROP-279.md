---
id: PROP-279
type: proposal
title: Use the recorded or committed base for ticket checks and comparisons
status: done
stage: null
touches: [PIP-045, PIP-046, PIP-043, PIP-012, PIP-016, pipeline.Brief.base, WSP-001/R1, WSP-001/S4, LNT-001, LNT-018, lint.Lint.ci]
violates: []
depends_on: []
changed: [INS-001/R3, INS-001/S18, INS-015/R14, INS-015/S19, LNT-018, LNT-018/R4, LNT-018/S1, PIP-016/R1, PIP-016/R2, PIP-016/R3, PIP-016/S19, PIP-043/R3, PIP-043/S9, PIP-045, PIP-045/R2, PIP-045/S4, PIP-046, PIP-046/R1, PIP-046/R2, PIP-046/R3, PIP-046/S17, PIP-046/S18, PIP-046/S19, PIP-046/S20, WSP-001/R1, WSP-001/S4, lint.Lint, lint.Lint.ci, pipeline.Brief, pipeline.Brief.base]
questions:
  - id: Q1
    kind: blocker
    text: INS-016/S11/S5 changes enforceSince only in the working tree. Commit the unresolvable value on the base before preparing the pull so it exercises the history refusal with the policy selected by PIP-046/R1.
    default: null
    cites: [INS-016/S11, PIP-046/R1]
    answer: "Owner: the INS-016/S11/S5 fixture now commits the invalid enforceSince on the base before the pull (e0108a90, tester-owned commit), since PROP-279 reads committed base policy. Code is unchanged; record the implementer stage as done."
    raised_by: implementer
---
Close the remaining D13 gaps from the PROP-254 final review and PROP-270 ref-resolution triage. Use the recorded routing ref, or the committed primary-checkout config where there is no recorded ref, and resolve it under PIP-045/R2. Use the resolved revision's committed policy. Apply this to reviewer and spec-review diffs, the spec-review checklist baseline, proposal edits in role briefs, live overlap evidence, recorded scope, IDs-in-flight advice, routing and sync comparisons, stage `SPEC_CHECK_BASE`, new branch creation by `spec worktree add`, the default `spec lint --ci` comparison, and the commit hooks' base comparison. A ticket's config edit must not redirect or lessen its own checks. Preserve explicit diagnostic `--base` comparisons, including a CI caller's ability to supply the comparison base for a detached pull-request checkout.

Keep the legacy stage route when a ticket's own first history entry is its only routing-base claim. State that committed config with absent `formatVersion` or with a version below 2 is unavailable for routing and policy.

---
id: PROP-279
type: proposal
title: Use the recorded or committed base for ticket checks and comparisons
status: in_progress
stage: spec-writer
touches: [PIP-045, PIP-046, PIP-043, PIP-012, PIP-016, pipeline.Brief.base, WSP-001/R1, WSP-001/S4, LNT-001, LNT-018, lint.Lint.ci]
violates: []
depends_on: []
changed: []
questions: []
---
Close the remaining D13 gaps from the PROP-254 final review and PROP-270 ref-resolution triage. Use the recorded routing ref, or the committed primary-checkout config where there is no recorded ref, and resolve it under PIP-045/R2. Use the resolved revision's committed policy. Apply this to reviewer and spec-review diffs, the spec-review checklist baseline, proposal edits in role briefs, live overlap evidence, recorded scope, IDs-in-flight advice, routing and sync comparisons, stage `SPEC_CHECK_BASE`, new branch creation by `spec worktree add`, the default `spec lint --ci` comparison, and the commit hooks' base comparison. A ticket's config edit must not redirect or lessen its own checks. Preserve explicit diagnostic `--base` comparisons, including a CI caller's ability to supply the comparison base for a detached pull-request checkout.

Keep the legacy stage route when a ticket's own first history entry is its only routing-base claim. State that committed config with absent `formatVersion` or with a version below 2 is unavailable for routing and policy.

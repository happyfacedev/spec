---
id: PROP-186
type: proposal
title: Allow ticket-authorized changes to flagged re-verify scenarios
status: done
stage: null
touches: [PIP-007, PIP-012]
violates: []
depends_on: []
changed: [PIP-007/R6, PIP-007/R12, PIP-007/R13, PIP-007/S15, PIP-007/S29, PIP-007/S30, PIP-012/R9, PIP-012/R11, PIP-012/S13, PIP-012/S20, PIP-012/S22]
questions:
  - id: Q1
    kind: blocker
    text: 'Lint requires spec/roles/spec-writer.md to match the expanded shipped prompt. The spec-writer must copy the updated re-verify line from roles/spec-writer.md because PIP-005/R7 bars implementer edits under spec/. Its changes are kept in git stash "PROP-186 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [PIP-007/S29, PIP-005/R7]
    answer: "Owner: the spec-writer copies the updated re-verify line from the shipped roles/spec-writer.md into the installed spec/roles/spec-writer.md (PIP-029/R1 sync); no other change."
    raised_by: implementer
---
Field findings from running spec on itself, 2026-12-06. The owner is away; decisions are written here.

1. PROP-149 widened INV-022's wording (Git also decides whether a rebase, cherry-pick, revert or am is stopped); PROP-170 edited it too. Both then waited for PROP-132, an unrelated ticket, only because INS-020/S27 cites INV-022. What I want: an invariant is compared per sentence, like a contract member (PIP-031): a ticket reaches the citers of an invariant only when it edits or removes a sentence of it, not when it adds a sentence; plan names the sentence.
2. PROP-170's writer blocked because the brief forbids changing flagged re-verify scenarios, while the ticket exists to remove the behaviour those scenarios pin (the numbering refusals). One question and answer later it could proceed. What I want: a writer may change a re-verify scenario when the ticket body explicitly asks to remove or change that behaviour; it lists the scenario under changed with a one-line reason in the checklist, and spec-review judges it. The brief says so.
3. A latent bug surfaced only because a tester had to name a test for every scenario of a changed feature (LNT-004/S5 reported the wrong line). Keep this; but when the unchanged scenario's test fails, the tester report says so in a finding so the reviewer sees it was not in the ticket's intent.

Must still hold: an edit that changes an invariant's meaning still reaches every citer; re-verify scenarios the ticket does not ask to change stay frozen.

From PROP-198: A ticket whose spec stages have started is not held by reach for its next spec stage

Addendum to PROP-186 (2026-12-07). PROP-148 got a spec-review changes verdict. Its spec-writer round 2 then had to wait for PROP-180, a ticket started later, only because PROP-180 reaches a contract member that PROP-148's new feature calls (pipeline.ReviewFinding.spec ← CheckReport). The owner is away; decisions are written here.

What I want: a ticket whose spec stages have already started is not held by reach for its next spec stage. Only a direct edit of the same unit, or a new-number collision, holds it.

Must still hold: an edit that changes an invariant's meaning still reaches every citer for tickets that have not started.

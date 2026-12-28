---
id: PROP-342
type: proposal
title: A changed machinery path needs a review and a person's merge, declared or not
status: done
stage: null
touches: [WSP-007, PIP-043, PIP-016, PIP-046]
violates: []
depends_on: []
changed: [INS-016/S12, INS-016/S13, PIP-013/S6, PIP-016/R1, PIP-016/S4, PIP-016/S18, PIP-016/S19, PIP-027/S21, PIP-034/S3, PIP-034/S16, PIP-036/S10, PIP-041/S12, PIP-041/S15, PIP-041/S16, PIP-043/R1, PIP-043/S13, PIP-046/R5, PIP-046/S12, PIP-046/S23, PIP-054/S3, PIP-071, PIP-071/R1, PIP-071/R2, PIP-071/R3, PIP-071/R4, PIP-071/R5, PIP-071/S1, PIP-071/S2, PIP-071/S3, PIP-071/S4, PIP-071/S5, PIP-071/S6, PIP-071/S7, PIP-071/S8, PIP-071/S9, WSP-006/S1, WSP-006/S33, WSP-006/S34, WSP-007/R7, WSP-007/S31, WSP-009/S1, WSP-010/S12, WSP-011/S2, WSP-011/S7, WSP-011/S23, WSP-011/S26, workspace.PersonNeeded]
questions: []
---
Follow-up of PROP-312, from its two code reviews (27 December).

Today the review and the person's merge follow only what the ticket file names. An ordinary task that edits AGENTS.md, .spec/bin, .claude, .gitignore or .gitattributes without naming them is accepted, finishes with no review and an agent can merge it (PIP-005/R7 allows the edit).

Wanted:
1. Take machinery from the paths the ticket's branch changed, as well as from its touches: if either names machinery (of any spec root in the repository), the ticket gets a final review and only a person merges it. Check the candidate that is published, so a replacement candidate is covered too. This also closes `--tickets` naming another folder than the config, and two spec roots that share a ticket store.
2. The reviewer's brief shows the machinery files a task changed. It can say "no changes" now.
3. The implementer prompt says "Never change spec files" although a machinery task may name spec/config.json or a role prompt: state the exception.
4. Wording of PIP-046/R5: the incoming pin also runs the Git hooks at the merge candidate's commit, before the gate; and on a direct start, without a worktree, the branch's own pin checks its stages. Say so, or require a worktree when a task names .spec/bin.

Smaller, only if they come at no cost: `ticket combine` of a unit task and a machinery task should refuse before it saves; a person's merge through the plugin launcher is refused as non-interactive.

Keep it lean: one place decides what machinery a ticket has, and review, merge and brief read it from there. The guards are not a security boundary (INS-015).

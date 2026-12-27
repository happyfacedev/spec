---
id: PROP-342
type: proposal
title: A changed machinery path needs a review and a person's merge, declared or not
status: open
stage: null
touches: [WSP-007, PIP-043, PIP-016, PIP-046]
violates: []
depends_on: []
changed: []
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

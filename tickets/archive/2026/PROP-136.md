---
id: PROP-136
type: proposal
title: spec next answers every wait as waiting with its kind, and reads the ticket's own branch
status: done
stage: null
touches: [CLI-007, PIP-002]
violates: []
depends_on: []
changed: [CLI-007, CLI-007/R2, CLI-007/R3, CLI-007/R4, CLI-007/R7, CLI-007/R10, CLI-007/R13, CLI-007/R15, CLI-007/R18, CLI-007/S2, CLI-007/S3, CLI-007/S4, CLI-007/S7, CLI-007/S10, CLI-007/S15, CLI-007/S16, CLI-007/S20, CLI-007/S23, CLI-007/S25, CLI-009, CLI-009/R1, CLI-009/R2, CLI-009/R3, CLI-009/R4, CLI-009/R5, CLI-009/S1, CLI-009/S2, CLI-009/S3, CLI-009/S4, CLI-009/S5, CLI-009/S6, CLI-009/S7, CLI-009/S8, CLI-009/S9, CLI-009/S10, CLI-009/S11, CLI-009/S12, CLI-009/S13, CLI-009/S14, CLI-009/S15, CLI-009/S16, CLI-009/S17, CLI-009/S18, INS-020, INS-020/R3, INS-020/S26, INS-020/S27, INV-017, INV-022, PIP-002, PIP-002/R2, PIP-002/R6, PIP-002/S15, PIP-002/S25, cli.Next, cli.Next.blockers, cli.Next.effort, cli.Next.model, cli.Next.reason, cli.Next.role, cli.Next.task, cli.NextReason, cli.NextReason.commands, cli.NextReason.generatedPaths, cli.NextReason.kind, cli.NextReason.models, cli.NextReason.paths, cli.NextReason.questions, cli.NextReason.tickets, cli.NextReason.worktree, cli.NextSummary, cli.NextSummary.action, cli.NextSummary.reason]
questions:
  - id: Q1
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-136 proceed?
    default: null
    cites: []
    answer: "One more spec-writer round, then spec review. Owner decision: DROP the base-wins status rule entirely (CLI-009/R3's base-status sentences, CLI-009/S4's base-veto case and the INV-022 sentence about it). The gate reads unit status from the ticket branch's committed spec, as an ordinary next does; restricting a branch from self-confirming a draft is out of this ticket's scope. This closes finding 1 and follow-up 3: restart runs exactly the ordinary gate, with no extra base-branch scope check (adjust CLI-007/R15 and S16 accordingly). Follow-up 1: restart stashes the stage's own uncommitted changes before any start check, so they are never an uncommitted-changes blocker. Follow-up 2: for a generated path the base deleted, the printed command is git rm -- <path> whether or not a rebuild command is configured; the rebuild runs afterwards for the remaining generated paths. Nothing else changes."
    raised_by: overseer
  - id: Q2
    kind: blocker
    text: the spec-review asked for changes 4 times; a person must decide. How should PROP-136 proceed?
    default: null
    cites: []
    answer: "One more spec-writer round, then spec review. Owner decisions: (1) restart runs the ordinary gate FIRST; only when the gate passes does it stash the stage's own uncommitted changes, then run the start checks, so a refused restart has no side effects (fix CLI-009/R1, CLI-007/R10, and pin the refused-restart case in CLI-007/S16: worktree untouched). (2) Restart checks in the ordinary order: gate, then review-round hold, then models. (3) After a mixed sync with a base-deleted generated path: git rm it, then run the rebuild; whatever the rebuild produces from the merged sources is authoritative (drop 'the deleted paths stay deleted'). Nothing else changes."
    raised_by: overseer
  - id: Q3
    kind: blocker
    text: the spec-review asked for changes 5 times; a person must decide. How should PROP-136 proceed?
    default: null
    cites: []
    answer: "One more spec-writer round, then spec review. Owner decisions: (1) an in-progress manual base sync in the ticket worktree (MERGE_HEAD present, or unmerged paths) is detected right after the gate, review-round hold and models checks and BEFORE any stash, and reported as the sync-conflict wait with its paths; the stash never takes a merge. Pin the restart retry during the manual merge (worktree, index and MERGE_HEAD unchanged, no stash). (2) After the person commits the manual merge, the restart restores the set-aside edits; if they do not apply cleanly, PIP-002/R5 applies: the ticket blocks with a question and the stash is kept whole. State this in CLI-009/R4 and S16. Nothing else changes."
    raised_by: overseer
  - id: Q4
    kind: blocker
    text: syncing ticket/PROP-136 with main conflicts in spec/core/invariants.md, src/cli/tickets.ts; a person must merge
    default: null
    cites: []
    answer: "Merged by hand in b0d49c6 (PROP-136: sync with main): kept PROP-138's lock-time re-read and fresh budget on restart together with PROP-136's restart order; INV-021 and INV-022 both kept; bundles rebuilt; lint and typecheck pass."
    raised_by: tester
  - id: Q5
    kind: blocker
    text: the spec-review asked for changes 6 times; a person must decide. How should PROP-136 proceed?
    default: null
    cites: []
    answer: "One more spec-writer round, then spec review. Owner decision: DROP the stored handoff file entirely (no spec/stages/<ID>.handoff.json). A request for a running stage REBUILDS its delegate entry read-only from live state, exactly as a start would build it but without changing any state: the task from the current brief for that role, worktree and branch from Git, the advance command derived by the CLI-007/R14 and PIP-017/R4 rule, and model and effort from the stage start record (PIP-025/R2) under its bounds; add the running answer to INV-017's list of places a model is shown. The rebuilt task may differ from the original if the base moved; it is the current task, for information, and the main session never passes it to an Agent call while the stage's subagent may still run (say so in R2). This closes the three blocking findings and the worktree follow-up. Also fix the R19 citations in INS-020/R3, S26 and INV-017 (point to INS-020/S4), make S5 a single Given/When/Then chain, and name the compared field set explicitly. Nothing else."
    raised_by: overseer
  - id: Q6
    kind: blocker
    text: the spec-review asked for changes 7 times; a person must decide. How should PROP-136 proceed?
    default: null
    cites: []
    answer: "One more spec-writer round, then spec review. Owner decision: the rebuilt running entry has NO effort (cli.Next.effort is null in a running answer); only the model comes from the stage start record. PIP-025/R2 and CLI-007/R17 stay unchanged. Remove effort from CLI-009/R2, S5, S7, S13, INV-017 and INV-022. Also apply all five follow-ups: cite INS-020/S26 (not S4) for the alias rule; in R2 say re-delegation is only CLI-007/R10's restart, so no rule permits a hand-written Agent call; split S7's recorded-model clause into its own scenario, defining an earlier start's record as one whose entries differ from the history count; reword cli.Next.model, cli.Next.task, cli.Next.role and INV-022's title to say recorded model, informational task, no recovered handoff; name the oracle for 'what a fresh start would build' as the task spec brief <role> <ID> would build plus the CLI-007/R14 advance rule on the same live state. Nothing else."
    raised_by: overseer
---
Field report from running the astro project through spec (notes items 4, 17a, 31a). The owner is away; decisions are written here.

1. `spec next <ID>` answers a dependency or gate wait with `action: "waiting"`, but an overlap wait ("must wait for PROP-104, which is running") with `action: "error"`, and a sync conflict at stage start with `action: "error"`, "a person must merge". Scripts treat these differently. What I want: every wait is `action: "waiting"` with a `reason` object whose `kind` is one of `question`, `depends_on`, `overlap`, `sync-conflict`, `running`, `models-unavailable`, plus the ticket or paths it waits on. `error` is kept for real failures only (unknown ticket, unreadable spec, git failure).

2. A sync conflict names every conflicting path and the exact commands that resume it: resolve the conflict in the ticket's worktree (shown as an absolute path), commit it there, then run `spec next <ID>` again, which continues the stage start from the committed merge.

3. `spec next PROP-131` run from the main checkout answered waiting with "DLV-009 does not exist" for a feature the ticket's spec-writer had added on its branch; from the worktree it started the stage. What I want: `next <ID>` resolves the ticket's units against the ticket's branch spec when the ticket has a worktree, from wherever it is run.

4. A second `next <ID>` for a stage that is already running returns, as part of its `waiting`/`running` answer, the same delegate entry (task, model, worktree, advance command) that started it, so a lost brief can be recovered without `--restart`. It changes no state.

Must still hold: no stage starts that would not start today; `--restart` keeps its meaning; wave mode (`next` with no ID) keeps its current output except for the same `reason` objects. CLI-007 is at 197 lines and PIP-002 at 240 of 250; use a new cli feature if scenarios do not fit.

---
id: PROP-175
type: proposal
title: Every governed config key needs a bypass on the base, even when edit enforcement is off
status: done
stage: null
touches: [INS-016, CLI-008]
violates: []
depends_on: [PROP-154]
changed: [CLI-008/R4, CLI-008/R8, CLI-008/R9, CLI-008/R11, CLI-008/S7, CLI-008/S19, CLI-008/S20, CLI-008/S33, CLI-008/S39, INS-016/R20, INS-016/R22, INS-016/R23, INS-016/S18, INS-016/S20, INS-016/S21, INS-016/S24, INS-016/S25, INS-016/S26, INS-016/S27, INS-016/S28, INS-016/S29, cli.ConfigSet]
questions: []
---
Security follow-up from PROP-154's review (2026-12-05). The owner is away; decisions are written here.

What happens: with enforce.edits false, `spec config set` on the base branch writes enforceSince, budgets, generated and protectedGlobs with no bypass, because the shared-config gate (src/cli/enforcement.ts sharedConfigWriteRefusal, INS-016/R20) gates only enforce.* then. enforceSince moves the first-parent baseline that verify-history starts from (INS-016/R11), so an agent can hide older unapproved commits from verify-history without anyone approving it. budgets and generated relax other checks the same way.

What I want: on the base branch, a set of any governed key (enforce.*, enforceSince, bypass, budgets, generated, protectedGlobs, and any key later marked governed) needs a valid bypass whether or not enforce.edits is on. The refusal and its text are the same as for enforce.* today. Off the base (a ticket worktree), nothing changes. Hand edits on the base are caught as today by verify-history when enforcement is on.

Also fold in these PROP-154 review follow-ups (small, same gate):
1. spec/config.local.json that is a symlink is refused for --local writes the same way spec/config.json is (INS-016/R23).
2. Order: validation (exit 2) runs before the symlink refusal (exit 1), as it already does before the governed gate; say so in R23.
3. The config lock wait (INS-016/R22) is bounded: after 60 seconds holding by a live process it refuses with "spec config set: the config lock is held by pid <n>; run it again when it ends" and prints one waiting notice when it starts waiting.
4. A delegation harness name is trimmed before it is checked and written; the written key is the trimmed name (CLI-008/R8).

Must still hold: every behaviour PROP-154 pins; a bypass still needs a person under bypass:person.

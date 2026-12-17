---
id: PROP-224
type: proposal
title: Specify the Git hook entry point, bypass state, history check, Git environment list and repository detection
status: absorbed
resolved_by: dbf89db6bcaa0a8d2ce8cf51e271a2b08d7c807e
stage: null
touches: [INS-001, INS-002, INS-005, INS-007, INS-013, INS-014, INS-015, INS-016]
violates: []
depends_on: []
changed: [INS-001, INS-001/R1, INS-001/S30, INS-002, INS-002/R2, INS-002/S10, INS-005, INS-005/R6, INS-005/S23, INS-005/S24, INS-007, INS-007/R2, INS-007/S14, INS-007/S15, INS-007/S16, INS-007/S17, INS-013, INS-013/R3, INS-013/R5, INS-013/S36, INS-013/S37, INS-014, INS-014/R2, INS-014/S8, INS-014/S11, INS-015, INS-015/R2, INS-015/R4, INS-015/S6, INS-015/S9, INS-016, INS-016/R10, INS-016/R11, INS-016/S8, INS-016/S11, INS-023, INS-023/R1, INS-023/R2, INS-023/S1, INS-023/S2, INS-023/S3, INS-023/S4, INS-024, INS-024/R1, INS-024/R2, INS-024/S1, INS-024/S2, INS-024/S3]
questions: []
---
Specify behaviour the code already has and no rule states, so the spec is complete. Change no code. Each item below is current behaviour; write it as rules and scenarios in the owning feature (or a new feature where none fits), and keep each scenario true of today's code.

Feature INS-007 (hook entry) and INS-016 (enforcement boundaries):
- [K1+K2] `spec hook git <hook>`: the entry point the installed Git hooks call, for `pre-commit`, `pre-merge-commit` and `commit-msg` (K1 names `hook git commit-msg`, `hook git pre-commit`, `hook git pre-merge-commit` and `hook git`, src/cli/git-hooks.ts:5, src/cli/args.ts:259, src/cli/run.ts:373; K2 export `cmdGitHook`, src/cli/enforcement.ts). What each hook enforces is already in INS-015, INS-016 and INS-018, and the usage line is in CLI-001/S1. No rule states the command itself: which hook names it accepts and what it does with another or a missing one, what it reads (the commit message file for `commit-msg`, the staged paths, the incoming merge range), what it prints, which refusals it gives and its exit codes. State those so a hook can be tested through the command.
- [K2] `spec verify-history` (`cmdVerifyHistory`, src/cli/enforcement.ts:1948). Stated today: the clean line 'history clean (<n> first-parent commits checked on <base>)' with exit 0, and a listed offender with exit 1 (INS-016/S, INS-016/R12, INS-005/S). Not stated: the usage error for any positional argument ('usage: spec verify-history [--since <ref>] [--base <ref>] [--format json]'); with `enforce.history` false it prints 'history enforcement disabled' (JSON `{enabled:false, offenders:[]}`) and exits 0; a verification error prints 'spec verify-history: <error>' on stderr and exits 1 (JSON: the result with its error); the violation listing format ('<n> history violation(s):' then one '- <commit> <subject>: <reason> (<paths>)' line each); the JSON shape (offenders, scanned, base, error); what `--since` and `--base` select.

Feature INS-015 (enforce the ticket workflow):
- [K1+K2] `spec bypass --status` and the command around it (K1 option `--status` on `bypass`, src/cli/args.ts:111; K2 export `cmdBypass`, src/cli/enforcement.ts:1959). INS-015 states opening a bypass, `--cancel`, `--help`, the 72-character reason limit and approval (S at lines 49, 209, 220; R5, R7, R8, R19, R21). Not stated: `--status` prints 'bypass active: <id> · <reason> · expires <time>' or 'no active bypass' (JSON: the state object); `--status` together with `--cancel` is a usage error ('use either --status or --cancel'); a call with no `--status`/`--cancel` and not exactly one reason is the usage error 'usage: spec bypass "<reason>" | --status | --cancel'; `--cancel` prints 'bypass cancelled' or 'no active bypass' (JSON `{cancelled}`).
- [K1] `.git/spec-bypass.json` (src/cli/enforcement.ts:52, 198): the file in the repository's common Git directory that holds the active bypass. State what it holds, when an expired one is removed, and that its presence also tells the hooks this project owns the Git root (`projectOwnsGitRoot`).
- [K1] `.git/spec/commit-token` (src/cli/enforcement.ts:198, 687): a token file in the common Git directory with a lifetime of 60 seconds (`COMMIT_TOKEN_TTL_MS`). State who writes it (spec's own governed commits), who reads it (the hooks), what it holds and when it counts as valid, and that its presence also marks a project-owned Git root.

Feature INS-016 (enforcement boundaries):
- [K1] `.git/MERGE_MSG` (src/cli/enforcement.ts:1814): the pending merge message read by the pre-merge-commit check of an incoming pull merge (located with `git rev-parse --git-path MERGE_MSG`). State what the check takes from it, that a missing file with a `MERGE_HEAD` present is the error 'pending merge message is missing', and that a missing file without one reads as empty. INS-016/R2 and R11 describe the checked range but not this file.

Feature INS-001 (install into a repository) and INS-002 (refuse a bad name or repository):
- [K1] The Git environment variables spec removes before running git, as a list (20 K1 names, src/io/git-environment.ts:4-29, applied in src/io/git.ts:45,48): `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_CEILING_DIRECTORIES`, `GIT_COMMON_DIR`, `GIT_CONFIG`, `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>`, `GIT_CONFIG_PARAMETERS`, `GIT_CONFIG_VALUE_<n>`, `GIT_DISCOVERY_ACROSS_FILESYSTEM`, `GIT_GRAFT_FILE`, `GIT_IMPLICIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_NAMESPACE`, `GIT_NO_REPLACE_OBJECTS`, `GIT_OBJECT_DIRECTORY`, `GIT_PREFIX`, `GIT_QUARANTINE_PATH`, `GIT_REPLACE_REF_BASE`, `GIT_SHALLOW_FILE`, `GIT_WORK_TREE`. The two numbered families are matched by pattern. State this as one list, and which Git variables are left alone (INS-001 uses `GIT_DIR` for a linked worktree).
- [K1] What counts as a Git repository (`.git/config`, `.git/objects`, `.git/refs`, src/io/git.ts:150-165): a `.git` entry in the folder or a parent makes a working tree; otherwise a bare repository is a folder holding all four of `HEAD` (a file), `config` (a file), `objects` (a folder) and `refs` (a folder). The lookup goes up through parent folders. No rule states the bare-repository form.

Feature INS-014 (package as a Claude Code plugin) and INS-013 (upgrade the project CLI):
- [K1] `.claude-plugin/plugin.json` as a marker (src/cli/run.ts:74, src/cli/init.ts:529): a launcher is the plugin's when `.claude-plugin/plugin.json` exists in the folder above the launcher's folder. That test decides whether a command is handed to the pinned `.spec/bin/spec` (INS-014/S8, S11) and whether the launcher's folder can serve as an upgrade source (INS-013/R3). INS-014 names the manifest as `plugin/.claude-plugin/plugin.json` in the plugin package, but not this use.
- [K1] `.claude/agents/overseer.md` (src/cli/legacy-install.ts:336, 357): the compiled agent an old install wrote for the retired overseer role. `spec init` and `spec upgrade` remove it when its bytes match known old generated text and otherwise keep it and report it. INS-013/R5 and S10 state this for old generated files in general and INS-005/S15, S16 for `spec/roles/overseer.md`, but this agent file is not named.

Feature INS-005 (update role prompts):
- [K1] `spec/roles/_shared.md` (src/cli/next.ts:97, src/core/lint/index.ts:68): the shared text a role prompt takes in at its `{shared}` marker when `spec next` builds a delegated task (the bundled copy is used for the spec-review prompt a project has no file for); an absent file reads as empty. State this, and that it is not itself a role prompt. The lint draft names it again, for the CI role check.

If an item turns out to be wrong behaviour rather than unstated behaviour, do not specify it: report it as a finding.

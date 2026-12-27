---
id: INS-016
title: Harden ticket history and Git context enforcement
module: install
status: active
decisions: [ADR-068]
invariants: [INV-010, INV-011, INV-014]
retired: [S19, R21]
---
## Intent
History verification validates the provenance of ticket completion and imported pull history, while edit enforcement distinguishes an absent Git checkout from a broken worktree and correctly accounts for project repositories before their first commit. A path is governed by its place in the tree, not by where a symlink points, and the pinned CLI is governed like the code it checks. A shell command that plainly writes a file tracked in a ticket worktree is refused, so a stage changes files through the edit tools that spec's checks see. That check fails open: a pinned CLI that errors on a shell command never blocks it.
## Behaviour
### S1: Ticket completion is carried by its branch
Given a governed two-parent base merge cites `Spec-Ticket: <ID>`
When history verifies the merge
Then the merge ticket file exactly matches the second parent's done ticket and was not done at the first parent
And every governed side commit independently validates and carries the same `Spec-Ticket: <ID>`, optionally with the allowed attribution trailers (R24)
And a missing, different or invalid side trailer, a merge-edited ticket file or a reused ticket makes a completion merge an offender (R1). History accepts resolved tickets in a landing with more than two parents and matching bypass evidence (R1, WSP-012/S1)
### S2: A trailerless pull merge validates incoming governed history
Given `git pull` creates a two-parent base merge without a ticket or bypass trailer, once with no trailers and once with only `Signed-off-by: Alice <alice@example.com>` in the footer
When history verifies the incoming side history
Then it accepts ticket-file-only commits, valid ticket completion merges with same-ticket side commits, and valid one-use bypass commits
And it rejects missing, unknown, mismatched or reused ticket/bypass evidence and any incoming governed commit without valid evidence
And with hooks installed, pre-merge-commit validates only the incoming `HEAD..MERGE_HEAD` range and allows a trailerless pull only when this same incoming history and the merge result validate. The hook and committed history share the footer test of INS-026/R4, including for nested pulls (INS-026/S6)
And an unrelated older first-parent offender does not prevent a clean incoming pull, while `spec verify-history` continues to report that offender (R11)
And `git pull --rebase` is unsupported because it rewrites completion-merge evidence (R2, R6)
### S3: Edit enforcement distinguishes no Git from failed checks
Given a before-edit hook checks a governed file
When there is no Git repository or the repository is bare
Then it allows the edit because there is no editable base and session-start emits no hook-health warning
When a Git worktree exists but a Git check fails
Then it denies the edit with the check error
And a detached HEAD at the configured base tip is denied while one away from that tip is allowed
And a Git toplevel unrelated to this project is treated as no Git and allows the edit (R3, R7)
And `CI=1` does not disable `spec verify-history`
### S4: Upgrade warns when afterMerge lacks generated globs
Given `spec/config.json` sets `afterMerge` and has empty `generatedGlobs`
When `spec upgrade` runs
Then it warns that history authorizes only afterMerge commits touching generated paths
And it is quiet when `afterMerge` is absent or `generatedGlobs` is non-empty (R4)
### S5: Merge commits add no ungenerated governed content
Given a governed two-parent pull or ticket merge
When history compares the merge result with a clean merge of its parents
Then each changed non-generated governed path must equal the clean merge result
And extra files and hand-resolved conflicts are offenders with a bypass instruction
And differences in generated paths are allowed
And a valid one-use bypass record added in the merge commit authorizes otherwise non-clean governed content, including the resolved closures in a landing with more than two parents (R5, WSP-012/S1)
And on older Git, an incoming-only path must match parent two while a path changed by both parents needs a bypass (R5)
And a failed merge-tree check returns a history error rather than a clean result
### S6: Bash writes are checked at commit, not edit time
Given Claude Code is in `acceptEdits` permission mode and a filesystem Bash command writes a governed path on the base branch
When the before-edit hook does not see that shell write
Then with Git hooks installed, pre-commit refuses a commit containing the staged governed change
And merge hooks and `spec verify-history` remain the guard if a commit hook is bypassed (R8)
And the before-edit hook, given that Bash command with the base checkout as its cwd, emits nothing and the command runs (R8)
### S7: Renames retain governed path evidence
Given a governed source path is renamed to a path outside all governed globs
When a ticket merge or trailerless pull merge imports that rename
Then history treats the old governed path as changed, even when Git would report a rename
And the merge is not accepted merely because its destination is not governed
And the installed merge hook and history verifier make the same governed-path decision (R9)
And reviewer diffs expose the old governed source removal instead of only the non-governed destination (R9)
### S8: An initialized project is its own repository before its first commit
Given Git metadata exists at the project root or identifies the project by its project marker, installed spec hooks, a `.git/spec-bypass.json` or `.git/spec/commit-token` in the common Git directory, a resolvable `enforceSince`, or a working-tree `spec/config.json` within a repository that already tracks files under this project path
When a governed edit is checked on the configured base branch before any commit, or after `spec init` but before its setup commit
Then the edit is denied unless a bypass is active
And an unrelated parent repository that tracks no files under a copied project's path is treated as no Git and allows the edit (R10)
And a configured `enforceSince` that cannot resolve is not evidence that the repository belongs to this project (R10)
### S9: A ticket run through the pipeline and merged with spec merge leaves history clean
Given a repository on "main" at the commit "<start>", once with spec's git hooks installed and once without, and an open task "TASK-103"
And "TASK-103" runs through `spec ticket start` and `spec ticket advance`: a done implementer stage that adds "src/fallback.ts", then a blocked reviewer stage
And its question is answered by `spec ticket answer TASK-103 Q1` run on "main" while no worktree has "ticket/TASK-103" checked out
And "main" then gains the ticket-file-only commit of `spec ticket new`, so the next `spec ticket start TASK-103 reviewer` syncs the branch with "main", and that reviewer stage is approved
When `spec merge TASK-103` merges it and `spec verify-history --since <start>` runs
Then each commit spec made on "ticket/TASK-103" that "main" lacked before the merge carries exactly one trailer line "Spec-Ticket: TASK-103": the stage commits "TASK-103 implementer: …" and "TASK-103 reviewer: …", the answer commit "TASK-103: answer Q1", and the sync "TASK-103: sync with main" (R12)
And `spec verify-history` prints "history clean (<n> first-parent commits checked on main)" and exits 0, including when a hand-written side commit changing "src/fallback.ts" is added before the merge with `Co-Authored-By: Alice <alice@example.com>` beside its single `Spec-Ticket: TASK-103` trailer (R12, R24)
But with only the attribution trailer or with no trailers, it exits 1 and stdout lists the side commit with "invalid side commit: side commit must carry exactly Spec-Ticket: TASK-103 and cite the same ticket TASK-103" (R1, R12, R24, INS-026/R3)
### S10: spec init records the project in the common Git directory
Given a project folder "app" inside a parent repository that has no commits and whose `core.hooksPath` points outside the common Git directory
When `spec init` runs in "app" and the before-edit hook then checks a governed file of "app" on the configured base branch
Then a project marker for "app" exists under "<git-common>/spec/projects/" and no file in that hooksPath was changed
And the edit is denied unless a bypass is active, both before the parent's first commit and before the setup commit (R10)
And `spec upgrade` writes the marker for an initialized project that lacks one, and running init or upgrade again leaves exactly one marker for the project (R10)
And the marker is keyed by the project's path relative to the work-tree root with symlinks resolved, so a copy of the project at another path in the same repository is not identified by it (R10, R13)
And without the marker, the other ownership evidence of R10 still applies, and a marker never allows an edit that its absence would deny (R13)
### S11: The pull hook reads earlier IDs without re-validating history
Given Git hooks are installed, a trailerless `git pull` merge into the base branch is pending, and first-parent history since `enforceSince` holds older commits that `spec verify-history` reports as offenders or cannot validate
When pre-merge-commit checks the pull
Then it reads the checkout's `.git/MERGE_MSG` at the path Git reports and, with no ticket or bypass trailer in the footer, validates only the incoming `HEAD..MERGE_HEAD` range without re-validating the older first-parent commits. If Git has no `MERGE_HEAD` yet but supplies `FETCH_HEAD`, pre-merge-commit checks `HEAD..FETCH_HEAD` and treats a missing message file as an empty message (R11)
And every bypass ID an older first-parent commit cites, and every ticket ID an older two-parent first-parent commit cites, counts as used whether or not that commit is valid, so an incoming commit that reuses one is refused (R11)
And an older commit that history cannot validate does not block a clean incoming pull (R11)
But in a shallow repository, or when `enforceSince` does not resolve, it refuses the pull with "could not validate incoming history" (R11)
But when `MERGE_HEAD` exists and the message file is missing, stdout is empty, the hook exits 1 and stderr is "spec refused this base-branch pull merge: could not validate incoming history: pending merge message is missing." (R11)
### S12: A staged symlink is governed by where it sits, and may not point outside the project
Given "repo" is on its base branch "main" with the hooks `spec init` installs and enforcement on, and "/elsewhere/notes.md" is a file outside the project
When a person stages "spec/leak.md" as a symlink to "/elsewhere/notes.md", or "tickets/LINK.md" as a symlink to "../../elsewhere/notes.md", and commits it
Then pre-commit refuses the commit and exits 1, and stderr starts "spec refused this base-branch commit:" and names the symlink's path and that it points outside the project (R14)
And it is refused the same way with an active bypass whose ADR is staged with it, and when `spec merge` brings it from a ticket branch (R14)
And when it is committed anyway, as with `git commit --no-verify`, `spec verify-history` lists that commit as an offender whatever its trailer, and exits 1 (R14, INV-011)
And a symlink "spec/readme-link.md" to "../README.md", inside the project, is refused without a ticket or bypass exactly as a plain file under "spec/" is, and is committed with a bypass (R14)
And a symlink outside the governed paths, such as "notes/link.md" to "/elsewhere/notes.md", is committed as before, and before-edit still denies a Write through a non-governed symlink to "spec/config.json" on the base branch (R14)
And before-edit denies a Write to "spec/leak.md" on the base branch, though the file it resolves to is outside the project (R14)
And a project opened through a symlinked folder, such as "/tmp" on macOS, governs the same paths (R14)
### S13: The pinned CLI changes on the base branch only through a ticket or a bypass
Given "repo" is on its base branch "main" with the hooks `spec init` installs, enforcement on and enforceSince at its setup commit
When a person commits a change to ".spec/bin/spec.cjs" without a ticket or a bypass
Then pre-commit refuses the commit, naming ".spec/bin/spec.cjs" among the staged governed paths, and exits 1 (R15)
And when it is committed anyway, as with `git commit --no-verify`, `spec verify-history` lists that commit as an offender and exits 1, as it does for a commit that removes ".spec/bin/spec.cjs" or one made before this version that changed ".spec/bin/" without a trailer, such as a plain commit of `spec upgrade`'s files (R15)
And `spec verify-history` gives that verdict by reading each commit's ".spec/bin/" as data and running none of it, so a later honest CLI lists the commit even when the CLI it installed would call itself clean (INV-010)
And the same change committed with an active bypass whose ADR is staged with it is accepted by pre-commit and by `spec verify-history` (R15)
And on a ticket branch a commit that changes only ".spec/bin/", such as an implementer's rebuilt bundle, is allowed and commit-msg adds `Spec-Ticket: <ID>`, so the ticket's `spec merge` that carries it is accepted by `spec verify-history` (R15)
And a ticket-filing, combine or `Spec-Roles` commit that also changes ".spec/bin/" is an offender (R15)
And `spec upgrade` that replaces ".spec/bin/" on the base branch commits nothing, and install.UpgradeResult.notes holds "setup wrote governed files; ask the person whether to open a bypass before committing them. If policy allows the agent to open it, ask the person to run spec bypass --approve from their own terminal in the primary checkout" (R15, INS-025/S1)
### S14: A shell command that writes a file tracked in a ticket worktree is refused
Given the project root "<root>" is the base checkout on "main", "PROP-201" has its worktree "<wt>" on "ticket/PROP-201", edit enforcement is on, and "src/app.ts" is tracked in that worktree's Git index
When the before-edit hook receives a Claude Code payload with tool_name "Bash", cwd "<root>", as a delegated stage's commands start in the project root (PIP-017/R2), and a tool_input.command that is any one of "cat > <wt>/src/app.ts <<''EOF''" with its heredoc, "echo x >> <wt>/src/app.ts", "npm test 2> <wt>/src/app.ts", "printf x | tee -a <wt>/src/app.ts", "sed -i '''' ''s/a/b/'' <wt>/src/app.ts", "sed -i.bak -e ''s/a/b/'' <wt>/src/app.ts" or "perl -pi -e ''s/a/b/'' <wt>/src/app.ts"
Then it returns permissionDecision "deny" with the reason "spec refused this shell command: it writes the tracked file src/app.ts; change files with your edit tools (Edit or Write), not the shell" (R16)
And a command of several parts, such as "npm test --prefix <wt> && echo done > <wt>/src/app.ts" or "npm test; FOO=1 sed -i '''' ''s/a/b/'' <wt>/src/app.ts", is refused the same way for the part that writes (R16)
And an Astro payload with astro_tool_name "mcp__astro__bash" and the same command in astro_tool_input.command is refused the same way (R16)
And a payload whose cwd is "<wt>" with the command "echo x > src/app.ts", or "<wt>/src" with "echo x > app.ts", is refused the same way and names "src/app.ts", the path from the worktree root (R16)
And a worktree reached through a symlinked folder, such as "/tmp" on macOS, gives the same verdict (R16)
### S15: Build, test and temporary writes for a ticket worktree still run
Given the project root "<root>" is the base checkout, "PROP-201" has its worktree "<wt>", edit enforcement is on, "src/app.ts" is tracked in "<wt>", "dist/" is ignored and "notes.tmp" is untracked
When the before-edit hook receives a Bash payload with cwd "<root>" whose command writes only an ignored, untracked or outside path, such as "npm run build --prefix <wt> > <wt>/dist/build.log", "npx vitest run --root <wt> 2>&1 | tee <wt>/dist/test.txt", "cat > /tmp/x.txt <<''EOF''", "npm test > /dev/null 2>&1", "sed -i '''' ''s/a/b/'' <wt>/notes.tmp" or "cat <wt>/src/app.ts > <wt>/notes.tmp"
Then it emits nothing and the command runs (R17)
And a command that names "<wt>/src/app.ts" without writing it emits nothing, such as "sed ''s/a/b/'' <wt>/src/app.ts", "grep ''>'' <wt>/src/app.ts", "echo ''x > <wt>/src/app.ts''" or "wc -l < <wt>/src/app.ts" (R16, R17)
And a write whose target it cannot resolve emits nothing: a target holding "$", a backtick, "~" or a glob character, such as "echo x > $FILE", and a relative target after a "cd" or "pushd" in the same command, such as "cd <wt> && echo x > src/app.ts" (R17)
And a write inside a nested shell or interpreter emits nothing, such as "bash -c ''echo x > <wt>/src/app.ts''", or a script such as "node <wt>/scripts/gen.js" that writes "<wt>/src/app.ts" (R17)
And when the check itself fails, as when Git cannot list the worktree's tracked files, or the payload has no command, it emits nothing and the command runs (R17)
### S16: A write outside every ticket worktree, or without edit enforcement, runs as before
Given the project root "<root>" is the base checkout, "PROP-201" has its worktree "<wt>", and "src/app.ts" is tracked in both
When the before-edit hook receives a Bash payload with cwd "<root>" and the command "echo x > src/app.ts", which writes the base checkout's file, or a payload whose cwd lies in no Git repository with the command "echo x > /elsewhere/app.ts"
Then it emits nothing and the command runs, and on the base branch the Git hooks remain the commit guard (R8, R18)
And with `enforce.edits` false, the command "echo x > <wt>/src/app.ts" from cwd "<root>" emits nothing and runs (R18)
And the plugin runs its before-edit hook for the Bash tool as well as for Edit, Write, MultiEdit and NotebookEdit (R18)
And a project whose pinned CLI predates this check emits nothing for a Bash payload, as before (R18, INS-015/R17)
And a refusal stops only that one Bash call: the next Bash call or edit in the session is checked on its own (R16, INV-014)
### S17: A failing pinned CLI does not block a shell command
Given the plugin's launcher delegates a before-edit hook to the project's pinned CLI, which exits 1 with "cannot load workspace" on stderr, as an older pinned CLI can when it errors while loading its workspace
When the hook receives a Claude Code payload with tool_name "Bash" and a command, or an Astro payload with astro_tool_name "mcp__astro__bash" and the same command
Then the launcher emits nothing on stdout and stderr and exits 0, and the command runs (R19)
But when the same pinned CLI fails the same way for a payload with tool_name "Edit", "Write", "MultiEdit" or "NotebookEdit", the launcher exits 1 and prints the pinned CLI's stderr, as before (R19)
And a payload that is not plainly a shell payload keeps the failure, such as one that is not valid JSON, one with no tool name, one with tool_name "Edit" and astro_tool_name "mcp__astro__bash", or one with tool_name "bash" (R19)
And the same failure on a hook event other than before-edit keeps the failure (R19)
And a refusal the pinned CLI gives with exit 0 for a shell payload, as in S14, reaches the caller unchanged (R16, R19)
### S18: Setting governed shared config on the base requires an active bypass
Given the project is checked out on its configured base branch "main", edit enforcement is on, `spec/config.json` is governed, and no bypass is active
When `spec config set maxParallel 2` targets that checkout through cli.ConfigSet
Then it exits 1 and prints `spec/config.json is governed on main; open a bypass first: spec bypass "<reason up to 72 characters>"` on stderr, without changing any file or opening a bypass (R8, R20)
And the same refusal holds with `--force` or when that base checkout is selected with a relative or absolute `--root` from a ticket worktree, including through a symlink to the spec root (R20)
And on a differently named configured base branch it names that branch instead of "main" (R20)
But while a bypass is active, the same shared edit and a second valid shared edit both save their values without consuming it; after the bypass expires, the next shared edit is refused again (R20, INS-015/R2)
And without an active bypass the same edit still writes to a ticket worktree selected from the base checkout (R20)
And on the governed base without a bypass, `spec config set delegation.claude-code.reviewer opus --local` still writes to config.local.json only, with the existing ignore handling of CLI-008/R5 (R20)
### S20: Every shared set on the base needs a bypass even when edit enforcement is off
Given the project's base checkout is "main", format.EnforceConfig.edits is false, and no bypass is active
When the developer uses cli.ConfigSet to run `spec config set maxParallel 2` against its `spec/config.json`
Then it exits 1 with the bypass message in S18 and changes no file (R20)
But with a valid bypass on "main", or in a ticket worktree without a bypass, the same set exits 0 and saves the value in the selected checkout (R20)
### S21: Only a person-opened bypass can remove the base's person-only policy
Given governed "main" has format.EnforceConfig.bypass "person", edit enforcement off and no active bypass
When an agent with live approval tries `spec bypass "<reason>"` and then uses cli.ConfigSet to set `enforce '{"edits":false}'`
Then the bypass request is refused under INS-015/S13 and the set exits 1 with the bypass message in S18 without changing any file (R20)
And even a still-active bypass opened by an agent under an earlier policy cannot authorize any shared set on the base (R20)
But with a bypass opened by a person under the current policy, the set saves the replacement object with no "bypass" key (R20, CLI-008/R6)
### S22: Detached HEAD at the configured base tip is guarded
Given `spec/config.json` is governed, edit enforcement is on, HEAD is detached at the tip of the configured base "main", and no bypass is active
When the developer runs `spec config set maxParallel 2` through cli.ConfigSet
Then it exits 1 with the bypass message in S18 and changes no file (R20, INS-015/R16)
### S23: Detached HEAD away from the configured base tip can write
Given the same enforcement and bypass settings as S22, but HEAD is detached at a different commit from the tip of "main"
When the developer runs `spec config set maxParallel 2` through cli.ConfigSet
Then it exits 0 and saves the new value to that checkout's config.json without a bypass (R20, INS-015/R16)
### S24: Overlapping sets check and write under the common Git lock
Given "main" has an active bypass and a shared set holds `spec/config.lock` in the common Git directory, which holds that process's PID
When a second cli.ConfigSet for a different key in the same file starts while the first set holds the lock
Then if the first releases the lock before the wait limit, the second reads the first set's saved config and, if the bypass is still active at the write, saves its own value without losing the first (R22)
But if the bypass expires while the second waits or before it writes, the second exits 1 with the message in S18 and the first change remains the only write (R20, R22, INS-015/R2)
And if the lock is left behind by a holder whose process has ended, the second takes it over and can write with a still-valid bypass (R22)
### S25: Config set refuses to write through a symlink
Given the target config file itself is a symlink to an otherwise valid config inside or outside the project, or is a dangling symlink, in a ticket worktree or on "main" with or without a bypass
When cli.ConfigSet is called with valid arguments targeting `spec/config.json` with a shared set or `spec/config.local.json` with `--local`, even while another process holds `spec/config.lock`
Then before reading the target or waiting for the lock, it exits 1 and prints "spec/config.json is a symlink; not written" for the shared set or "spec/config.local.json is a symlink; not written" for the local set on stderr (R23)
And neither the link, its target, nor any other file changes (R23)
### S26: An Astro model list is refused before checking the config file
Given `spec/config.local.json` is a symlink and a live process holds `spec/config.lock` in the common Git directory
When cli.ConfigSet is called with `delegation.astro.reviewer '[]' --local` or a non-empty JSON list for the same key, with or without `--force`
Then it exits 2 before the symlink check or lock wait without changing any file, and stderr starts "config.local.json delegation.astro.reviewer: a list of models is accepted only under claude-code" (R23, CLI-008/R9, CLI-008/S39)
### S27: Config set gives up after 60 seconds waiting for a live lock holder
Given one live process holds `spec/config.lock` in the common Git directory and the file holds its pid <n>
When another process starts a valid cli.ConfigSet in a ticket worktree while the first still holds that lock
Then the waiting process prints one notice on stderr as it starts waiting: "spec config set: waiting for the config lock held by pid <n>" (R22)
And if the lock is still held 60 seconds after waiting began, it exits 1 and stderr prints "spec config set: the config lock is held by pid <n>; run it again when it ends", without writing any file or removing the first process's lock (R22)
But with `SPEC_CONFIG_LOCK_TIMEOUT_MS` set to a positive whole number of milliseconds below 60,000, it uses that shorter limit, and with an unreadable holder's PID both messages use "pid ?" (R22)
And outside Git the same valid set succeeds without taking a lock or printing a wait notice (R22)
### S28: A dotted enforcement member is not a settable key
Given a live process holds `spec/config.lock` in the common Git directory
When the developer runs `spec config set enforce.edits false` through cli.ConfigSet
Then it exits 2 without waiting or writing, and stderr starts "unknown or unsupported config key enforce.edits; did you mean enforce?" (R23, CLI-008/R4)
### S29: A shared enforcement setting cannot be set with --local
Given a live process holds `spec/config.lock` in the common Git directory
When the developer runs `spec config set enforce '{"edits":false}' --local` through cli.ConfigSet
Then it exits 2 without waiting or writing, and stderr starts `--local is allowed only for delegation.<harness>.<role> and unavailableModels.<sonnet|opus|haiku|fable>` (R23, CLI-008/R5)

### S30: A ticket side commit can credit its contributors
Given an otherwise valid completion merge for "TASK-103" with a governed side commit whose message is `"Update validation\n\nSpec-Ticket: TASK-103\n\nCo-Authored-By: Claude Code <noreply@anthropic.com>\n"` with `\n` denoting a newline
When `spec verify-history` checks the merge
Then history is clean and it exits 0. It also exits 0 when the two trailers share the final paragraph in either order (R1, R24, INS-026/R1).
### S31: Conflicting, duplicate and wrong-ticket trailers are refused
Given an otherwise valid completion merge for "TASK-103" with a governed side commit carrying `Spec-Ticket: TASK-103` and an allowed attribution trailer
When `spec verify-history` checks variants that append `Spec-Bypass: ADR-103` or a second `Spec-Ticket: TASK-103` in the same paragraph as the ticket trailer, or replace the ticket trailer with `Spec-Ticket: TASK-104`
Then each exits 1 and stdout lists the side commit. It contains the added or replacement line verbatim with "multiple spec trailers" for the first two variants and "wrong ticket for merge" for the third (R1, R24, INS-026/R3).
### S32: An unknown or malformed footer line is refused
Given an otherwise valid ticket completion merge with a governed side commit carrying `Spec-Ticket: <ID>`
When `spec verify-history` checks variants that add `Approved-by-agent: Alice`, `Co-Authored-By : Alice`, `Reviewed-by:`, or `Thanks to everyone who helped.` in the same footer paragraph
Then each exits 1 and stdout lists the side commit with the added line verbatim and, respectively, "unknown trailer", "unknown trailer", "empty attribution trailer", or "non-trailer line in footer" (R24, INS-026/R2, INS-026/R3).
### S33: A bypass commit can credit a signer
Given an otherwise valid governed first-parent bypass commit with `Signed-off-by: Alice <alice@example.com>` above its single `Spec-Bypass: <ID>` trailer
When `spec verify-history` checks that commit and a variant with the sign-off in its own final paragraph below the bypass trailer
Then history is clean and the command exits 0 in both cases. Removing the bypass trailer or its matching record makes the commit an offender and the command exits 1 even though the sign-off remains (R24, INS-015/R7, INS-026/R1).

## Rules
- R1: A two-parent ticket completion merge carries the exact done ticket file from its second parent; the first parent is not done, and every governed side commit carries the same valid ticket trailer under R24. Completion IDs are single-use. Missing evidence and casual forgery are detected; a fabricated side branch with forged trailers remains a review risk. A bypass-authorized landing can have more than two parents and uses the bypass evidence of INS-015/R7 (WSP-012/R2 and R3).
- R2: Classify a two-parent pull merge under INS-026/R4. A trailerless pull is accepted only if its merge result meets R5 and each incoming governed commit independently meets its applicable history rules, including those for ticket-file-only changes, valid ticket completion with same-ticket side commits, one-use bypass commits and nested pulls. Squash, fast-forward and `git pull --rebase` delivery is unsupported.
- R3: No-Git and bare checkouts have no editable base and permit edits; broken Git checks in a worktree deny governed edits. Detached HEAD compares to the configured base tip, and CI does not disable history verification.
- R4: Upgrade warns when afterMerge is set while generatedGlobs is empty; no warning appears when afterMerge is absent or generatedGlobs is non-empty.
- R5: An ordinary two-parent merge may change governed content only to the clean merge-tree result, except generated paths, which may differ. Git before 2.38 falls back to parent-two equality for incoming-only paths and refuses paths changed by both parents. A matching one-use bypass record added in the merge commit authorizes other mismatches, including in a landing with more than two parents (INS-015/R7, WSP-012/R2), subject to R14.
- R6: With Git enforcement hooks installed, pre-merge-commit permits a trailerless pull merge only when its incoming governed history and merge tree validate by the history rules.
- R7: The repository used to classify an edit must be the project's own repository, not an unrelated parent repository; a parent with no project marker is treated as no Git and allows the edit.
- R8: Before-edit refuses a shell write only when it plainly writes a file tracked in a ticket worktree (R16); that hook does not check shell writes to the base checkout or anywhere else. `spec config set` checks its own shared write (R20). With Git hooks installed, pre-commit and pre-merge-commit block governed base commits and verify-history catches commits that bypass hooks.
- R9: Every Git diff reader used for governance or code-change evidence disables rename/copy detection, so a rename is a removal of its governed source and an addition of its destination. Pull pre-merge checks, ticket-merge history checks and reviewer diffs include the old source path.
- R10: The project repository is its own when the project root is the Git toplevel, a project marker for this project's path exists under `<git-common>/spec/projects/`, spec-managed hooks, `.git/spec-bypass.json` or `.git/spec/commit-token` exist in the common Git directory, `enforceSince` resolves to a commit there, or `spec/config.json` exists at the project-relative path while the parent repository already tracks files under that project path. The file names identify ownership regardless of contents. Whether either file grants any authorization is checked separately (INS-015/R2, INS-015/R4). This classification works before the initial commit and between init and the setup commit. A parent repository with no tracked files under a copied project's path is treated as unrelated even if that copy contains a working-tree config; an unresolved `enforceSince` alone does not identify a project. `spec init` and `spec upgrade` write the project marker whenever the project is in a Git repository, whatever `core.hooksPath` is.
- R11: The staged checks locate the checkout's pending message with `git rev-parse --git-path MERGE_MSG` and apply the same footer test as committed history (INS-026/R4). If `MERGE_HEAD` exists and the message file is missing, refuse with the error of S11. Without `MERGE_HEAD`, a missing file reads as an empty message. For pre-merge-commit only, `FETCH_HEAD` can then supply the incoming tip. The pull check validates only the incoming `HEAD..MERGE_HEAD` range or its `FETCH_HEAD` fallback. It collects previously used IDs from first-parent history since `enforceSince` without validating those commits: every bypass ID any of them cites and every ticket ID a two-parent one cites is used. An older commit that history cannot validate does not block a clean pull. A shallow repository or an unresolvable `enforceSince` refuses it. `spec verify-history` still reports old offenders, and invalid incoming governed commits remain refused.
- R12: Each stage commit, done or blocked (PIP-008/R1), base sync (PIP-002/R6), ticket store commit on the branch such as an answer (WSP-004/R2), ordinary `spec merge` candidate and afterMerge commit carries exactly one trailer line "Spec-Ticket: <ID>" for that ticket, whether or not spec's Git hooks are installed. For a merge candidate check the whole selected footer (INS-026/R5, WSP-011/R1). The PIP-035/R3 renumber commit also carries its mapping trailers. A ticket run through the pipeline and merged with `spec merge` passes `spec verify-history`. The check treats every side commit that changes a governed path alike, whoever made it: each one without valid same-ticket evidence under R1 is listed; a side commit that changes no governed path is not checked.
- R13: The project marker is ownership evidence only: anyone who can write the common Git directory can create or delete it. A forged marker can only make governed edits denied, and a deleted one falls back to the other R10 evidence, so the marker never authorizes an edit; spec decides from the marker that matches this project's resolved path.
- R14: Pre-commit, pre-merge-commit, commit-msg and history verification classify a path by where it sits in the Git index or commit tree, relative to the project, never by where a symlink at that path points: a symlink entry under a governed path (INS-015/R1) is governed like any file there, and one outside them is not. The verdict comes from the entry's path and Git mode, so it is the same where Git stores symlinks as text files (`core.symlinks` false). Only the project root, the spec root and the tickets directory are resolved through symlinks, so a project reached through a symlinked folder keeps its governed paths. Before-edit treats a target as governed when the path it names or the file it resolves to is governed. A symlink entry under a governed path whose target, read from the tree as text and resolved from the link's own folder through that same tree's entries, is absolute, leaves the project or loops, is refused: pre-commit and pre-merge-commit refuse a base-branch commit that adds or changes one even with a merge token or an active bypass, and history verification lists a first-parent commit that adds or changes one, or a merge that brings one in, as an offender whatever its trailer.
- R15: The pinned CLI under `.spec/bin/` is governed (INS-015/R1) and changes on the base branch only through a ticket (side commits carrying `Spec-Ticket: <ID>`, its `spec merge` and its generated-only afterMerge child, where `.spec/bin/` counts as generated) or a bypass. No spec-owned marker or trailer authorizes it, and a ticket-filing, combine or `Spec-Roles` commit that touches it is invalid (INS-015/R6): `spec upgrade` writes `.spec/bin/` and commits nothing, and on the base branch it adds the setup-wrote-governed-files note (INS-015/S8). History verification reads `.spec/bin/` in each commit as data, runs none of it, and lists any first-parent commit after its baseline that adds, changes or removes a file there without valid ticket or bypass evidence as an offender, commits made before this rule existed included. Pre-commit runs the pinned CLI the working tree holds, which a change to `.spec/bin/` has already replaced, and only warns when it is missing (INS-015/R11); for `.spec/bin/` it is a convenience, and history verification run by a CLI other than the one under review, plus review, is the enforcement (INV-010).
- R16: When edit enforcement is on, before-edit reads the command of a Claude Code `Bash` payload (`tool_input.command`) or an Astro `mcp__astro__bash` payload (`astro_tool_input.command`) and denies it when it plainly writes a file tracked in a ticket worktree: a worktree of the Git repository that holds the payload's cwd with a `ticket/<ID>` branch checked out. The cwd may be the project root, where a delegated stage's commands start and from where they name the worktree by absolute path (PIP-017/R2), a ticket worktree, or a folder inside one. The command is split into simple commands at `;`, `&&`, `||`, `|`, `&` and newlines, with quoted text and heredoc bodies never split or read as operators; the command word is the first word that is not a `NAME=value` assignment. A simple command plainly writes a path when it has an output redirection (`>`, `>>`, `>|`, `&>`, `&>>`, or one of these after a file descriptor number) to that path, its command word is `tee` and the path is one of its other words, its command word is `sed` with an option `-i…` or `--in-place…` (alone or in a short-option cluster) and the path is one of its other words, or its command word is `perl` with an option cluster that holds `i` before any `e`, such as `-i`, `-pi` or `-i.bak`, and the path is one of its other words. A heredoc into a file is a redirection. A target is taken as written when absolute and resolved against the payload's cwd when relative, with symlinks in each worktree root and in the target's folder resolved; it is refused when it then lies inside a ticket worktree and is in that worktree's Git index. A relative target from the project root therefore names the base checkout's file, which this check leaves to the Git hooks (R8). The deny reason is "spec refused this shell command: it writes the tracked file <path>; change files with your edit tools (Edit or Write), not the shell", where <path> is the first such path, relative to the worktree root.
- R17: The check stays conservative: a missed write is preferred over refusing a build or test command. It never refuses a write to an ignored, untracked or outside path (`/dev/null` and temporary folders among them), a file-descriptor duplication such as `2>&1`, an input redirection, or a word that only names a tracked file. A target holding `$`, a backtick, `~`, `*`, `?` or `[`, and a relative target after a `cd` or `pushd` earlier in the same command, are not resolved and not refused. Nested shells (`bash -c`, `sh -c`, `eval`), interpreters and scripts are not looked into. When the payload has no command, or the check cannot run, as when Git cannot list the worktree's tracked files, the command is allowed.
- R18: The plugin runs before-edit for the Bash tool too. A Bash payload that writes no file tracked in a ticket worktree, or any Bash payload with `enforce.edits` false, is allowed as before, and a pinned CLI that predates R16 emits nothing for it, so an older project runs every Bash command as before until `spec upgrade`.
- R19: When the plugin's launcher runs a before-edit hook through the project's pinned CLI and that CLI exits non-zero, the launcher drops the failure (no stdout, no stderr, exit 0) only for a payload plainly of the shell tool: tool_name exactly "Bash", or astro_tool_name exactly "mcp__astro__bash", with no other tool name given. An older pinned CLI that cannot load its workspace therefore cannot block every shell command (INS-015/R17 does the same for an unknown hook event). The shell check fails open, as R17 says of a check that cannot run; an edit's failure is not dropped, because a failed edit check stands (INS-015/R18), and nothing is dropped when the payload cannot be read as a shell payload or the event is another one.
- R20: After validating the resulting config (R23), the shared-write gate uses the target checkout's own HEAD, not the caller's checkout; Git keeps a separate HEAD per worktree ([Git worktree: DETAILS](https://git-scm.com/docs/git-worktree#_details)). The same checkout is identified through a symlinked root. An attached HEAD on the configured base branch, or a detached HEAD at its tip, counts as base (INS-015/R16, R3, R7, R10, R14). Every shared set of `spec/config.json` on the base requires a valid bypass, regardless of the key or whether `enforce.edits` is on. Under the current `enforce.bypass: person` policy only a person-opened bypass qualifies (INS-015/S13). If no bypass qualifies, exit 1 with the message in S18 and change no file. A set neither opens nor consumes a bypass. This gate never applies to `--local` settings (CLI-008/R5) or to a checkout off the base; a config change made in a ticket worktree is authorized to reach the base by the ticket's review and merge (INS-015/R13).
- R22: After the argument and symlink checks (R23), `spec config set` takes `spec/config.lock` in the repository's common Git directory, recording the holder's PID, and holds it from reading through validation, the bypass check and the write. No lock is taken outside Git. A lock whose holder's process has ended is taken over atomically as in PIP-002/R7. When a competing set starts waiting, it prints the notice in S27 once on stderr. It waits at most 60 seconds before exiting 1 with the refusal in S27, without changing any file or taking the held lock. For both messages use "pid ?" if the holder's PID cannot be read (PIP-027/S11). A positive whole number of milliseconds below 60,000 in `SPEC_CONFIG_LOCK_TIMEOUT_MS` lowers the wait for tests; all other values leave the default in effect, and none bypasses the lock. Check the bypass at the write under the lock; expiry before the write refuses the set (INS-015/R2).
- R23: First check arguments that do not require reading a config file (CLI-008/R4, CLI-008/R5, CLI-008/R8, CLI-008/R9). An unknown key, including an unsupported dotted member such as `enforce.edits`, a non-JSON value for a JSON key, a disallowed `--local` key, or any other argument error exits 2 without waiting for the lock. Next, before reading the target config or taking the lock, refuse a symlink with exit 1 as in S25: `spec/config.json` for a shared set or `spec/config.local.json` for `--local`, dangling or not. Then take the lock if applicable (R22), read the config and validate the resulting config (exit 2 on failure), and only then check the bypass gate (exit 1 on refusal, R20).
- R24: When `spec verify-history` validates a governed commit under the ticket or bypass rules, the footer must carry exactly one valid `Spec-Ticket: <ID>` or `Spec-Bypass: <ID>`. INS-026/R2 lists the permitted attribution trailers and the mapping trailers allowed only on a renumber commit. The verifier reads the footer under INS-026/R1 and reports refusals under INS-026/R3. Authorization requires the matching history evidence of R1, INS-015/R6 or INS-015/R7.

## Out of scope
- Hook installation and bypass lifecycle: INS-015
- Shell writes to files outside every ticket worktree: the Git hooks are the commit guard (R8)
- Writes from nested shells, interpreters and scripts (R17)

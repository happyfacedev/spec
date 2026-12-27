---
id: INS-015
title: Enforce the ticket workflow across edits and commits
module: install
status: active
decisions: [ADR-068, ADR-081]
---
## Intent
Once spec is set up, editing governed files on the base branch, committing them, and later verifying base history all require a ticket or a recorded emergency bypass. Ticket worktrees stay confined to their own root. WSP-012 covers coordinator landings under a bypass, and INS-022 covers merge attribution for history offenders.
## Behaviour
### S1: A governed edit on the base branch is refused
Given enforcement is enabled on the configured base branch and the target matches specGlobs, codeGlobs, testGlobs or protectedGlobs or is a reserved path under R1
When the before-edit hook receives an Edit, Write, MultiEdit or NotebookEdit payload for that file
Then it returns permissionDecision "deny" for each governed set and names /spec:feature, /spec:change, /spec:bug and `spec bypass` in the reason, while an ungoverned file is allowed silently (R1)

### S2: A ticket worktree cannot edit another checkout
Given the session cwd is inside a ticket worktree
When the before-edit hook targets a file inside that worktree
Then the edit is allowed
And when it targets a file outside that worktree, the edit is denied

### S3: Git hooks use the common git directory and preserve existing hooks
Given a repository is initialized or upgraded
When spec installs its Git hooks
Then pre-commit and commit-msg are installed in the common git directory's hooks folder
And an existing spec-managed hook that serves this same project path is updated, as INS-018/R1 says
And an existing non-spec hook is kept and the one line to add is reported

### S4: Only a ticket or bypass commit can change governed base-branch files
Given a base-branch commit stages governed files
When pre-commit runs without a fresh staged-set token or an active bypass
Then it refuses the commit
And commits on a ticket branch are allowed
And a `spec merge` commit uses a one-time merge-purpose token, carries `Spec-Ticket: <ID>`, and is allowed

### S5: History verification checks first-parent commits after its baseline
Given `spec verify-history` runs on the configured base branch
When a first-parent commit after `--since` or enforceSince touches governed files
Then it passes when the commit has a valid `Spec-Ticket: <ID>` under R6, including a ticket-file-only update with `Reviewed-by: Alice <alice@example.com>` beside the ticket trailer (INS-016/R24)
And it also passes when it has a valid `Spec-Bypass: <ID>`, or is a role-prompt update commit with `Spec-Roles: <version>` as INS-005/R5 says. A valid role update also passes with `Co-Authored-By: Alice` in the same footer paragraph as `Spec-Roles: <version>` (R6).
And otherwise it lists the offender and exits 1
And `--format json` returns the same offenders as JSON
### S6: A bypass is recorded, short-lived and consumed by a commit
Given a person authorizes one emergency base commit
When they run `spec bypass "<reason>"` and commit governed changes
Then the hooks stage one line in ".spec/bypasses.jsonl" with a bypass ID, the Git user, time, reason, first parent and changed paths (R2, R7)
And commit-msg adds `Spec-Bypass: <ID>` to that commit
And an unused bypass expires after one hour, with `.git/spec-bypass.json` removed when status next checks the expired bypass and clears any pending audit entry (R2, INS-024/S3)

### S7: Enforcement layers can be disabled independently
Given config.json omits `enforce`
When the CLI reads it
Then edit, commit and history enforcement are enabled
And a project may set any of `enforce.edits`, `enforce.commits` or `enforce.history` to false (R3)
### S8: Setup documents the workflow and establishes a history baseline
Given `spec init` or `spec upgrade` runs in a repository
When it updates setup files
Then it adds the same marked workflow rules to CLAUDE.md and AGENTS.md, creating either file when absent
And a second run updates the block without duplicating it
And init or upgrade initializes a missing enforceSince to the current HEAD
And it tells the person to open a bypass before committing governed setup files, or to run `spec bypass --approve` from their own terminal in the primary checkout so an agent can open one where policy permits (R8, INS-025/S1)
### S9: Spec-originated base commits use a one-time project marker
Given a spec command must commit governed files on the base branch
When it writes the one-time token `.git/spec/commit-token` in the common Git directory and commits immediately
Then the file holds the nonce, creation time, commit purpose and exact staged paths, and pre-commit consumes it when read for this checkout and accepts it only within its lifetime and when its purpose and path set match (R4)
And ticket filing commits carry `Spec-Ticket: <ID>` and touch only `tickets/<ID>.md`, and a `spec ticket combine` commit carries `Spec-Ticket: <INTO>` and its marker matches exactly the named tickets' files, and a `spec ticket close <ID> --superseded-by <SUPERSEDING>` commit carries `Spec-Ticket: <SUPERSEDING>` and its combine marker matches exactly `tickets/<ID>.md`, a resolved close uses the same exact path binding and carries the trailer in INS-021/R1, and a `spec init --update-roles --yes` commit carries `Spec-Roles: <version>`, its marker matches exactly the role prompts it wrote, and pre-commit also requires each staged one's sha256 to be listed for its role under <version> in the pinned CLI's shipped-prompt manifest (R4, R6)
And the marker is not a security boundary; CI history verification and review are the enforcement
And no environment variable can grant an equivalent exemption (R4)
### S10: An open bypass permits setup edits on the base branch
Given the person opens a bypass from the base branch
When the bypass state is active
Then before-edit allows governed setup edits on the base branch until the one commit is consumed or the hour expires
And the audit record is written when the governed change is committed (R5)
### S11: History accepts only ticket-backed commits
Given `spec verify-history` examines a governed first-parent commit
When it has `Spec-Ticket: <ID>`
Then the ticket definition exists in that commit and its definition and append-only log are the only touched ticket paths, or it is the ticket a combine commit folds others into, or belongs to a two-parent merge / its afterMerge child with ticket status done. An otherwise valid ticket-only update is accepted with `Signed-off-by: Alice <alice@example.com>` beside its single ticket trailer and refused if the ticket definition is missing despite the sign-off (R6, INS-016/R24)
And an unknown or unrelated ticket trailer is an offender, as is a `Spec-Roles: <version>` commit that touches anything but stage-role prompts whose sha256 the running CLI's shipped-prompt manifest lists for that role under <version>, such as a `<role>.local.md`, an edited `reviewer.md` or a version the manifest does not know (R6)
But a `Spec-Ticket: PROP-201` commit that also touches a non-ticket path, a ticket not absorbed into "PROP-201" in that commit, or one already absorbed before it, is an offender and exits 1, and a `Spec-Ticket: PROP-063` commit that touches only "tickets/PROP-073.md" is accepted when "PROP-073" was open or blocked with stage null at its parent and only its status became "absorbed" and "absorbed_into: PROP-063" was added, or when "PROP-073" was in_progress and the commit also changes its valid running role to null (INS-021/R2); in either case "PROP-063" is in that commit and not absorbed, and a quoted `status: "open"` becomes `status: "absorbed"` with its quotes kept; it is an offender when "PROP-073" was done or absorbed at its parent, has a running stage at its parent that the commit does not clear (INS-021/R2), stays blocked, or loses or gains any other byte, such as a history record or the quote marks of its status, or "PROP-063" is missing or absorbed (R6)
### S12: History accepts a new, single-use bypass record and historical ADRs
Given a governed first-parent commit has `Spec-Bypass: <ID>`
When that commit appends one matching record with its parent and changed paths
Then it is accepted only if no earlier first-parent commit cited that ID, including when `Signed-off-by: Alice <alice@example.com>` accompanies the bypass trailer (R7, INS-016/R24)
And a missing, edited, mismatched or reused record is an offender (R7)
But a historical trailer still validates with an ADR added by that commit with frontmatter `kind: bypass` (R7)
### S13: Agent bypasses require a person's approval
Given a person has issued a live approval for the project in its primary checkout (INS-025/S1)
When an agent runs `spec bypass "<reason>"` in that checkout under the default policy
Then the approval is consumed when the bypass opens, and the active state's "who" holds the harness in "agent", the Git user in "user", true in "approvedByPerson" and the consumed approval's ID in "approvalId" (R2, R8)
When the agent commits a governed change
Then the commit carries the matching bypass trailer and audit record with the same "who" (R7, R8)
But when format.EnforceConfig.bypass is "person", the agent's request exits 1 with "project policy is person-only; agents cannot open a bypass" on stderr and opens no bypass, even with live approval (R8)

### S14: Bypass state is scoped to one governed base-branch commit
Given a bypass is active on the base branch
When a ticket-worktree commit or a base commit without governed paths runs commit-msg
Then neither commit receives `Spec-Bypass` and the bypass remains active
And a governed base commit is allowed only when its bypass record is staged with it
And a ticket worktree cannot open a bypass, and a bypass status check from a temporary landing checkout that already contains the record leaves the bypass active in the base checkout until publication (R2, R9, WSP-012/S1)

### S15: Git hooks respect a project hooksPath
Given `core.hooksPath` points inside the work tree, such as `.husky`
When init or upgrade installs enforcement hooks
Then it leaves that directory and its hooks untouched
And reports the exact CLI integration line for each hook file (R10)

### S16: Installed hooks resolve the pinned CLI from the project subdirectory
Given the project is nested in a monorepo
When a Git hook runs from the checkout root
Then it resolves the pinned CLI relative to the project path recorded at installation
And if that CLI is missing it warns and exits successfully without blocking the commit (R11)

### S17: History verification uses an explicit or discoverable base
Given `spec verify-history` runs in a full or shallow checkout
When `--base <ref>` is supplied or the configured base is unavailable
Then it checks that ref, otherwise `origin/<base>`, otherwise `HEAD`
And in a shallow repository it fails with an instruction to fetch full history using `fetch-depth: 0` (R12)

### S18: A ticket completion merge validates every governed side commit
Given a governed two-parent base merge cites `Spec-Ticket: <ID>`
When history verifies its second-parent side history
Then the merge definition exactly matches the second parent's done definition and was not done at the first parent
And its event log keeps both parents' stage records in their original order (R13)
And every governed side commit independently validates and carries the same `Spec-Ticket: <ID>`
And a missing, different, invalid or reused ticket trailer makes an ordinary completion merge an offender (R13). A valid bypass record and trailer authorize a landing with more than two parents and no ticket completion trailer (R13, WSP-012/S1)

### S19: A non-spec merge into base is guarded before merge commit
Given `spec init` or `spec upgrade` installs Git hooks
When a merge into the branch named by the committed format.Config.baseBranch stages governed paths without an authorized token or an active bypass
Then `pre-merge-commit` refuses it using the same rules as `pre-commit`, including, when the committed base ref cannot be resolved, telling the person to run `spec bypass "<reason>"` from their own terminal in the primary checkout (R14, PIP-046/S19)

### S20: The edit guard reads Claude Code and Astro tool paths
Given a before-edit hook receives a Claude Code or Astro tool payload
When the tool is `Edit`, `Write`, `mcp__astro__edit` or `mcp__astro__write`
Then it checks `tool_input.file_path` or `astro_tool_input.file_path` and applies the same governed edit rules (R15)

### S21: Base detection follows the target checkout
Given an edit targets a governed file in a Git checkout
When the hook determines whether that checkout is the base branch
Then it queries the repository and branch containing the target file, not only the session cwd
And a detached HEAD exactly at the base tip is treated as base (R16)

### S22: A newer plugin keeps old pinned hooks silent and asks for upgrade
Given the plugin invokes a project pinned CLI that predates an enforcement hook
When that pinned CLI refuses an unknown Claude Code hook event
Then the plugin exits successfully and emits nothing for that event, except that a before-agent spec stage request is refused as INS-020/S20 says
And session-start says edit/commit/history enforcement needs `spec upgrade` (R17)

### S23: An edit-check failure denies governed paths only
Given the before-edit check errors for a candidate path
When that path is governed
Then it returns a deny with `spec could not check this edit: <error>; fix spec or ask the person for a bypass`
And an error while checking a non-governed path does not deny it (R18)

### S24: Bypass IDs are separate from decisions
Given a ticket branch adds a decision
When the person opens a bypass from the base branch
Then it has a bypass ID and creates no decision file (R19)
But a request on the ticket branch is refused (R19)

### S25: Init and upgrade preserve config formatting while setting enforceSince
Given a valid config.json has no `enforceSince`
When init or upgrade records the current HEAD as the history baseline
Then it inserts only the missing property and preserves all existing JSON text and formatting (R20)

### S26: A history ticket authorizes only its own one-time completion merge
Given a ticket is not done at the first parent of a governed two-parent base merge
When that merge carries the ticket's done state from its second parent and cites its ID
Then history accepts the merge only if its side commits cite that same ticket ID
And history rejects a ticket already done at the first parent or reused by another base merge
And history rejects a side commit that cites another ticket ID
And history accepts an afterMerge child only when it cites the same ticket and every changed path is generated by spec or `generatedGlobs`
And history rejects an afterMerge child that changes source or ticket paths (R6)
And a failed first-parent path diff returns a history error instead of a clean result
And a failed second-parent history walk returns a history error instead of a clean result

### S27: New governed paths are checked from their nearest existing ancestor
Given a governed target path may contain directories that do not exist yet
When before-edit checks that target on the base branch
Then it finds the repository from the nearest existing directory and denies the edit
And a Git check failure for a governed target is denied as a check error, not allowed (R16)

### S29: Ticket filing preserves unrelated staged changes
Given an unrelated path is already staged on the base branch
When `spec ticket new` commits its ticket using a pathspec
Then Git hooks use their own checkout's Git environment, so the marker matches the temporary index path set seen by the hook (R4)
And the ticket commit contains only `tickets/<ID>.md`
And the unrelated path remains staged for a later commit (R4)

### S30: An external core.hooksPath is never modified
Given `core.hooksPath` resolves outside the common Git directory's `hooks` folder
When init or upgrade installs enforcement hooks
Then it leaves every file in that hooksPath untouched
And it reports the exact CLI integration line for pre-commit, pre-merge-commit and commit-msg (R10)

### S31: Missing Git hook integration is visible in session-start and CI
Given the Git hooks are absent or their `core.hooksPath` files lack the reported spec integration lines
When the main session runs session-start or CI runs `spec lint --ci`
Then session-start adds one missing-hooks line and lint reports one L033 warning naming them
And neither warning appears when all three hooks are installed or integrated (R10)

### S32: Cancelling a bypass clears its uncommitted log line
Given a commit attempt staged a bypass record and then stopped
When the person runs `spec bypass --cancel`
Then it removes the active state and the uncommitted record from the log and index, preserving all committed records (R2)

### S33: Spec-init asks for a bypass before authoring on the enforced base
Given spec-init is about to write initial spec files on an enforced base checkout
When no ticket worktree can hold the initial spec
Then it asks the person to run `.spec/bin/spec bypass --approve` from their own terminal in the primary checkout and opens the bypass with `.spec/bin/spec bypass "initial spec setup"` before writing any files. With format.EnforceConfig.bypass set to "person", it asks the person to run the opening command themselves and waits for an active bypass (R8)
And it explains one-hour/one-commit expiry and stops writing if either ends the window, repeating the same request for a fresh approval or a person-opened bypass before resuming (R8)

### S34: Bypass help and the long-reason refusal state the same limit
Given a person on the base has no active bypass and a reason made of 35 "🙂", two spaces and another 35 "🙂", with one space on each end
When the person runs `spec bypass --help`
Then it exits 0 and its help states that a bypass reason is at most 72 characters (R21)
And in a fresh run with that reason, a bypass opens and stores the trimmed reason (R21)
But in a fresh run with a third space between the two runs of emoji, it exits 1 and prints "the bypass reason must be at most 72 characters" on stderr without opening a bypass or writing a decision (R21)

### S35: The base edit guard silently allows an unmatched model file
Given edit enforcement is enabled on the configured base branch and "models/.gitignore" is assigned to the implementer by PIP-005/R7 because it matches no configured glob and lies outside the reserved paths in R1
When the before-edit hook receives an Edit payload for that file
Then the edit is allowed with no output (R1)

## Rules
- R1: Governed paths match specGlobs, codeGlobs, testGlobs or protectedGlobs, or are in the spec root, the tickets directory or the pinned CLI folder `.spec/bin/`, or are the audit log ".spec/bypasses.jsonl" under the project. An unmatched path outside those reserved paths remains ungoverned under the implementer fallback (PIP-005/R7). The base edit guard allows it silently.
- R2: Bypass state is the JSON file `.git/spec-bypass.json` in the repository's common Git directory, shared by its worktrees. A newly opened bypass stores "id", "reason", "createdAt", "expiresAt", "who" with "user", "agent" and "approvedByPerson", and "openedByPerson". An agent-opened bypass also stores "approvalId" in "who" (R8). Historical state can also carry "decisionPath" for its ADR. A bypass becomes inactive as soon as the applicable HEAD records it (the base checkout's HEAD for a landing, R9) or the one-hour expiry is reached. A check that prunes state removes it when it finds it used or expired. For an expired bypass with an audit-log ID, remove the state file only if any pending uncommitted log entry can be cleared. Cancel removes an uncommitted line and its staged entry while preserving committed records. Presence of the state file also counts as Git root ownership evidence for edit enforcement (INS-016/R10).
- R3: Enforcement is enabled unless its corresponding config.enforce value is false.
- R4: Git hooks use the Git environment for their own checkout, including the temporary index for `git commit -- <pathspec>`. Before a governed commit it owns, spec writes the JSON token `.git/spec/commit-token` in the common Git directory. It holds a "nonce" of 64 lowercase hexadecimal characters, "createdAt", the commit "purpose" and its expected staged "paths". The purpose names the operation and its ticket or role version where applicable. When bound to a merge worktree or a parent commit it also holds "mergeWorktree" or "parent", which must match the checkout's resolved path or HEAD respectively. The staged-path hooks require a valid timestamp zero to less than 60 seconds old and the exact staged path set regardless of order. A ticket-filing token binds exactly `tickets/<ID>.md`, a combine token the files of the named tickets, a close token only the retired ticket's file, and a role-update token exactly the staged prompts that match the pinned CLI's shipped-prompt manifest (INS-005/R5). Pre-merge-commit can check the token without consuming it. Pre-commit consumes a token for the current checkout when it reads it, even when it fails validation. After the commit attempt spec removes any token of its own that remains. The token's presence also counts as Git root ownership evidence for edit enforcement (INS-016/R10). Anyone with write access to the common Git directory can place the file, so CI history verification plus review are the enforcement for a committed result.
- R5: An active bypass permits base-branch edits; the audit record is written during the governed commit.
- R6: A ticket trailer is valid for a ticket-only update; a single-parent combine commit that touches only ticket files, the cited ticket's among them, where every other ticket it touches is absorbed into the cited ticket in that commit and was not absorbed at its parent; a single-parent superseded close commit that touches only ticket files, not the cited ticket's, where each ticket it touches makes the exact close transition of TKT-012/R10 (including the running-stage case in INS-021/R2) and absorbed_into names the cited ticket, which is in that commit and not absorbed; a two-parent merge that carries the unchanged done ticket from parent two while it is not-done at parent one and is its only base merge, or that merge's same-ticket afterMerge child touching only generated paths. History reads the ticket trailer under INS-016/R24. A `Spec-Roles: <version>` trailer is valid only on a single-parent commit where every touched path is a stage-role prompt `<spec root>/roles/<role>.md` whose sha256 the running CLI's shipped-prompt manifest lists for that role under <version>; the commit's files are read as data and nothing from it or its history is run; an unknown version, a `.local.md`, a removed file or any other content makes it an offender (INS-005/R5). History reads the role trailer from the final paragraph only and accepts attribution under INS-026/R2 in that same paragraph.
- R7: A bypass trailer is evidence for one matching record appended by that commit with the same first parent and changed paths and is valid only once on first-parent history. A historical bypass ADR added by its own commit remains valid. History reads the bypass trailer under INS-016/R24.
- R8: An agent may open a bypass only by consuming a valid person-issued approval under INS-025. With format.EnforceConfig.bypass set to "person", refuse agent requests even with valid approval and leave it unused. The audit record keeps the Git user and person approval, with a harness and approval ID for an agent opening and a null agent for a person opening directly. Spec-init requires a live bypass before writing on the enforced base when no ticket worktree can hold the initial spec, and repeats the request in S33 if the bypass is used or expires.
- R9: Bypass is a base-branch exception. Ticket worktrees and the temporary checkout for a landing candidate cannot open or retire it. The base checkout's HEAD decides whether the bypass is active or whether its audit record makes it used, including for a cancellation during the gate and the recheck before publication (WSP-012/R3). The audit record is part of the governed commit it authorizes.
- R10: Hook installation writes only to `<git-common>/hooks`; any other hooksPath is untouched and gets three integration lines, while session-start and lint --ci warn until all hooks are installed or integrated.
- R11: A Git hook locates the CLI from the project path relative to the active worktree root; a missing CLI is a warning, not a commit failure.
- R12: History verification targets an explicit base when given; otherwise it resolves the configured base, its origin-tracking ref, then HEAD, and requires non-shallow history.
- R13: A ticket-backed two-parent completion merge carries the exact second-parent definition and preserves each parent's event order, changes its status from not-done to done, and every governed side commit carries that same ticket trailer. Ticket branches use `spec merge`, not squash, rebase or fast-forward. A bypass-authorized landing under WSP-012/R2 and R3 can have more than two parents. Its matching bypass trailer and record (R7) supply the authorization.
- R14: `pre-merge-commit` and `pre-commit` apply the same base-branch staged-path authorization rule, using the base and committed policy selected under PIP-046/R1. If the committed base ref cannot be resolved, ticket authorization or an active, approved bypass still authorizes a governed commit. With neither, the hooks refuse the commit with the resolution diagnostic (PIP-045/R2) and tell the person to run `spec bypass "<reason>"` from their own terminal in the primary checkout and commit the corrected format.Config.baseBranch with the hooks enabled. The bypass is recorded and consumed under R2 and R7 (PIP-046/S19). For other unavailable base or policy evidence, the hooks refuse a governed commit with the applicable diagnostic (PIP-046/R3).
- R15: The before-edit adapter normalizes Claude Code and Astro tool names and file-path payloads before asking the shared guard.
- R16: Base-branch edit enforcement uses the target's nearest existing directory; Git check failure denies governed edits, and detached HEAD equals base only at the configured base tip.
- R17: A newer plugin suppresses unknown hook-event failures from the pinned CLI and uses session-start to tell the person to upgrade enforcement support.
- R18: Errors in edit enforcement fail closed only when the candidate path is governed; the deny asks the person for a bypass instead of authorizing one automatically.
- R19: Bypass IDs are independent of ADR numbering. A bypass cannot be opened from a ticket worktree.
- R20: `enforceSince` initialization is a textual insertion/replacement in config.json, never a JSON reserialization.
- R21: A bypass reason may have at most 72 Unicode code points after trimming leading and trailing whitespace. Interior spaces each count, including repeated spaces. `spec bypass --help` and the refusal for an overlength reason both state that maximum.

## Out of scope
- Parsing shell commands for writes: INS-016 refuses plain shell writes to files tracked in a ticket worktree; for every other path the Git hooks are the commit guard.
- Ticket contents and their queue groups: tickets

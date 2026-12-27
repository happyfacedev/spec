---
id: PIP-016
title: Give the reviewer the branch's diff
module: pipeline
status: active
invariants: [INV-025]
---
## Intent
The reviewer judges the ticket's work as a whole, and after a fix stage the fix alone. Tests the implementer changed are shown apart. The brief shows the ordinary code and test patches that fit, and names generated changes and any other changes whose patches do not fit, with line counts and commands to inspect them in the ticket's worktree. A diff that cannot be made is reported inside the brief, never as a failure.

## Behaviour
### S1: The diff against the base, on code and test files
Given the config's `codeGlobs` is ["src/**"], `testGlobs` is ["tests/**"] and `baseBranch` is "main"
And "ticket/TASK-101" committed "src/providers/select.ts" holding "export const select = 1;" and "NOTES.md"
When `spec brief reviewer TASK-101` runs through pipeline.Brief on that branch
Then "## Diff" starts "`git diff main...HEAD` on src/**, tests/**" and holds a "diff" fence with the line "+export const select = 1;"
And the brief does not mention "NOTES.md" (R1)

### S2: Another base
Given the branch of S1 and a branch "release"
When `spec brief reviewer TASK-101 --base release` runs through pipeline.Brief
Then "## Diff" starts "`git diff release...HEAD` on src/**, tests/**" (R1)

### S3: A base that does not exist
Given no branch "no-such-branch"
When `spec brief reviewer TASK-101 --base no-such-branch` runs through pipeline.Brief
Then "## Diff" is "`git diff no-such-branch...HEAD` on src/**, tests/**: unavailable (<first line of git's error>)" and the exit code is 0 (R2)

### S4: Nothing changed
Given the branch has no commit touching code, test, generated or machinery files
When `spec brief reviewer TASK-101` runs through pipeline.Brief
Then "## Diff" is "`git diff main...HEAD` on src/**, tests/**: no changes" (R5)
But after the branch commits only "AGENTS.md" and "spec/config.json", "## Diff" shows both patches, with `--base main` too (R1, PIP-071/R1)
But after the branch commits only ".spec/bin/spec.cjs" under ".spec/bin/", outside the code and test globs, "## Diff" lists it as generated instead of saying ": no changes" (R1, R3, R5)

### S5: Not a repository
Given the project is not a git repository
When `spec brief reviewer TASK-101` runs through pipeline.Brief
Then "## Diff" ends ": unavailable (not a git repository)" (R2)

### S6: Only the reviewer gets a diff
Given the branch of S1
When pipeline.Brief runs for the implementer, the tester or the spec-writer
Then the brief has no "## Diff" group

### S7: Generated files are listed even outside the code and test globs
Given the spec root is "spec", format.Config.codeGlobs is ["src/**"], and format.Config.testGlobs is ["tests/**"]
And the base config's format.Config.generated has format.GeneratedConfig.globs ["src/gen/**", "plugin/scripts/**"] and a format.GeneratedConfig.command that would create "rebuilt.txt" if run
And its legacy "generatedGlobs" is ["src/gen/bundle.js", "tests/legacy/**"]
And the branch changes "src/app.ts", adds "src/gen/bundle.js" with 3 lines, removes "tests/legacy/generated.ts" with 2 lines, and replaces one line each in "plugin/scripts/spec.cjs" and ".spec/bin/spec.cjs"
When pipeline.Brief runs for the reviewer with room for the whole ordinary patch
Then "## Diff" shows the patch for "src/app.ts" and no patch for any of the generated paths (R3)
And "Generated files (patches not shown)" lists each of those four paths exactly once with its additions and deletions, including "src/gen/bundle.js: +3 / -0" and "tests/legacy/generated.ts: +0 / -2" (R3, R5)
And the brief says "Review the whole change, including files listed below without patches.", and "rebuilt.txt" is not created (R3, R5, INV-025)

### S8: A legacy install has no extra built-in generated paths
Given a project whose spec root is ".claude/skills/chat-spec", with format.Config.codeGlobs covering that folder
And the base config names no generated paths, and the branch changes ".claude/skills/chat-spec/scripts/spec", ".claude/skills/chat-spec/index.md", ".claude/skills/chat-spec/_generated/graph.json" and ".spec/bin/spec.cjs"
When pipeline.Brief runs for the reviewer with room for all ordinary patches
Then "## Diff" shows all three changes under the legacy spec root inline, and its generated listing contains only ".spec/bin/spec.cjs" with counts and a replay command (R1, R3, R5)

### S9: When the patch is too large, the highest line counts go first
Given the branch changes "src/long.ts", "tests/middle.ts" and "src/small.ts", all ordinary review paths
And their added plus deleted line counts decrease in that order, but "src/small.ts" has longer lines and a larger patch than "src/long.ts"
And the diff budget is the size of the complete patch for "src/small.ts" alone
When pipeline.Brief runs for the reviewer
Then "Files over the diff budget (patches not shown)" lists "src/long.ts" and "tests/middle.ts" with their individual addition and deletion counts and a replay command for each, and neither patch is inline (R4, R5)
And the complete patch for "src/small.ts" is inline, at the budget boundary, and that path is not listed as omitted (R4)
But when the budget fits the two smaller-line-count patches together and not the whole patch, only "src/long.ts" is listed (R4)

### S10: A move still exposes the governed source removal
Given the checkout's format.Config.codeGlobs is ["src/**"] and format.Config.testGlobs is ["tests/**"], and format.GeneratedConfig.globs in the base tip's config names "src/gen/**"
And the branch moves the two lines of "src/handwritten.ts" unchanged to "src/gen/output.ts" and moves governed "tests/before.ts" to "docs/after.ts" outside the code and test globs
And the deletion of "src/handwritten.ts" does not fit the diff budget
When pipeline.Brief runs for the reviewer
Then "Generated files (patches not shown)" lists only "src/gen/output.ts" with "+2 / -0", and "Files over the diff budget (patches not shown)" lists "src/handwritten.ts" with "+0 / -2" (R3, R4, R5, INS-016/R9)
And the in-scope removal of "tests/before.ts" is shown or listed even though its destination "docs/after.ts" is outside review scope (R1, INS-016/S7)
And running each command for the move into "src/gen/" shows only its own addition or deletion, never a rename (R6, INS-016/R9)

### S11: Ties, binary counts and a budget too small for any patch
Given the checkout's format.Config.codeGlobs is ["src/**"], format.Config.testGlobs is empty, and the base tip's config sets no generated globs
And "src/a.ts" and "src/b.ts" have the same number of added plus deleted lines and the same patch size, and "src/data.bin" is a binary change with no Git line counts
And the diff budget fits either text patch together with the binary patch, but not all three
When pipeline.Brief runs for the reviewer
Then only "src/a.ts" is listed without its patch (R4)
But when the budget is smaller than every individual patch, "## Diff" has no inline patch and all three are listed with commands (R4, R5)
And "src/data.bin" is marked "binary (line counts unavailable)", not "+0 / -0" (R5)

### S12: Replay treats paths and config as data
Given the ticket worktree is reached through a symlink and its absolute path contains an apostrophe and a space
And the checkout's format.Config.codeGlobs is ["src/**"] and format.Config.testGlobs is empty
And format.GeneratedConfig.globs in the base tip's config names "src/bundle.ts", but the committed change is to the symlink "src/Bundle.ts", whose target lies outside the worktree
And "src/a' $notes [x].ts" and "src/a' $notes x.ts" also change, a text conversion or external diff driver is configured for them, and none of the patches fits the diff budget
When pipeline.Brief runs for the reviewer from another directory and the reviewer runs the command for "src/a' $notes [x].ts" from that directory
Then "src/Bundle.ts" is listed as over budget, not generated, using its committed path without following the symlink (R3, R4)
And the command shows only the selected patch, not the other file's patch, without expanding the dollar or bracket characters, interpreting the apostrophe as shell syntax, or running a diff driver or text conversion (R6, INV-025)

### S13: A second brief does not change the comparison the first one is reviewing
Given a reviewer brief starts comparing a ticket worktree with its base and resolves the base tip, merge base and ticket tip
When the worktree's branch tip and base branch move while that brief is being made, including a change to the base's generated globs, and a second reviewer brief starts after the move
Then the first brief's counts, patches, replay commands and generated classification use the original comparison and base config, and the second's use the new ones (R3, R6)
And running a command from the first brief after the move still shows the patch for the original comparison (R6)

### S14: An incomplete comparison is not an empty diff
Given a branch with an in-scope change for which Git cannot report a complete diff
When pipeline.Brief runs for the reviewer
Then "## Diff" reports ": unavailable (<first line of git's error>)", not ": no changes" or a partial diff, and the exit code is 0 (R2)
But when the caller supplies an option-like string as pipeline.Brief.base that does not name a commit, "## Diff" reports it as unavailable as in S3, the exit code is 0, and the value is not interpreted as a Git option and no replay command is printed (R2, INV-025)

### S15: The command, skill and delegated task show the same omitted changes
Given "TASK-101" is ready for its reviewer stage and its worktree has both a generated change and an ordinary patch that exceeds the diff budget
And the project's reviewer prompt predates the diff budget and says nothing about omitted patches
When "spec next TASK-101 --format json" returns the reviewer task as cli.Next.task and the reviewer asks for the brief in that worktree with "spec brief reviewer TASK-101" and with the brief skill's "reviewer TASK-101" through pipeline.Brief.stdin
Then all three show the same "## Diff", with the two omitted changes, their counts and commands, and "Review the whole change, including files listed below without patches." (R5, PIP-017/S3)
And the project's reviewer prompt is unchanged

### S16: A non-ASCII path is listed and replayed as its literal name
Given the ticket edits the ordinary review path "src/café.ts" and its patch does not fit the diff budget
And Git's core.quotePath is true
When pipeline.Brief runs for the reviewer and the reviewer runs that file's replay command
Then the entry shows "src/café.ts", not Git's octal-escaped display name, and its command prints the patch for that file (R5, R6)
But when the budget fits the patch, it is inline and its diff header keeps Git's octal-escaped path, with core.quotePath unchanged (R6)

### S17: A project in a repository subfolder
Given the spec root is "repo/spec" and format.Config.projectRoot is "../app", as in FMT-002/S13
And the base config's format.GeneratedConfig.globs names "gen/**", and the ticket edits "app/gen/bundle.js" and "other/gen/bundle.js" in the repository
When pipeline.Brief runs for the reviewer and the reviewer runs the listed command from outside the ticket worktree
Then "Generated files (patches not shown)" lists "app/gen/bundle.js", not "gen/bundle.js" or "other/gen/bundle.js" (R3, R5)
And the replay uses the repository-root-relative path "app/gen/bundle.js" and prints only its patch (R6)

### S18: The base revision supplies generated globs and reviewer budgets
Given the ticket forked before the selected base tip set format.Config.generated to name "src/gen/**" and set format.Config.budgets high enough for the ordinary patch and the reviewer brief with one omitted-file entry
And the ticket changes "src/gen/bundle.js" and "src/handwritten.ts", and commits a config that replaces those generated globs with "src/handwritten.ts" and both reviewer budgets with 1 token
When pipeline.Brief runs for the reviewer
Then "src/gen/bundle.js" is listed as generated, "src/handwritten.ts" is inline, and the brief does not warn that it is over budget (R3, PIP-013/R7, INV-025)

### S19: Invalid base settings use the defaults, not the ticket's replacements
Given the selected base's format.Config.generated has format.GeneratedConfig.globs ["../outside/**"] and its format.Config.budgets sets "brief.reviewer" to -1 and "brief.reviewer.diff" to 0 or a non-integer
And the ticket has a valid replacement config marking "src/app.ts" generated and setting both reviewer budgets to 1 token
And the branch changes "src/app.ts" and ".spec/bin/spec.cjs", and the ordinary patch and the reviewer brief with one omitted-file entry fit their respective defaults
When pipeline.Brief runs for the reviewer with the default base
Then "## Diff" is unavailable with the committed-config problem from PIP-046/R3 (R2)
When the caller explicitly supplies the same base as pipeline.Brief.base
Then "src/app.ts" is inline and ".spec/bin/spec.cjs" is listed as generated, since there are no usable project-generated globs and the default diff budget applies (R1, R3, PIP-013/R7, INV-025)
And the reviewer brief does not warn that it is over budget (PIP-013/R7)

### S20: At most 200 omitted files get individual entries
Given the comparison has 199 ordinary patches that must all be omitted and three changed generated paths
When pipeline.Brief runs for the reviewer
Then it lists all 199 ordinary omissions and only the lexically first generated path, with counts and a replay command for each, and after the listings shows "… and 2 more files" (R5)
And the brief tells the reviewer to review the whole change and gives a command that replays the complete committed comparison, including the two unlisted paths (R5, R6)

### S23: Tests the implementer changed are shown apart
Given "PROP-201" is ready for its first "reviewer" stage, its tester added "tests/fallback.test.ts", and its implementer changed "src/fallback.ts" and one line of that test file, recorded with pipeline.StageRecord.testEdits [{path: "tests/fallback.test.ts", scenario: "PRV-002/S4"}]
When pipeline.Brief runs for the reviewer
Then "## Diff" holds "### Tests the implementer changed" before the ordinary patches, with the line "- tests/fallback.test.ts: PRV-002/S4" and a patch of that one line alone (R7)
And the ordinary patches are those of a ticket with no such record (R1, R7)

### S24: The review after a fix stage reads the fix in three groups
Given the reviewer asked for changes on the "PROP-201" of S23 with a spec finding that cites "PRV-002/R1", and its fix stage changed that rule's text, "tests/fallback.test.ts" and "src/fallback.ts", listing the test file with "PRV-002/S4"
And the base brought a change to "src/other.ts" into the branch after that review
When pipeline.Brief runs for the reviewer
Then "## Diff" holds "### Spec", "### Tests the implementer changed" and "### Code" in that order, each with only the fix stage's changes to its own files, and ends with the full comparison command of R6 (R7)
And it neither shows nor lists "src/other.ts", the rebuilt "spec/index.md" or the changes made before that review (R7)
But when the fix stage changed only "src/fallback.ts", only "### Code" is there (R7)

### S25: A fix that took a hand-off is shown whole
Given the reviewer asked for changes on the "PROP-201" of S23, its fix stage changed "src/fallback.ts" and ended as a hand-off (PIP-008/R13), the tester then changed "tests/fallback.test.ts", and a second implementer stage changed "src/retry.ts"
When pipeline.Brief runs for the reviewer
Then "## Diff" holds "### Tests the tester changed" with the tester's patch, then "### Code" with the patches of both implementer stages, and nothing from an earlier round (R7)
But when the fix went back through the spec-writer (PIP-061/S2), "## Diff" shows the whole branch, as in S23 (R1, R7)

## Rules
- R7: A reviewer brief shows, under "### Tests the implementer changed" in "## Diff", the pipeline.StageRecord.testEdits recorded since the last done reviewer stage, one line per entry as "- <path>: <scenario>", and the whole patch of each file as those implementer stages' commits made it, so an edit beyond the scenario named is seen. When the last done reviewer stage asked for changes and no spec-writer stage ran since, "## Diff" shows the fix in place of the whole branch: the commit of each done implementer or tester stage and each hand-off recorded since that review, against its parent, oldest first. Its groups are, in order and with empty ones left out, "### Spec" for the spec root and format.Config.specGlobs paths, "### Tests the implementer changed" and "### Tests the tester changed" for test paths, and "### Code". The full comparison command follows. The spec root's index.md and _generated/, which are rebuilt and not generated for review (R3), are left out. R2 to R6 hold for these patches too, within the one diff budget. A merge stage and its review count as PIP-060/R6 says, and that review's diff is PIP-060/R3's.
- R1: The diff compares the merge base of the selected base and HEAD with HEAD. The default comparison uses the resolved base and committed policy under PIP-046/R1 and R2. Its format.Config.codeGlobs and format.Config.testGlobs limit ordinary changes. An explicit `--base` selects a diagnostic comparison with the supplied commit or ref and uses the checkout's ordinary path scope. When both scope lists are empty, the scope line says "no code or test paths". Both comparisons also show the machinery (PIP-071/R1, R3) among the files they compare, which the scope line does not name, and read generated globs and reviewer budgets at the selected base tip (R3, PIP-013/R7). Rename and copy detection are disabled (INS-016/R9), so the addition and deletion of a move are separate and each is classified on its own path. Generated changes are eligible for the listing even outside the code and test globs (R3, R5).
- R2: If the default base or its committed policy is unavailable, "## Diff" is unavailable with the applicable reason under PIP-046/R3 or PIP-045/R2. Outside a Git repository use "not a git repository". If an explicit base does not resolve to a commit or Git cannot give a complete comparison, give Git's first error line when Git reports one. In these cases the brief still exits 0 and prints neither a partial comparison nor "no changes".
- R3: Do not inline generated patches. A path is generated for review only if it matches format.GeneratedConfig.globs (including valid legacy "generatedGlobs" as in FMT-002/R9) or the built-in ".spec/bin/**" pattern. This intentionally differs from merge conflict handling (WSP-006/R2): the spec root's index.md and _generated/ and the legacy skill bundle are not built-ins for review. Match these project-relative patterns against the case-sensitive Git path made relative to the project root (FMT-002/R8), without following symlinks. No path outside the project matches. Use the selected base tip's committed config. For an explicit comparison, an unavailable config supplies no project-generated globs and the default reviewer budgets (S19, PIP-013/R7). Nothing is rebuilt for the review brief.
- R4: With generated patches excluded, compare the combined size of the complete ordinary patches with the separate diff budget (PIP-013/R7). While it is over, take out one whole patch at a time in descending order of added plus deleted lines, treating unavailable counts as zero for ordering only. For ties, take out the lexically first repository-root-relative Git path, case-sensitive, and stop as soon as the rest fits. Do not cut a patch in the middle; summarize omitted files as R5 says.
- R5: When any patches are omitted, "## Diff" says "Review the whole change, including files listed below without patches." Show at most 200 individual entries total, ordinary omissions under "Files over the diff budget (patches not shown)" first, then generated omissions under "Generated files (patches not shown)", in lexical Git path order within each group. Each entry is one literal repository-root-relative Git path with "+<added> / -<deleted>" (or "binary (line counts unavailable)") and its replay command (R6). When more than 200 patches are omitted, follow the listing with "… and <n> more files" and the full comparison command (R6). Show the listing and instruction even if no patch fits or all changes are generated; show ": no changes" only when there is neither an in-scope ordinary change nor a generated change.
- R6: Read Git paths for the listing NUL-separated with `-z` so it shows literal names, as in CLI-009/R4. Inline and replay patch headers retain Git's own quoting; the brief does not change `core.quotePath`. A replay command is copyable in a POSIX shell from any directory: `git -C <absolute ticket repository worktree> --literal-pathspecs diff --no-renames --no-ext-diff --no-textconv --no-color <merge-base commit> <ticket commit> -- <path>`. Quote the worktree and the repository-root-relative path as single shell arguments (CLI-009/R4); use [Git's `--literal-pathspecs` option](https://git-scm.com/docs/git#Documentation/git.txt---literal-pathspecs) and the same literal pathspecs and resolved comparison commit IDs for counts, inline patches and replay, even if a branch moves. When a path is a file in one commit and a directory in the other, the replay command for the file also shows the other side's changes under that directory. The inline patch for the file shows only that file's own addition or deletion. The full comparison command is the same command without a path. No diff here runs an external diff driver or text conversion.

## Out of scope
- Uncommitted changes: a stage is reviewed after the earlier stages were committed

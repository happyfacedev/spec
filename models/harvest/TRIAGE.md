# Blind replay findings on current code

Checked branch `model/harvest` at `4cb83f42` with Node 26.9.0 and Git 2.52.0. The 45 survivor IDs in
`coord/results.json` map to 20 issues. One arm case reports both the role and usage mismatches, and the
help property also admits a second input that fails today. The staged rename is included as a control
because arm 2's six rename cases discriminate the historical fix and are outside the 45 survivors.

**5 CODE BUG · 3 SPEC OUTDATED · 1 ARM ERROR · 5 FIXED SINCE · 6 FIXED ON `model/fix-reports`.** All repros exercise current source.
CLI repros use `cli.Run` and temporary projects. Parser repros call the production parser or matcher.
Exit 0 means the current code diverges from the current contract, exit 1 means it conforms, and exit 2
means fixture setup failed. The combine repro also prints the outcome with the arm's invalid fixture.

| Issue and repro | Classification | Evidence against the current spec | Fix or fix direction |
| --- | --- | --- | --- |
| [JUnit quoted `>`](repro/junit-quoted-gt.ts) | FIXED SINCE | PIP-010/R3. Both testcases appear after `0d4f6353`. | — |
| [JUnit single quotes](repro/junit-single-quoted.ts) | FIXED SINCE | PIP-010/R3. The named testcase appears after `0d4f6353`. | — |
| [JUnit CDATA](repro/junit-cdata.ts) | FIXED SINCE | PIP-010/R4. The failure line is `real message` after `0d4f6353`. | — |
| [Jest/Node assertion with a code](repro/jest-assertion-code.ts) | FIXED in `007c9fde` | PIP-010/R4. `AssertionError [ERR_ASSERTION]: boom` has no `failureKind`. | Recognize the optional bracketed error code when extracting the leading type. |
| [Tab after a scenario ID](repro/scenario-tab.ts) | FIXED in `007c9fde` | PIP-011/S6, R4. Both slash and grouped names claim the ID when followed by a tab. | Require a literal space or end for both prefixes. |
| [Test stderr with no newline](repro/test-tail-newline.ts) | FIXED SINCE | PIP-009/S8. `err1 \| out1 \| out2` after `0d4f6353`. | — |
| [Unknown command with bad options](repro/cli-unknown-options.ts) | CODE BUG | CLI-001/S6, R3 and Intent. An invalid format, unknown flag or missing root value wins. The `--local` case now works. | Fixed in `30008b54`. CLI-001/S6 takes precedence for unknown top-level commands. CLI-003/R2 still governs malformed options for known commands. |
| [Help with scoped flags](repro/cli-help-scoped.ts) | FIXED SINCE | CLI-001/R1. All four `--local` and `--stack` cases return exact help and exit 0 after `2b71adf8`. | — |
| [Short help consumed by an option](repro/cli-help-short-value.ts) | CODE BUG | CLI-001/S3, R1. `lint --root -h` and `lint --files -h` exit 2. | Fixed in `2f7a8bcb`. Standalone `-h` ends an option value or list, as `--help` does. |
| [Usage wording for restart](repro/cli-restart-usage.ts) | SPEC OUTDATED | CLI-001/S1 now says “restart a stage,” matching the CLI. `20f43d99` changed the older wording. | — |
| [Unknown role list](repro/ticket-start-role.ts) | SPEC OUTDATED | PIP-002/S9 now lists five roles in the emitted order after PROP-060. | — |
| [Wrong-arity ticket start usage](repro/ticket-start-usage.ts) | SPEC OUTDATED | PIP-002/S11 now points to CLI-001/S17. The first line matches exactly. | — |
| [Combine an existing dependency](repro/combine-dependency.ts) | ARM ERROR | TKT-012/R2 works with valid tickets. The arm used feature ID `SET-009` as a ticket dependency and inspected unchanged files after refusal. | — |
| [Blocker cites a nonexistent own question](repro/missing-question-cite.ts) | FIXED in `2c41a656` | PIP-004/S10–S11, R3. `PROP-201#Q9` is accepted when only Q1 exists. | Resolve own question citations against the ticket's question IDs. |
| [Stage paths under a nested project](repro/monorepo-stage-paths.ts) | FIXED in `1d1a3f32` | PIP-004/R1, PIP-005/S2, S10–S11 and INV-003. The spec edit and ticket file are refused, and the protected glob misses. | Convert Git paths into project-relative paths before applying project ownership rules. |
| [Trailing slash in worktree project](repro/worktree-project-slash.ts) | CODE BUG | WSP-001/S10. JSON returns `.../apps/chat/`. | Fixed in `c4cd2a04`. Resolve the nested project path for both new and existing worktrees. |
| [Worktree setup diagnostic order](repro/worktree-stream-order.ts) | CODE BUG | WSP-001/S8 and `workspace.SetupFailed`. The tail includes the earliest line and omits a newer one. | Fixed in `27445a70`, with spawn error handling in `8cc4f967`. The last three lines are taken in write order from stdout and stderr combined, following S8's output order. |
| [Non-ASCII worktree setup record](repro/worktree-unicode-record.ts) | CODE BUG | WSP-001/S15, R4 and PIP-005/R4. The quote-escaped record causes PIP-002/R3 admission to refuse a setup-created file. | Fixed in `2f929c75`. Write Unicode literally, keep Git's escaping for characters such as newlines, and decode older Git-quoted lines. |
| [Unreadable report yields multiple problems](repro/report-multiple-problems.ts) | FIXED in `87bf258a` | PIP-003/S6–S7, R2. Two invalid fields give two problems and a null report. | Return one deterministic formatted schema issue. |
| [Non-ASCII path crashes check-report](repro/check-report-unicode.ts) | FIXED in `1d1a3f32` | PIP-004/S1–S3, PIP-005/S3/S6 and INV-003. An actual changed file becomes a Git-quoted filesystem path and returns no JSON. | Use NUL-delimited paths throughout hunk collection and stub scanning. |

## Finding details

### JUnit and scenario names

- **Quoted `>`** · Arm 14 `junit-gt-in-attribute`, arm 22
  `PIP-010.R3.junit-attribute-value-with-gt`. [PIP-010/R3](../../spec/modules/pipeline/features/PIP-010-read-test-reports.md#rules)
  counts each named testcase. The historical fix `0f0db6d0` skipped quoted delimiters during document
  validation, while extraction still used the old regexp. `0d4f6353` feeds the quote-aware tag scanner
  into testcase extraction. Both names now survive.
- **Single quotes** · Arm 14 `junit-single-quoted-attributes`, arm 22
  `PIP-010.R3.junit-single-quoted-name`. The same R3 applies. `0d4f6353` replaced the old
  double-quote-only match with [attribute parsing](../../src/core/test-report.ts#L287) that accepts
  both forms.
- **CDATA** · Arm 14 `junit-cdata-failure-text`. PIP-010/R4 takes the first nonblank line of
  element text when there is no message attribute. `0d4f6353` extracts the CDATA payload and returns
  that line without the marker. [Current extraction](../../src/core/test-report.ts#L294)
- **Assertion code** · Arm 22 `PIP-010.R4.node-assert-error-with-code-in-name`. The error's leading
  type is `AssertionError`, so PIP-010/R4 requires `assertion`. The
  [current regexp](../../src/core/test-report.ts#L467) requires a colon immediately after the type
  and optional whitespace. The bracketed code prevents a match even though the first line survives.
- **Tab** · Arm 14 `named-scenario-space-only`. The rule is
  [PIP-011/R4](../../spec/modules/pipeline/features/PIP-011-match-tests-to-scenarios.md#rules).
  [The name matcher](../../src/core/test-report.ts#L484) uses a whitespace lookahead after the ID.
  The coverage matcher already refuses both tab variants, so a tester can still get a false
  [S6](../../spec/modules/pipeline/features/PIP-011-match-tests-to-scenarios.md#s6-the-scenario-a-test-names-for-removed-scenarios)
  diagnostic about a removed scenario.

### CLI output and argument precedence

- **Test stderr boundary** · Arm 14 `run-no-report-message`, arm 22
  `PIP-009.S8.tail-stderr-without-newline`. [PIP-009/S8](../../spec/modules/pipeline/features/PIP-009-run-the-tests.md#s8-the-command-wrote-no-report)
  explicitly requires stderr lines followed by stdout lines. `0d4f6353` inserts a newline at the
  stream boundary when needed. The repro compares the error line and exit status, independently of
  elapsed-time output. [Current tail formatting](../../src/io/test-command.ts#L74)
- **Unknown command precedence** · Arm 23 `cli001-r3-unknown-command-with-bad-option`, arm 30
  `unknown-bad-format-after-word`, `unknown-option-after-word`, `unknown-option-before-word` and
  `unknown-with-local`. [CLI-001](../../spec/modules/cli/features/CLI-001-run-a-command.md) says in
  Intent that an unknown command is refused before anything else is looked at. S6 requires its
  diagnostic and R3 requires it before root lookup.
  [CLI-003/R2](../../spec/modules/cli/features/CLI-003-global-options.md#rules) covers malformed
  options before a command runs. Giving the unknown command precedence still lets known commands
  report option errors before execution. [Dispatch checks](../../src/cli/run.ts#L253) currently do
  the option error check first. `2b71adf8` removed the unconditional scope rejection for `--local`.
  Bare `--depth` also gives the expected command error under the current CLI-003/R4 depth rule.
- **Scoped help** · Arm 23 `cli001-r1-help-with-scoped-flags` and its shrunk
  `cli001-r1-help-wins-property` witness `--help --local`. `2b71adf8` moved scoped option failures
  into regular option validation, after [the help response](../../src/cli/run.ts#L253). All original
  scoped variants satisfy current CLI-001/R1.
- **Short help consumed by option** · Another witness from arm 23's
  `cli001-r1-help-wins-property` input pool. The historical log shrank to the scoped failure above.
  The current repro minimizes a different surviving branch of that property. CLI-001/R1 makes
  `-h` equivalent to `--help`. [Argument parsing](../../src/cli/args.ts#L129) stops at
  double-dash flags for a value or `--files`, so a standalone `-h` is consumed. The long-help
  control succeeds.
- **Restart wording** · Arm 23 `cli001-s1-no-command-usage`. Its historical spec at `8c7e10ed`
  says “restart a stopped stage,” while the code says “restart a stage.” `20f43d99` updated
  CLI-001/S1 to the emitted wording. The current CLI matches the entire S1 usage byte for byte.
  [CLI-001/S1](../../spec/modules/cli/features/CLI-001-run-a-command.md#s1-no-command-prints-the-usage)
- **Role order** · Arms 6 and 13, `pip002.s9s10s11.usage_errors` and
  `start-idempotent-and-text`. Both older checks correctly copied the then-current four-role S9 text
  with implementer before tester. `f7fc740a` rewrote S9 for the spec-review stage and put tester
  first, reflecting the existing code order. `2ecdaeda` added spec-review to the emitted list.
  [Current PIP-002/S9](../../spec/modules/pipeline/features/PIP-002-start-a-stage.md#s9-an-unknown-role)
- **Ticket start usage** · Arms 6, 15 and 19, `pip002.s9s10s11.usage_errors`, `pip002.s11-usage`
  and `pip002-s9-s10-s11-argument-errors`. The older expected line from S11 omitted the newer
  advance and lifecycle forms. `179d1fb5` replaced the old literal with a reference to CLI-001/S17.
  The current CLI prints that first line and the S10 unknown-ticket suggestion also passes.
  [PIP-002/S10–S11](../../spec/modules/pipeline/features/PIP-002-start-a-stage.md#s10-an-unknown-ticket)

### Ticket and worktree state

- **Combine** · Arm 3 `combine-into-dep-on-from-dropped`. Its fixture put `SET-009` in
  PROP-602's `depends_on`, which requires [ticket IDs](../../spec/modules/tickets/contracts.md#ticketsticketdepends_on).
  With that dependency the CLI returns `Unknown PROP-602` before [planning the combine](../../src/cli/tickets.ts#L678).
  The arm also builds its expected list by concatenation, so cases with a repeated `TASK-102`
  expect a duplicate that [TKT-012/R2](../../spec/modules/tickets/features/TKT-012-ticket-combine.md#rules)
  disallows. `0a371162` did add the advertised filter. With valid and overlapping dependencies, the
  current repro removes FROM and INTO, keeps existing `TASK-101` once, appends `TASK-102` and marks
  FROM absorbed. [Combine planner](../../src/core/ticket-combine.ts#L67)
- **Missing question** · Arm 20 `p4-s11-blocker-cites-ticket-and-questions`. PIP-004/R3 permits a
  ticket's actual questions, and S10 requires the missing-ID diagnostic.
  [The resolver](../../src/core/report.ts#L195) accepts any own-ticket prefix ending in `#Q`
  followed by anything. The repro shows that existing Q1 and missing Q9 both pass, alongside a
  bare ticket-ID control. [PIP-004](../../spec/modules/pipeline/features/PIP-004-check-a-finished-stage.md)
- **Nested stage paths** · Arm 21 `monorepo-project-paths`. Its assertion filtered path problems.
  The repro starts the spec-writer to satisfy [PIP-004/R1](../../spec/modules/pipeline/features/PIP-004-check-a-finished-stage.md#rules)
  and adds a protected file to exercise [PIP-005/S10](../../spec/modules/pipeline/features/PIP-005-changed-paths-per-role.md#s10-protected-files-never-change)
  as well as S2/S11. [Check-report](../../src/cli/report.ts#L431) passes paths from repo-relative
  porcelain status alongside project-relative prefixes and globs. A fix should compare setup
  exclusions in their repo-relative form before converting the remaining paths for project checks.
- **Worktree path** · Arms 4, 7 and 29, `wsp001.s10-project-in-larger-repo`, `wsp001-s10-monorepo`
  and `wsp1-s10-monorepo`. [WSP-001/S10](../../spec/modules/workspace/features/WSP-001-add-a-ticket-worktree.md#s10-a-project-inside-a-larger-repository)
  names both exact paths. Git's prefix contains a trailing slash and
  [the join](../../src/cli/worktree.ts#L85) preserves it in `project`.
- **Setup output order** · Arms 7 and 29, `wsp001-s8-setup-fails-mixed-streams` and
  `wsp1-s8-mixed-stream-order`. The S8 single-stream control passes. The mixed-stream witness
  prints a, b, c and the CLI shows b, a, c. A four-line witness produces `d | early | c`, so it
  omits b despite b being one of the last three writes. [The error contract](../../spec/modules/workspace/contracts.md#workspacesetupfailed)
  requires the last three lines of output and the failure handler concatenates stderr with stdout.
  [Setup failure handler](../../src/cli/worktree.ts#L92)
- **Setup Unicode record** · Arm 7 `wsp001-r4-record-non-ascii-paths`.
  [WSP-001/S15/R4](../../spec/modules/workspace/features/WSP-001-add-a-ticket-worktree.md#s15-what-setup-made-is-recorded)
  records repo-relative paths so that stage checks omit them. [The writer](../../src/io/ticket-state.ts#L20)
  stores Git's default quoted spelling for Unicode. The start gate gets a literal path from Git
  status and refuses `café.log` as a dirty file. A fix also needs to preserve the exclusion for
  existing records produced by old versions.

### Report validation and Git path representation

- **Multiple validation problems** · Arm 9 `seeded.pip003.r2-01`, `-05`, `-06`, `-08`,
  `-10` and `-13`. The six replay cases have multiple schema issues, and S6/S7 plus
  [PIP-003/R2](../../spec/modules/pipeline/features/PIP-003-read-the-report-block.md#rules) specify
  one problem for an unreadable report. [The parser](../../src/core/report.ts#L67) returns the full
  issue list while correctly leaving the parsed report null. The one-field control still gives a
  single diagnostic.
- **Unicode check-report crash** · Arm 2 `single.bug.implementer`, `single.bug.tester`,
  `single.proposal.implementer`, `single.proposal.tester`, `single.task.implementer`,
  `single.task.tester`, `random.bug.implementer`, `random.bug.tester` and
  `random.proposal.tester`. Every survivor names the palette's `code-unicode` item in the fix log.
  On current source, a task implementer and a bug tester both crash on untracked `src/é.ts`.
  [Stub scanning and hunk collection](../../src/io/git.ts#L225) consume quoted `ls-files` output and
  pass it to filesystem calls. That blocks the normal [PIP-004/S3 JSON result](../../spec/modules/pipeline/features/PIP-004-check-a-finished-stage.md#s3-json-output)
  and the role decision required by [PIP-005](../../spec/modules/pipeline/features/PIP-005-changed-paths-per-role.md).
- **Rename control** · [check-report-rename.ts](repro/check-report-rename.ts) exercises arm 2's
  protected-source rename. `bd2ede05` uses `--no-renames` so [Git status](../../src/io/git.ts#L284)
  reports both endpoints. `ad2797ea` extends the same rule to report diffs. The command refuses the
  stage and names the protected source. The historical rename finding is outside the survivor counts.

### Decisions and open points of the fixes on `model/fix-reports`

- Assertion code: the type name may be followed by one bracketed code (`AssertionError [ERR_ASSERTION]: boom`); a message that starts with only a bracketed code still names no type.
- Tab: both prefixes now take a literal space or the end, as `coversScenario` already did (PIP-011/R4 says "a space or the end").
- Missing question: only questions of the ticket itself resolve for `changed`, a blocker's cites and a finding's cites, as PIP-004/R3 reads; another ticket's question still resolves only through the spec's own units, as before.
- Several problems: the first schema issue in zod's order is the one problem (PIP-003/R2 fixes the count, not which one). Decision: the first, since zod reports issues in the order of the schema's fields.
- Nested project: `check-report` keeps `loadSetupPaths` in the repository-relative form git uses, drops them, then converts the rest to project-relative paths. A change outside the project keeps a `../` lead, so it matches no role rule and is named for reverting. `stageChanges` in `src/io/stash.ts` has the same repository/project mix for the ticket folder and is not changed here: open, not in this stream's list.
- Non-ASCII: `ls-files` is read with `-z` and the two hunk-collecting diffs run with `core.quotePath=false`, so a tracked non-ASCII code file's stubs are seen (before, its `+++ "b/…"` header was silently skipped). A name with a quote, tab or newline is still quoted in a diff header: open. `saveSetupPaths` still records the quoted spelling (the separate worktree-unicode-record issue).

## Repro output

Run from the worktree root with the repository's installed dependencies.

```sh
for path in models/harvest/repro/*.ts; do
  case "$path" in */_*) continue ;; esac
  printf '\n%s\n' "${path##*/}"
  ./node_modules/.bin/tsx "$path"
  printf 'Exit %s\n' "$?"
done
```

Actual output follows, as recorded by the original triage. Each script also prints the expected result. The eleven repros marked fixed above (five in `model/fix-cli-worktree`, six in `model/fix-reports`) now exit 1.

```text
check-report-rename.ts
Observed {"code":1,"pathProblems":["protected files may not change: revert src/locked.ts"]}
Mismatch absent
Exit 1

check-report-unicode.ts
Observed [{"role":"implementer","code":2,"pathProblems":null,"internalError":"spec: internal error: Error: ENOENT: no such file or directory, lstat '<tmp>/implementer/\"src/\\303\\251.ts\"'"},{"role":"tester","code":2,"pathProblems":null,"internalError":"spec: internal error: Error: ENOENT: no such file or directory, open '<tmp>/tester/\"src/\\303\\251.ts\"'"}]
Mismatch reproduced
Exit 0

cli-help-scoped.ts
Observed [{"args":["--help","--local"],"code":0,"usage":true,"stderr":""},{"args":["-h","--stack","node"],"code":0,"usage":true,"stderr":""},{"args":["--local","lint","--help"],"code":0,"usage":true,"stderr":""},{"args":["--stack","go","-h","build"],"code":0,"usage":true,"stderr":""}]
Mismatch absent
Exit 1

cli-help-short-value.ts
Observed [{"args":["lint","--root","-h"],"code":2,"usage":false,"diagnostic":"spec root <tmp>/-h does not exist"},{"args":["lint","--files","-h"],"code":2,"usage":false,"diagnostic":"no spec root: pass --root, set SPEC_ROOT, use a project .spec/bin/spec launcher, or run from a project with spec/config.json"},{"args":["lint","--root","--help"],"code":0,"usage":true,"diagnostic":""}]
Mismatch reproduced
Exit 0

cli-restart-usage.ts
Observed {"code":0,"stderr":"","exactUsage":true,"restart":"  --restart            restart a stage when the session confirms no subagent is still running"}
Mismatch absent
Exit 1

cli-unknown-options.ts
Observed [{"args":["nope","--bogus"],"code":2,"stdout":"","diagnostic":"unknown option --bogus"},{"args":["--bogus","nope"],"code":2,"stdout":"","diagnostic":"unknown option --bogus"},{"args":["nope","--format","xml"],"code":2,"stdout":"","diagnostic":"--format is text or json, not xml"},{"args":["nope","--root"],"code":2,"stdout":"","diagnostic":"--root needs a value"},{"args":["nope","--depth"],"code":2,"stdout":"","diagnostic":"unknown command nope"},{"args":["nope","--local"],"code":2,"stdout":"","diagnostic":"unknown command nope"}]
Mismatch reproduced
Exit 0

combine-dependency.ts
Arm fixture with invalid ticket dependency {"code":2,"diagnostic":"Unknown PROP-602. Did you mean PROP-202?","dependsOn":["PROP-602","TASK-101"]}
Observed {"code":0,"stderr":"","dependsOn":["TASK-101","TASK-102"],"fromStatus":"absorbed"}
Mismatch absent
Exit 1

jest-assertion-code.ts
Observed [{"name":"a","status":"failed","firstErrorLine":"AssertionError [ERR_ASSERTION]: boom"}]
Mismatch reproduced
Exit 0

junit-cdata.ts
Observed [{"name":"a","status":"failed","failureKind":"assertion","firstErrorLine":"real message"}]
Mismatch absent
Exit 1

junit-quoted-gt.ts
Observed [{"name":"a > b","status":"passed"},{"name":"second","status":"passed"}]
Mismatch absent
Exit 1

junit-single-quoted.ts
Observed [{"name":"quoted","status":"passed"}]
Mismatch absent
Exit 1

missing-question-cite.ts
Observed [{"cite":"PROP-201","code":0,"ok":true,"problems":[]},{"cite":"PROP-201#Q1","code":0,"ok":true,"problems":[]},{"cite":"PROP-201#Q9","code":0,"ok":true,"problems":[]}]
Mismatch reproduced
Exit 0

monorepo-stage-paths.ts
Observed ["the spec-writer changes spec files only; revert apps/chat/spec/modules/providers/contracts.md, apps/chat/src/config.ts, apps/chat/src/locked.ts, apps/chat/tickets/PROP-201.md"]
Mismatch reproduced
Exit 0

report-multiple-problems.ts
One invalid field {"report":null,"problems":["report role: Invalid option: expected one of \"spec-writer\"|\"spec-review\"|\"tester\"|\"implementer\"|\"reviewer\""]}
Two invalid fields {"report":null,"problems":["report role: Invalid option: expected one of \"spec-writer\"|\"spec-review\"|\"tester\"|\"implementer\"|\"reviewer\"","report ticket: not a valid ticket"]}
Observed {"report":null,"problemCount":2}
Mismatch reproduced
Exit 0

scenario-tab.ts
Observed [["PRV-001/S9\tRemoved","PRV-001/S9",false],["PRV-001 S9\tRemoved","PRV-001/S9",false],["PRV-001/S9 Removed","PRV-001/S9",true],["PRV-001 S9 Removed","PRV-001/S9",true]]
Mismatch reproduced
Exit 0

test-tail-newline.ts
Observed {"code":1,"diagnostic":"spec test: the test command wrote no report to {report}: err1 | out1 | out2"}
Mismatch absent
Exit 1

ticket-start-role.ts
Observed {"code":2,"diagnostic":"Unknown role boss. Roles: spec-writer, spec-review, tester, implementer, reviewer"}
Mismatch absent
Exit 1

ticket-start-usage.ts
Observed {"code":2,"usage":"usage: spec ticket new < ticket.json | spec ticket start <TICKET> <role> | spec ticket advance <TICKET> [--report-file <path>|--report -] | spec ticket answer <TICKET> <Q> <answer> | spec ticket combine <INTO> <FROM>... | spec ticket close <TICKET> (--superseded-by <ID> | --resolved-by <ADR-ID | commit>)","unknown":[2,"Unknown TASK-109. Did you mean TASK-101?"]}
Mismatch absent
Exit 1

worktree-project-slash.ts
Observed {"path":"<tmp>/app.worktrees/TASK-101","project":"<tmp>/app.worktrees/TASK-101/apps/chat/","created":true}
Mismatch reproduced
Exit 0

worktree-stream-order.ts
Single-stream control "worktreeSetup failed in <tmp>/app.worktrees/TASK-101: npm ERR! a | npm ERR! b | npm ERR! c"
Observed {"code":1,"mixed":"worktreeSetup failed in <tmp>/app.worktrees/TASK-101: npm ERR! b | npm ERR! a | npm ERR! c\n","mixedTail":"worktreeSetup failed in <tmp>/app.worktrees/TASK-101: d | early | c\n","failed":true,"record":false}
Mismatch reproduced
Exit 0

worktree-unicode-record.ts
Observed {"record":["\"caf\\303\\251.log\"","sp ace.log"],"startCode":1,"startError":"cannot start the implementer stage of TASK-101: uncommitted changes in café.log; commit or remove them first"}
Mismatch reproduced
Exit 0
```

## Follow-up decision (lead, 2026-12-16)

The PIP-004/R3 fix (`2c41a656`) broke PIP-004/S11. S11 accepts `TASK-102#Q1` on a ticket with no
questions: a blocker may cite the question it raises. An own-ticket question cite now resolves when
the ticket has that question, or when it is one of the questions this report's blockers will raise
(numbered after the highest existing one). `#Q9` with one blocker is still refused. The tests are in
`tests/core/report-scenarios.test.ts` (S11). Found by the full suite on the merged branch.

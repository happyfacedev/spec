# CLI surface completeness

The model inventories observable names from TypeScript source without importing or executing the CLI. It records every extracted name with its source locations and the spec rules, scenarios, contract fields, and module Owns entries that name it. The model row fails only for an unmatched item that has no baseline entry; a baseline entry that a unit now names is listed in the row ("now named: remove from the baseline") and does not fail. The index is a local report that git ignores; only the explicit write flag (`--write-surface`) writes it.

## Reproduce

```sh
npm run models -- --write-surface
/usr/bin/time -p npm run models
npx vitest run tests/models/surface.test.ts tests/models/guard.test.ts
npm run models -- --guard "$(git merge-base HEAD main)"
```

The timed command above exited 0 twice. The first run took **51.55 s** wall time and reported **5,350 ms** in the new surface row. The second took **116.24 s** wall time under heavier machine load and reported **8,839 ms** in that row. The row covers collection, matching, and the index freshness check.

For counts, run `npm run models -- --write-surface` first, then this from the checkout.

```sh
node --input-type=module - <<'JS'
import { readFileSync } from 'node:fs';
const rows = JSON.parse(readFileSync('models/_generated/surface.json', 'utf8'));
for (const category of new Set(rows.map(row => row.category))) {
  const members = rows.filter(row => row.category === category);
  const named = members.filter(row => row.units.length > 0).length;
  console.log(category, members.length, named, members.length - named);
}
JS
```

| Category | Total | Spec names it | Unspecified by this check |
| --- | ---: | ---: | ---: |
| command | 53 | 49 | 4 |
| config | 80 | 75 | 5 |
| environment | 41 | 19 | 22 |
| exit | 4 | 4 | 0 |
| git-hook | 3 | 3 | 0 |
| option | 49 | 48 | 1 |
| path | 98 | 61 | 37 |
| problem | 93 | 71 | 22 |
| **Total** | **421** | **330** | **91** |

## Extraction boundaries

- **Commands and options.** The TypeScript compiler API reads the command and option registries, dispatcher comparisons and switch cases, and the CLI usage templates. Command names in usage can span multiple words. Option rows use the parser's scope, including the global `*` scope and the separate `init --update-roles` form.
- **Configuration.** The scanner follows the shared and local Zod schema declarations through object, union, array, and record constructors. Declared fields and finite enum keys are recorded. Open-ended map keys are represented by `<key>` when there are named children. The open `budgets` map has no finite set of child keys in the schema.
- **Environment.** The scanner follows direct process reads, spreads and typed environment objects, including both property and bracket access. It resolves constant keys and string arguments to indexed-read helpers. The Git sanitization set is structural, while the two numbered `GIT_CONFIG` key families are curated from the Git filter's regex. Variables only written for child processes are outside the read inventory.
- **Exit codes.** The scan follows fixed numeric values at output objects, CLI output helpers, and direct process exits. It records the distinct code values across commands. A propagated child-process status can vary at runtime. The fixed-value inventory does not enumerate its possible values or its outcomes for each command.
- **Repository paths.** Path calls, file operations, lock helpers, install writes, and Git path lookups provide structural entries. Stable paths assembled by generated shell/install text, parser regexes, or dynamic helpers also have source-anchored curated entries in [paths.ts](paths.ts). Git administrative directories use the conventional `.git/` spelling, including when a linked worktree resolves them elsewhere. Transient randomized scratch filenames and arbitrary configured paths have no finite enumeration.
- **Hooks and problem values.** The Git hook registry supplies installed names. The lint registry, report kind-to-class map, finding classes, and closed gate, next, and test-result types supply problem values. Free-form diagnostics are outside the named-kind inventory.

Exact token boundaries preserve identifier, flag, and path spelling. The matcher also uses qualified contract members, known names of config sub-contracts, and conventional repo-relative and spec-relative path spellings. An occurrence in a scenario attachment counts as a name. The matcher cannot prove that the matched unit constrains an element's behavior or that a statically unresolved surface is absent.

## Unspecified entries by proposed owner

Modules are assigned using their `## Owns` sections. The index supplies the source location for each name below. Some entries have substantive coverage that the matching rules miss. PIP-009/S25 gives a concrete PID-based turn filename, and the `pipeline.FindingClass` contract defines `other` in its type declaration. The check looks for path spellings and contract fields, so both remain unlinked.

### CLI root resolution and pinned launch

- Launcher environment · `SPEC_CLI_DELEGATED`, `SPEC_PLUGIN_VERSION`.

### Format and local overrides

- Delegation and local models · `delegation.<key>.spec-writer` in `spec/config.json`, `delegation.<key>.spec-writer` in `spec/config.local.json`, `unavailableModels.fable` in `spec/config.local.json`, `unavailableModels.haiku` in `spec/config.local.json`.
- Spec file layouts · `spec/core/glossary/<name>.md`, `spec/core/invariants/<name>.md`, `spec/decisions/<name>.md`, `spec/modules/<module>/contracts/<name>.md`, `spec/modules/<module>/features/<name>.md`, `spec/ui/<name>.md`.

### Installation, hooks and history enforcement

- Git hook entry points · `spec hook git commit-msg`, `spec hook git pre-commit`, `spec hook git pre-merge-commit`, `spec hook git`.
- Bypass option · `spec bypass --status`.
- Git environment handling · `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_CEILING_DIRECTORIES`, `GIT_COMMON_DIR`, `GIT_CONFIG`, `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>`, `GIT_CONFIG_PARAMETERS`, `GIT_CONFIG_VALUE_<n>`, `GIT_DISCOVERY_ACROSS_FILESYSTEM`, `GIT_GRAFT_FILE`, `GIT_IMPLICIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_NAMESPACE`, `GIT_NO_REPLACE_OBJECTS`, `GIT_OBJECT_DIRECTORY`, `GIT_PREFIX`, `GIT_QUARANTINE_PATH`, `GIT_REPLACE_REF_BASE`, `GIT_SHALLOW_FILE`, `GIT_WORK_TREE`.
- Plugin, hook and role files · `.claude-plugin/plugin.json`, `.claude/agents/overseer.md`, `.claude/skills/<skillName>/scripts`, `.claude/skills/<slug>-spec`, `.claude/skills/<slug>-spec/scripts/spec`, `.claude/skills/<slug>-spec/scripts/spec.cjs`, `.git/MERGE_MSG`, `.git/config`, `.git/objects`, `.git/refs`, `.git/spec-bypass.json`, `.git/spec/commit-token`, `.git/spec/subagent-stop`, `.git/spec/subagent-stop/<agent>.asked`, `spec/roles/<name>.md`, `spec/roles/_shared.md`.

### Lint

- Lint code · `L039`.

### Pipeline and report intake

- Check-report problem kinds · `checkCommands`, `cites`, `fieldOwner`, `findingClass`, `findingShape`, `generated`, `identity`, `ledger`, `lint`, `paths`, `proof`, `protected`, `removal`, `ruleShown`, `specChange`, `stubs`, `takenNumbers`, `unreadable`, `verdict`, `verdictOwner`.
- Review finding class · `other`.
- Test turns, report files, cache and stash coordination · `.git/spec-test-runs/<pid>`, `.git/spec/check-runs/<hash>.json`, `.git/spec/reports/<ticket>.md`, `.git/spec/reports/<ticket>.transcript`, `.git/spec/stash.lock`, `.git/spec/test-runs/<ticket>.proof.json`.

### Tickets and the file store

- Archive policy · `tickets.archiveOnMerge` in `spec/config.json`.
- Store files and locks · `.git/spec/ticket-store-<ticket>.lock`, `tickets/<ticket>.events.jsonl`, `tickets/archive`, `tickets/archive/<year>/<ticket>.events.jsonl`, `tickets/archive/<year>/<ticket>.md`.

### Workspace and merge

- Setup and merge state · `.git/index`, `.git/spec-setup-failed`, `.git/spec/generated-stage.lock`, `.git/spec/merge.lock`.

## Precision audit

I sampled 25 matched elements across all categories, including each installed Git hook. I read the first linked unit in the index for each element and checked whether that particular unit constrained the behavior, value, or accepted form. The sample is a spot check of first references. Other linked units can specify an element whose first reference is incidental.

**18 of 25 (72%)** had a substantive first reference. The other 7 first references came from help text, a diagnostic list, or an ordinary word also used as a problem class.

| Element | First matching unit | Substantive | What the unit says |
| --- | --- | --- | --- |
| `spec build` | [FMT-003/S9](../../spec/modules/format/features/FMT-003-unit-ids.md#L54) | Yes | Pins graph output order when build writes it. |
| `spec ticket archive` | [TKT-003/S11](../../spec/modules/tickets/features/TKT-003-files-store.md#L46) | Yes | Pins eligibility and preservation of the archived definition and log. |
| `spec hook claude-code subagent-stop` | [INS-007/S2](../../spec/modules/install/features/INS-007-hook-entry.md#L27) | No | Lists the event in an unknown-event diagnostic. |
| `spec/config.json · tickets.adapter` | [format.TicketsConfig.adapter](../../spec/modules/format/contracts.md#L192) | Yes | Defines both accepted adapter values. |
| `spec/config.json · checkCommands[].stages` | [format.StageCheckCommand.stages](../../spec/modules/format/contracts.md#L526) | Yes | Defines the accepted selector. |
| `spec/config.local.json · unavailableModels.opus` | [INS-020/S26](../../spec/modules/install/features/INS-020-delegate-and-record-a-stage-through-hooks.md#L198) | Yes | Pins the local config command shown after an opus failure. |
| `SPEC_ROOT` | [cli/Owns](../../spec/modules/cli/_module.md#L10) | Yes | Names the variable and its place in root resolution. |
| `SPEC_TEST_SYNC_PAUSE` | [PIP-035/S10](../../spec/modules/pipeline/features/PIP-035-renumber-additions-on-sync.md#L85) | Yes | Pins the marker-file pause and release. |
| `SPEC_TEST_RUN_TIMEOUT_MS` | [pipeline.TestRunSettings.SPEC_TEST_RUN_TIMEOUT_MS](../../spec/modules/pipeline/contracts.md#L336) | Yes | Defines the units and how the ceiling constrains the timeout. |
| `exit 0` | [ADP-001/S9](../../spec/modules/adopt/features/ADP-001-mark-a-unit-as-a-draft.md#L62) | Yes | Expects 0 when lint accepts drafts. |
| `exit 2` | [ADP-005/S14](../../spec/modules/adopt/features/ADP-005-confirm-drafts.md#L97) | Yes | Expects 2 when confirm receives no IDs. |
| `exit 3` | [PIP-022/S1](../../spec/modules/pipeline/features/PIP-022-a-check-that-could-not-run.md#L13) | Yes | Expects 3 when advance cannot run a required check. |
| `Git hook commit-msg` | [CLI-001/S1](../../spec/modules/cli/features/CLI-001-run-a-command.md#L28) | No | Lists a hook command in help without checking installation. |
| `Git hook pre-commit` | [CLI-001/S1](../../spec/modules/cli/features/CLI-001-run-a-command.md#L28) | No | Lists a hook command in help without checking installation. |
| `Git hook pre-merge-commit` | [CLI-001/S1](../../spec/modules/cli/features/CLI-001-run-a-command.md#L28) | No | Lists a hook command in help without checking installation. |
| `find --ci` | [CLI-001/S1](../../spec/modules/cli/features/CLI-001-run-a-command.md#L28) | No | Shows the flag on lint and mentions find elsewhere in the help block. |
| `config set --force` | [CLI-008/S19](../../spec/modules/cli/features/CLI-008-detect-and-configure-a-project.md#L119) | Yes | Pins when a custom harness configuration needs the flag. |
| `* --depth` | [CLI-001/S1](../../spec/modules/cli/features/CLI-001-run-a-command.md#L28) | No | Lists it on impact. The global acceptance rule is elsewhere. |
| `.git/spec-test-runs` | [PIP-009/S25](../../spec/modules/pipeline/features/PIP-009-run-the-tests.md#L178) | Yes | Pins where PID records live and what deleting the directory does. |
| `.spec/bypasses.jsonl` | [INS-015/S6](../../spec/modules/install/features/INS-015-enforce-ticket-workflow.md#L47) | Yes | Pins the content written when a bypass is consumed. |
| `.git/spec/start/<ticket>.lock` | [PIP-002/R7](../../spec/modules/pipeline/features/PIP-002-start-a-stage.md#L237) | Yes | Pins the per-ticket lock location and its contention semantics. |
| `spec/config.local.json` | [CLI-001/S1](../../spec/modules/cli/features/CLI-001-run-a-command.md#L28) | Yes | Pins its use as the ignored destination for local delegation settings in the help text. |
| `lint code · L033` | [INS-015/S31](../../spec/modules/install/features/INS-015-enforce-ticket-workflow.md#L201) | Yes | Pins the warning and what triggers it. |
| `report class · work` | [pipeline.Blocker.tests](../../spec/modules/pipeline/contracts.md#L129) | No | Uses the word work when explaining a test hand-off. |
| `next reason · sync-conflict` | [cli.NextReason.kind](../../spec/modules/cli/contracts.md#L94) | Yes | Defines the reason as an allowed typed value. |

The table's tally can be reproduced with this command.

```sh
awk -F ' [|] ' '$3 == "Yes" { yes++ } $3 == "No" { no++ } END { print yes, no, yes + no }' models/completeness/REPORT.md
```

## Baseline and approvals

[known-unspecified.json](known-unspecified.json) seeds all currently unmatched identities, each with reason `baseline 2026-12-16`. A new identity needs approval. Removing an entry or rewording its reason is review-visible and allowed. Changing the identity is a removal plus an addition.

I ran the guard comparison against local `main` at `dc6c7632` and it found **91 unapproved weakenings**, one per seeded entry. The normal model run passes with the seed in place. The intent guard requires a record in `models/approvals.json` for every addition digest, referencing an accepted ADR under `spec/decisions/` that contains that exact `approves: <digest>` line. The same ADR can list multiple digests. The baseline has no approval.

The guard prints the per-entry digests. To obtain the count without rerunning the models, run this from the checkout.

```sh
node --import tsx --input-type=module - <<'JS'
import { compareIntent, readIntent, revision } from './models/guard.ts';
const cwd = process.cwd();
const base = revision('main', cwd);
const intent = compareIntent(readIntent(cwd, base, false), readIntent(cwd));
console.log(base, intent.lines.filter(line => line.includes('[approval required;')).length);
JS
```

## Verification

- `npm run typecheck` and `npm run lint` exited 0.
- `.spec/bin/spec lint --ci` exited 0 with 0 errors and 108 warnings.
- `VITEST_MAX_WORKERS=2 npx vitest run tests/models/surface.test.ts tests/models/guard.test.ts tests/models/quint.test.ts` passed 38 tests.
- The first `npx vitest run` exposed three failures in Quint fixtures that lacked the new index and manifest, and one failure in PIP-026/S14 where the timeout test recorded one fewer invocation than expected. The Quint fixtures were updated. PIP-026/S14 passed in isolation with `VITEST_MAX_WORKERS=2 npx vitest run tests/cli/early-run-stage.test.ts -t 'PIP-026/S14'`.
- The complete rerun, `VITEST_MAX_WORKERS=6 npx vitest run`, exited 0 in 800.31 s with 257 test files passed, 3,069 tests passed and one skipped. The post-run `git config --local --list` check passed.

## Files

- Source inventory and supporting readers · [surface.ts](surface.ts), [ast.ts](ast.ts), [paths.ts](paths.ts), [coverage.ts](coverage.ts)
- Local inventory report (git ignores it; `--write-surface` writes it) · `models/_generated/surface.json`
- Baseline of unnamed items (spec-owned, in `specGlobs`) · [known-unspecified.json](known-unspecified.json)
- Check integration · [run.ts](../run.ts), [guard.ts](../guard.ts)
- Regression tests and model-runner fixture · [surface.test.ts](../../tests/models/surface.test.ts), [guard.test.ts](../../tests/models/guard.test.ts), [quint.test.ts](../../tests/models/quint.test.ts)

## Open questions

- Some names in the baseline are compatibility shims, test controls, or private repository state. Their owning modules can decide what belongs in a public contract and what deserves an explicitly approved exception.
- The proportion of false negatives among unmatched elements was not measured. The precision audit covers names the model linked and does not measure source-extraction recall.

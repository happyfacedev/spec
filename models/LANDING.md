# Landing `model/landing-ready` on `main`

Prepared by the lead (Claude) on 2026-12-16; rehearsed on a clone the same day. **Not landed.** spec's own enforcement requires a person
for a bypass (DECISIONS X140, docs/WORKFLOW.md "A bypass records a `kind: bypass` ADR"), and a person accepts the two approval ADRs
(models/landing/). Both are yours; nothing else needs you. The rehearsal below is the exact sequence with a pty standing in for the person.

## What lands

214 commits; 246 files changed, +22,251/−2,156 (against `main` = `5fec468a`).

| Area | Size | What |
|---|---|---|
| `src/` | 33 files, +1,017/−291 | Bug fixes found by the checks, listed below |
| `spec/` | 29 files, +353/−60 | Rules and scenarios that close the gaps (PIP-001/R12–R13, PIP-003/R9, PIP-004/R14–R15, PIP-005/R6–R7, PIP-018/R9, WSP-001/R7, WSP-002/R4, TKT-006/R4 and others); `specGlobs`; the model gate in `checkCommands` |
| `tests/` | 48 files, +2,824/−214 | Regression tests per fix; the deterministic `fileBarrier` helper (the three flaky tests are fixed) |
| `models/` | 122 files, +13,167 | Explorer, invariants, Quint concurrency model, guard, gate manifests, benchmark kit and results, audits, `models/landing/` |
| `docs/` | 2 files | WORKFLOW "Executable checks" and the approval rule |
| bundles | `plugin/`, `.spec/bin` | Regenerated |

### Product bugs fixed (each with a repro that flipped and a test)

- **Stage order**
  - The test-first guard after widening (F2, F4).
  - Blocked reviews counted as rounds and could strand a ticket (F5).
- **Worktree, concurrency**
  - Setup is not re-run after a crash (C3).
  - `worktree remove` takes a running stage's tree (C4).
- **Report checks**
  - Non-ASCII paths crash `check-report`.
  - Nested-project path rules.
  - A made-up question cite is accepted.
  - Several problems are given for one unreadable report.
  - Node assertion codes get no failure kind.
  - A tab after a scenario ID counts as naming it.
  - Gap words match inside other words.
  - A blocked reviewer can leave changes.
  - Quoted diff headers are skipped.
  - Paths containing a newline do not match globs.
- **CLI**
  - Unknown-command precedence.
  - `-h` is consumed as an option value.
- **Worktree output**
  - A trailing slash on `project`.
  - The setup output tail is in the wrong order.
  - Non-ASCII setup records are git-quoted.
- **Stash**
  - `stageChanges` below the git root.

## Approvals: what a person must accept

Approval is an accepted ADR that lists the digest (models/APPROVALS.md); there are no keys or signatures. `main` holds no models, so against it
the guard demands **seven** approvals and nothing else (the earlier "pending signature" lists described changes against `model/spec-check`, not against `main`).
They are the ones Review 2 found, and the rehearsal confirms them exactly. Two draft ADRs, `status: proposed`, cover them; reading and accepting them is the person's step.

| ADR (draft) | Digest | What it accepts |
|---|---|---|
| [ADR-076](landing/ADR-076-accept-f3-test-first-exception.md) | `0e3099bf…e390` | known gap, stage order / test first / proposal build, widened by reviewer done/approve, merge reopening (F3) |
| | `03869eae…bfdc` | known gap, stage order / test first / proposal docs, widened by implementer reopened, merge reopening (F3) |
| | `0f959094…189b` | known gap, stage order / test first / proposal docs, widened by reviewer done/approve, merge reopening (F3) |
| [ADR-077](landing/ADR-077-accept-known-concurrency-findings.md) | `21c51c45…219d` | gate known `inv_runningReportStrict`: by design (CLI-009/R1) |
| | `0f75dad4…5e45` | gate known `inv_noHalfStart` (C5): a kill between the running mark and the start record |
| | `e08fa3d1…ffed` | gate known `inv_runningHasAgent` (C6): a kill before delegation leaves running with no subagent |
| | `76739f31…5d89` | gate known `inv_noOrphanSync` (C7): a refused direct start keeps its sync commit (PIP-002/R6) |

Full digests are in the ADRs and in `models/landing/approvals.json`, the seven entries `{ change, decision }` for `models/approvals.json`.
ADR-075 is the bypass; ADR-076 and ADR-077 are the first free IDs after it (no branch holds an ADR above 074). If another ADR takes 076 or 077 before you
land, renumber the files, their `id:` and `models/landing/approvals.json`; the digests do not depend on the ADR number.

## Steps (person at a terminal)

```sh
cd ~/dev/happyface/spec
git status --short                # must be empty, on main
git rev-parse --short main        # 5fec468a (if main moved, rerun the rehearsal's guard against the new base)
git rev-parse --short model/landing-ready   # the tip you reviewed

.spec/bin/spec bypass "land executable checks and the bug fixes from model/landing-ready"   # prints: bypass ADR-075 active
git merge --no-ff --no-commit model/landing-ready     # NOT without --no-commit: git refuses a merge with the bypass ADR staged
# Accept the approval ADRs: read models/landing/ADR-076-*.md and ADR-077-*.md first, then
cp models/landing/ADR-07[67]-*.md spec/decisions/
sed -i '' 's/^status: proposed$/status: accepted/' spec/decisions/ADR-07[67]-*.md      # GNU sed: drop the ''
cp models/landing/approvals.json models/approvals.json
git add spec/decisions/ADR-075-bypass.md spec/decisions/ADR-076-*.md spec/decisions/ADR-077-*.md models/approvals.json
git commit -m "land executable checks and the bug fixes from model/landing-ready"

.spec/bin/spec verify-history                         # must say: history clean
npm ci && npm run check                               # typecheck, lint, full vitest, build; the tree stays clean
npm run models -- --guard 5fec468a                    # the pre-landing main: exit 0, seven "approved ADR-076/077"
```

Do not use squash, fast-forward or `--approved-by-person`; the bypass is opened by you, at a terminal (a non-TTY stdin makes the CLI treat the caller as an agent).
`models/landing/` stays in the tree as the record. After landing:
- `enforceSince` stays as it is.
- Ticket worktrees branch from `main`; their done stages run `npm run models -- --guard "$(git merge-base HEAD main)"`, which is the landed main, so the seven are no longer changes.
- Open tickets started before the landing (for example PROP-124, PROP-144, PROP-148, PROP-156, PROP-158, PROP-181,
  BUG-004, BUG-011, BUG-012) will run the new gate at their next stage. Their stage order is affected by PIP-001/R12
  (the test-first guard) and R3/R7 (blocked reviews are not rounds).
- CI (`.github/workflows/ci.yml`) runs no model command; the gate runs in spec's own `checkCommands`. Binding CI to the pre-merge base is open work, not a landing step.

## Rehearsal (2026-12-16)

On a clone, not on the real main: `git clone /Users/alexpavelm/dev/happyface/spec /private/tmp/claude-501/landing-rehearsal/repo`; `main` = `5fec468a`; the branch fetched from the
worktree; the three hooks (`commit-msg`, `pre-commit`, `pre-merge-commit`) copied from the real checkout; the bypass opened through a pty with no agent environment, as a person at a terminal
(`Opened by: <user> (no agent environment detected)`). **A real landing needs the person**: an agent cannot open the bypass without `--approved-by-person`, and the ADRs are the person's to accept.

| Run | Landed tree | `verify-history` | `npm ci && npm run check` | `--guard 5fec468a` |
|---|---|---|---|---|
| 1. bypass only, as the first draft of these steps said | tip `eb2e1d88` | clean (304 first-parent commits) | green: 247 files, 3,023 passed, 1 skipped, build leaves the tree clean | **exit 1: exactly the seven digests above `approval required`; models PASS** |
| 2. the steps above (bypass + the two ADRs + `approvals.json`) | tip `3709dc15` (the later commits change only models/APPROVALS.md and this file) | clean (304 first-parent commits) | 3,020 passed, 3 timed out under machine load (load average 70+: PIP-009/S11 and two INS-016/S2 pull tests); the same three files rerun alone: 46/46 passed. Typecheck, lint and `npm run build` clean, tree unchanged | **exit 0: the same seven digests `approved ADR-076`/`ADR-077`** |

What the rehearsal found, and what changed because of it:
- `verify-history` complains about nothing; no first-parent offender. The 169 violations Review 2 counted came from the trial's local-main topology, not from this landing path.
- `git merge --no-ff model/landing-ready` with the bypass ADR *staged* fails ("Your local changes … would be overwritten"); use `--no-commit`, then add the ADR, as above. The earlier LANDING text was wrong here.
- Against `main` the guard demands the seven and only the seven. The oracle changes of the old LANDING checklist (OA4, OA6, PIP-003/R2, PIP-006/R13, `inv_runningHasWorktree`) are additions against `main`, so nothing is demanded for them.
- The full suite is load-sensitive: 439 s on a quiet machine, 1,028 s when other worktrees were also running, and then three 30–60 s test timeouts. Run it when the machine is quiet.
- The guard run itself takes about 36–58 s; the models pass in both runs.
- `spec lint --ci` on the landed tree: 0 errors, 107 warnings (104 on the branch; +3 L012 "nothing references ADR-075/076/077", as ADR-074 has).

## Blockers

None in the repository. Two things for the person:
1. **Resolved, the main checkout config.** It had `core.bare=true` and a `[user] test` identity, written on 2026-12-16 04:05 when the lead ran spec's tests under `git bisect run` from a linked worktree: bisect exports `GIT_DIR`, and the test setup's `git init`/`git config` followed it into this repository. The lead restored the config (backup: `/private/tmp/claude-501/spec-git-config.bak`). 107 branch commits since then were authored `test <test@example.com>`; `.mailmap` maps them to alexpavelm. **Your choice before landing:** keep the mailmap (no history rewrite), or rewrite the author on the `model/*` branches (this changes the commit IDs the docs cite). The spec bug itself (tests and CLI inherit `GIT_*` variables) is fixed by stream X.
2. **The two ADRs and the bypass are yours.** If you disagree with an entry in ADR-076 or ADR-077, leave that digest out of the ADR; the guard then fails on it, and the model entry, not the ADR, has to change before landing.

## Added since the first draft

- **Changes made through spec's own ticket flow:**
  - PROP-210: `spec next` answers "busy", not "running", when a remove or close holds the lock (fixes C2).
  - PROP-211: faster checks, refined by the follow-up commits that scoped fail-fast to structural problems
    (PIP-037/R1).
- **Model freshness:**
  - known gaps that start holding are flagged;
  - briefs gain an "Executable models" section (PIP-036);
  - the gate checks the impact index and does not rewrite it.
- **Approvals without keys** (this branch): an accepted ADR that lists the digest, cited from `models/approvals.json`. Ed25519 signing and `models/approval-keys.json` are gone.

## Backlog actions to consider (models/BACKLOG.md: all 43 open tickets were audited against this branch)

| Ticket | Verdict | Suggested action |
|---|---|---|
| BUG-013 | Resolved: stream X fixed the GIT_* inheritance on its branch, outside the stage pipeline, so the ticket is open with an empty history | Close as done |
| PROP-211 | Resolved. Its work landed through branches, not its stage pipeline, so its history is empty. | Close as done, or as absorbed by this landing (`spec ticket close` / absorb as your process prefers) |
| PROP-177 | Obsolete: PROP-170 (`9970284d`) removed the BUG-005 hold it describes | Close as superseded by PROP-170 |
| PROP-133, PROP-147, PROP-165, PROP-184, PROP-204, PROP-205, TASK-012 | Partly resolved; what remains is in BACKLOG.md | Narrow each ticket to what remains |
| 23 others | Affected: their stage order or checks change under PIP-001/R12, PIP-037 and the cache rules | No action; expect different routing at their next stage |

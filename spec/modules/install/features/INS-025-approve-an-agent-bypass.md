---
id: INS-025
title: Approve an agent's bypass from a person's terminal
module: install
status: active
decisions: [ADR-068]
invariants: [INV-033]
---
## Intent
A person can authorize one agent request to open a bypass for the project. The approval is issued separately from the agent's request, and the bypass it opens follows INS-015.

## Behaviour
### S1: A person issues one approval from the primary checkout
Given a person uses their own interactive terminal with no agent signals (R4) in the project's primary checkout
When they run `spec bypass --approve`
Then the command exits 0 and prints "bypass approval available for one use within one hour", and the approval is recorded as `spec/bypass-approvals/<key>.json` in the repository's common Git directory without opening a bypass or appending to the audit log (R1, INV-033)
And a second approval for the same project supersedes the first when a symlink, case alias on a case-insensitive filesystem, or relative or absolute `--root` selects that same checkout (R1)

### S2: One approval opens at most one bypass
Given the project's default policy applies, there is one live approval in the primary checkout and no bypass is active
When one agent request to open a bypass is in progress and a second agent requests a bypass in the same project
Then exactly one request opens a bypass, which consumes that approval, and the other exits 1 without opening another (R2, INV-033)
And after the bypass is used, cancelled or expires, another agent request is refused with the message in S3 until the person issues a new approval (R2, R3, INV-033)

### S3: Missing, expired or unverifiable approval gives the person the command to run
Given the default policy applies and no bypass is active in the primary checkout
When an agent runs `spec bypass "<reason>"` with no approval, an approval at least one hour old, a malformed approval, or an approval copied from another project, including one in the same repository
Then it exits 1 with empty stdout and stderr "ask the person to run `.spec/bin/spec bypass --approve` from their own terminal in the primary checkout" followed by a newline, without opening a bypass or appending to the audit log (R3, INV-033)
And supplying `--approved-by-person` to any of those requests gives the same refusal (R3)

### S4: An agent cannot issue approval
Given an agent can invoke the CLI and select its project and checkout in the primary repository
When the agent runs `spec bypass --approve`
Then the command exits 1 with empty stdout and stderr "spec bypass --approve requires a person-controlled terminal outside the agent session" followed by a newline, and leaves approval and bypass state as they were (R4, INV-033)
And the same refusal holds when the request has no agent environment marker but its standard input or standard error is not a terminal (R4, INV-033)
And when the same non-interactive request instead runs `spec bypass "<reason>"` with no active bypass, it is an agent request with "non-interactive" as its harness: with no pending approval under the default policy it is refused with the message in S3, and under format.EnforceConfig.bypass "person" with the message in INS-015/S13 (R4, INV-033)
But when the person runs `spec bypass --approve` in a ticket worktree or temporary landing checkout, it exits 1 without issuing approval and directs them to the primary checkout (R1)

### S5: A person still opens a bypass directly
Given a person uses their own terminal with no agent signals in the primary checkout, under either bypass policy, and no bypass is active
When they run `spec bypass "<reason>"`
Then the bypass opens directly whether or not approval is pending, and any pending approval stays available (R5)
And when an agent requests a bypass while the person's bypass is still active, it exits 1 with "a bypass is already active; use spec bypass --status or --cancel first" on stderr and leaves any pending approval available (R2)
When the person commits a governed change
Then the audit record has the Git user, a null agent, true in "approvedByPerson" and no "approvalId" (R5, INS-015/S6)

### S6: Upgrade keeps historical audit evidence
Given a project upgrades from a pinned CLI that treated an agent's flag as approval
When the upgraded CLI checks any still-open bypass and verifies the project's history
Then an active bypass whose "who" has a null "agent" remains usable within its one-hour, one-commit window, but an active bypass whose "who" names an agent and has no "approvalId" is treated as no bypass (R6)
And historical records still verify under INS-015/R7, including records without an approval ID, and a fresh agent request needs new approval even on a project with no previous bypass state (R6)

### S7: A failed bypass write restores the claim when release succeeds
Given the default policy applies, a live approval is pending in the primary checkout and no bypass is active
When an agent runs `spec bypass "<reason>"` with the bypass state directory read-only and the approval directory writable
Then the command exits 1 with empty stdout and stderr "could not write bypass state" followed by a newline, leaves no active bypass or new audit record, and restores the approval to its original path with the same ID and `issuedAt`, removing its claim file (R2)
And a direct opening from the person's terminal under the same write failure gives the same refusal and leaves the approval pending (R2, R5)
When the agent retries after the write fault clears and before the approval expires
Then the bypass opens and consumes that approval (R2, INV-033)

### S8: A killed opening leaves a claim that grants no bypass
Given the default policy applies and an agent opening in the primary checkout has taken the approval, with the claim file present and no pending approval or bypass state
When someone runs `spec bypass --status` while that opening is still in progress
Then it leaves the in-progress claim in place and the approval path empty (R2)
Given that opening is killed with the claim file still present and the approval and bypass state paths still empty
When another agent requests an opening for that project within the original approval's one-hour window
Then the request is refused as in S3, leaving the claim file in place and the approval path empty (R2, R3, INV-033)
When someone then runs `spec bypass --status`
Then it reports no active bypass as in INS-024/S1 and leaves the claim file in place and the approval path empty (R2, INV-033)

### S9: A newer approval supersedes a claim being released
Given an agent opening takes a live approval and fails to write bypass state in a read-only directory, with its claim file still present
When a newer, readable and valid person-issued approval for the same project is at the approval path when the opening tries to restore its claim
Then the newer approval stays pending and the older claim file is deleted, and the opening exits 1 with empty stdout and only "could not write bypass state" followed by a newline on stderr (R1, R2)
And the next successful agent opening uses the newer approval, and after that bypass is cancelled while both approvals would still be live, another opening is refused as in S3 (R2, R3, INV-033)

### S10: Conflicting bypass modes are usage errors
Given the person's terminal is in the primary checkout with a live pending approval and an expired bypass whose state has not yet been cleared
When a person or agent runs `spec bypass --approve --cancel`, `spec bypass --approve --status` or `spec bypass --approve --status --cancel`
Then each invocation reports cli.UsageError with first stderr line "do not combine --approve with --status or --cancel" (R7)
And the same diagnostic is used when an explicit `--root` points to a nonexistent directory (R7)
When a person or agent runs `spec bypass --status --cancel` or `spec bypass --approve "<reason>"`
Then each invocation reports cli.UsageError with first stderr line "use either --status or --cancel" or `usage: spec bypass "<reason>" | --status | --cancel`, respectively (R7, INS-024/S2)
And every usage error above exits 2 with empty stdout, and stderr has a blank line after the diagnostic followed by usage text starting with `usage: spec <command> [options]` (R7)
And the pending approval, any retained claims, recorded bypass state and audit log are unchanged (R7)

### S11: A failed write and failed restore report both failures
Given the default policy applies, a live approval is pending in the primary checkout, no bypass is active and the bypass state directory is read-only
When an agent takes the claim, and before release the approval directory becomes read-only or a file that is unreadable, malformed or for a different project appears at the approval path
Then the command exits 1 with empty stdout and prints "could not write bypass state" and "could not restore the bypass approval; ask the person to run spec bypass --approve again" on separate stderr lines in that order (R2)
And the original claim file stays in place, any file at the approval path is unchanged, and no active bypass or new audit record exists (R2)
When the restore fault is cleared, the approval path is empty and an agent requests another opening within the original approval's one-hour window
Then the request is refused as in S3 and the claim file stays in place (R2, R3, INV-033)

### S12: Cancellation or expiry cannot revive a spent claim
Given the default policy applies in the primary checkout and an opening wrote bypass state with its `approvalId` but the claim file remains, with no pending approval or audit record
When someone runs `spec bypass --cancel` before the approval expires, or `spec bypass --status` at or after the bypass expires, with the approval directory read-only and the bypass state directory writable
Then the bypass state is removed, the claim file stays in place and the approval path remains empty (R2, INS-024/S1, INS-024/S3, INV-033)
When the approval directory is writable again and an agent requests another opening
Then the request is refused as in S3 and the claim file stays in place (R2, R3, INV-033)

### S13: New approval clears every leftover claim for its project key
Given the default policy applies and the primary checkout has no pending approval, with two leftover claim files for its key, one still within its original one-hour window and one expired, and a claim file under another project key in the same repository
When the person runs `spec bypass --approve` and deletion of a same-key claim file fails while the approval path is writable
Then the approval path remains empty and the other key's claim file is unchanged (R1, R2)
When the person runs `spec bypass --approve` for the first project after the deletion fault clears
Then the command succeeds, both same-key claim files are gone before the new approval is written, and the other key's claim file is unchanged (R1, R2)
When an agent consumes the new approval and the bypass is cancelled before the younger leftover claim would have expired
Then another agent opening is refused as in S3 (R2, R3, INV-033)

## Rules
- R1: `spec bypass --approve` issues a single pending approval for the resolved project and its primary checkout, replacing any previous pending approval for that project. The approval is recorded as one file per project, `spec/bypass-approvals/<key>.json` in the repository's common Git directory, where `<key>` identifies the repository, project root and spec root. A project elsewhere in the same repository cannot use it, and neither a ticket worktree nor a temporary landing checkout can issue or redeem it (INS-015/R9). An approval is valid from issuance up to one hour afterwards.
- R2: Verify a live approval at the approval path for an agent opening and store its exclusive claim as `spec/bypass-approvals/<key>.json.<random>.claim` in the common Git directory. Only the opening that took the claim can restore it, when releasing it after a refusal or failure. Restore the original approval at the approval path and remove the claim. If a readable, valid approval for the same key is already at that path, leave it pending and discard the claim. Any other restoration failure leaves the claim file in place and the opening exits 1 with the original failure followed by "could not restore the bypass approval; ask the person to run spec bypass --approve again" on a separate stderr line.
  An I/O error writing bypass state exits 1 and reports "could not write bypass state", with the restore diagnostic added if release fails as above. The active-bypass refusal in S5 requires an active bypass. Delete a consumed claim only after bypass state is written with its `approvalId`.
  A claim left by an interrupted opening, failed restore or failed deletion grants no authority. No command restores or redeems a leftover claim. Without an approval file at the approval path, an agent is refused as in S3. Status, cancellation, use and expiry leave leftover claims in place. Before writing a new approval, `spec bypass --approve` deletes every leftover claim file for that project key. If it cannot delete them all, it issues no new approval.
- R3: An agent request without live, verifiable approval is refused as in S3. On `spec bypass "<reason>"`, the legacy `--approved-by-person` flag is accepted as a no-op and confers no authority.
- R4: Agent signals are `ASTRO_HOOK` or `ASTRO_RUN_ID` set (harness "Astro"), `CLAUDECODE=1` or `CLAUDE_CODE_ENTRYPOINT` set (harness "Claude Code"), and, with none of those, standard input or standard error not being a terminal (harness "non-interactive"). A request with any agent signal is an agent request. The CLI issues approval only for a request with no agent signals, and refuses any other approval request as in S4. Apply the same origin check before deciding that a bypass opening can use the direct person path.
- R5: A direct opening from the person's terminal follows INS-015/R2, INS-015/R7 and INS-015/R8 without requiring or consuming approval, under either bypass policy.
- R6: Upgrading grants no approval. Active person-opened bypasses keep their remaining window, and history still checks committed records under INS-015/R7. An active bypass state whose "who" names an agent but has no "approvalId" was opened by the legacy flag alone and authorizes nothing under the upgraded CLI.
- R7: Refuse conflicting bypass mode flags before looking for the spec root, checking the caller or performing any bypass action. A combination containing `--approve` receives the conflict diagnostic in S10 before the agent refusal in S4. `--approve` with a positional reason is also a usage error as in S10 (cli.UsageError).

## Out of scope
- A process running as the person's own OS user that fakes a terminal or writes files under the common Git directory: same-user local writes are outside every governed record's guarantee (INV-033).
- One-commit bypass lifecycle and history verification (INS-015/R2, INS-015/R7).

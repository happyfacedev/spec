---
id: PROP-170
type: proposal
title: Two tickets can add to one feature at once; a branch's colliding new IDs are renumbered when it syncs
status: done
stage: null
touches: [TKT-011, PIP-002, PIP-008, WSP-007]
violates: []
depends_on: []
changed: [CLI-007/S3, CLI-007/S7, CLI-009/R1, CLI-009/S8, INS-020/S27, PIP-002/R6, PIP-002/S23, PIP-002/S33, PIP-007/R10, PIP-007/R11, PIP-007/S22, PIP-007/S23, PIP-007/S24, PIP-007/S25, PIP-007/S26, PIP-007/S27, PIP-012/R1, PIP-012/R2, PIP-012/R10, PIP-012/S2, PIP-012/S21, PIP-013/R2, PIP-013/R4, PIP-013/S4, PIP-027/R1, PIP-027/S18, PIP-031/R1, PIP-031/R2, PIP-031/R3, PIP-031/S4, PIP-031/S5, PIP-035, PIP-035/R1, PIP-035/R2, PIP-035/R3, PIP-035/R4, PIP-035/R5, PIP-035/R6, PIP-035/S1, PIP-035/S2, PIP-035/S3, PIP-035/S4, PIP-035/S5, PIP-035/S6, PIP-035/S7, PIP-035/S8, PIP-035/S9, PIP-035/S10, PIP-035/S11, PIP-035/S12, PIP-035/S13, PIP-035/S14, TKT-002/R1, TKT-002/S15, TKT-011/R3, TKT-011/S1, TKT-011/S3, TKT-011/S18, TKT-011/S20, TKT-011/S22, TKT-011/S23, TKT-011/S28, WSP-007/R5, WSP-007/S28]
questions:
  - id: Q1
    kind: blocker
    text: The brief forbids changing flagged re-verify scenarios. PIP-007/S22–S27 and PIP-031/S4–S5 require the numbering refusals PROP-170 removes. The committed spec shows their replacement; authorize those re-verify changes before advancing.
    default: null
    cites: [PIP-007/S22, PIP-007/S23, PIP-007/S24, PIP-007/S25, PIP-007/S26, PIP-007/S27, PIP-007/R10, PIP-007/R11, PIP-031/S4, PIP-031/S5, PIP-031/R2, TKT-011/R3]
    answer: "Authorized: change PIP-007/S22-S27, PIP-007/R10-R11, PIP-031/S4-S5, PIP-031/R2 and TKT-011/R3 so the numbering refusals become renumbering, as the ticket asks. Also: the new feature ID PIP-034 is already taken by PROP-135 (in flight, limit-and-time-test-runs); renumber this ticket's new feature to the next free ID (PIP-035) everywhere."
    raised_by: spec-writer
---
Seen on this repository, 2026-12-05. With review-during-overlap (PROP-141) and member-level overlap (PROP-144), the main thing that still keeps tickets in sequence is the plan reason "both add to <feature>, so their new scenario and rule numbers would collide". In one plan, 9 of 14 waits were that reason (PROP-135, 145, 146, 156, 158, 163 and 157 all wait only on it). PROP-156 waits on PROP-142 only because both add to PIP-008; PROP-144 waited on PROP-152 only because both add to PIP-002. Two parallel spec-writers also both created a new feature PIP-029, and nothing warned. A person renumbered by hand. The owner is away; decisions are written here.

What I want: adding new numbers to the same feature no longer serializes tickets. When a ticket branch syncs with the base (stage start, advance, merge candidate) and a unit ID it adds (a scenario or rule number, a contract member, an invariant, a decision, or a new feature ID) was also added on the base since the branch's merge base, spec renumbers the branch's new unit to the next free ID and rewrites every reference to it inside the branch's spec, tests (test names citing it) and ticket file, in one commit on the ticket branch that names each old -> new ID. A unit both sides edited (not added) is still a conflict and still serializes. The plan and spec next drop the 'numbers would collide' wait; overlap is decided by edited and reached units alone. Spec-writer briefs list IDs already taken by in-flight branches, so writers usually pick free ones and renumbering stays rare.

Must still hold: renumbering never changes an ID that exists on the base, never touches another ticket's branch, and refuses (naming the ID) when a reference cannot be rewritten unambiguously; a renumbered branch reruns the stage checks it would run on any sync. Supersedes PROP-146, whose refusal becomes unnecessary.

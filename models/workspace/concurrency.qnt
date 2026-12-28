// Concurrent tickets: start lock, racing `spec next`, merge lock, worktree lock, overlap order, crashes.
//
// Written from the rules text only (BLIND: before reading src/ or any fix commit). Sources:
//   workspace WSP-001/002/004/006/007/010/011 and contracts, cli CLI-007/CLI-009, tickets TKT-011/012/013,
//   pipeline PIP-002 (R2, R7), PIP-025/R2, PIP-027, PIP-031.
//
// One `step` is one atomic action of one process (or of the environment). A command is a process with a
// program counter; a durable write is its own pc, so a crash can land between any two of them.
// Violations that are transient (a wrong report, a bad write) are recorded in `viol` when they happen;
// state properties are `val inv_*`. Witnesses are `val w_*`: each must be VIOLATED by the simulator.
module concurrency {
  // ---------------- variants (the benchmark of models/FINDINGS.md): every constant is the blind model's value in `blind` ----------------
  const INFLIGHT_DONE: bool    // TKT-011/R8 read widely: a done, unmerged ticket is "in flight" and holds a conflicting start in the plan
  const MERGE_EXEMPT: bool     // BUG-005 fix: a done younger ticket may merge ahead of an older open ticket whose next stage it holds
  const LIVE_ORDER: bool       // PIP-027/R1: actual edits between done tickets decide merge order
  const HOOK: bool             // a start request (Claude Code hook) that waits for the busy per-ticket lock instead of refusing
  const PRE_RELOAD: bool       // PROP-136 round 15 finding 2: after that wait, answer "running" without reading the ticket again
  const SWITCH_BACK: str       // refused direct start: "none" (the rules say nothing) | "always" (BUG-009, before 9c3ab4b5) | "guarded" (after it)
  const SETUP_PENDING: bool    // C3 fix, WSP-001/R7: an add writes spec/setup/<ID>.pending before git makes the worktree and clears it with the outcome
  const TWO_SETUP_TOKENS: bool // WSP-001/R5: a common marker authorizes retry only with a matching checkout marker
  const REMOVE_GUARD: bool     // C4 fix, WSP-002/R4: remove refuses (under the start lock) while the ticket's stage runs
  const BUSY_REPORT: bool      // C2 fix, PROP-210, CLI-009/S22: a start lock held by remove or close is reported "busy", not "running"
  const BUSY_ADVANCE: bool     // C9 fix, PROP-212, CLI-009/S22: a start lock held by an advance, once it has recorded the stage (the ticket is no longer in progress), is "busy" too
  const MERGE_LOAD: bool      // WSP-011/R8: a merge headed for tests can wait for load before requesting the lock
  const SPLIT_GATE: bool      // PROP-145, PIP-002/R1: preflight, checkout and sync, then gate before admission
  const RUNNING_HOLDS: bool   // before PROP-334, PIP-002/R2: a running conflicting ticket held a start, and one in flight held the plan
  // ---------------- bounds and the abstract pipeline ----------------
  pure val TICKETS = Set(1, 2, 3)
  pure val PROCS = Set(1, 2, 3)
  pure val K = 3                                   // stages a ticket runs: spec-writer (W), spec-review (R), implementer (W)
  pure val WRITES = [true, false, true]            // PIP-002/R2: spec-writer, tester, implementer may change files; the reviews do not
  pure val IMPL = 2                                // WSP-010/R2: a refused merge reopens the implementer
  pure val MAXTIP = 2                              // base branch advances, bounded

  type Tk = {
    status: str,      // "open" | "in_progress" | "blocked" | "done" | "absorbed"
    next: int,        // next stage, or the running stage while in_progress
    rec: int,         // stages recorded on the branch (TKT-011/R8: "in flight" while unmerged)
    ord: int,         // order of the first stage start, 0 = none (PIP-002/R2)
    startRec: bool,   // spec/stages/<ID>.json exists (PIP-025/R2); PIP-047/R2 adds only display data
    stageStarted: int, // PIP-053/R3: ordered start times; file clock skew is outside this model
    ticketTip: int,    // PIP-053/R4: ticket revision, independent of the base tip
    reviewStartTip: int, // ticket tip saved at review admission, -1 if unavailable
    merged: bool,
    mseq: int,        // order in which merges landed
    reopened: bool,   // WSP-010 reopened it at least once
    // "made" and "pending" are interrupted creation states. "failed" and "moved" have two matching
    // tokens. "recreated" has only the old common marker, and "unmatched" abstracts invalid token pairs.
    wt: str,
    dirty: bool,      // uncommitted work in the worktree
    saved: bool,      // uncommitted work preserved in a stash
    operation: str,   // "" when clear, a stopped Git operation, or "unreadable"
    sy: int,          // base tip merged into the ticket branch (PIP-002/R6 sync)
    cand: bool,       // leftover merge candidate ref+worktree (WSP-011/R1)
    ag: str,          // "none" | "alive" | "dead" | "fin_done" | "fin_blocked": the stage's subagent
  }

  type Own = { p: int, inc: int }                  // lock owner: process slot and incarnation; p == 0 is free
  type Pr = { kind: str, t: int, pc: int, alive: bool, inc: int, mode: str, pre: int, syncTip: int, prev: int, tries: int, snap: int, testedBase: int,
    also: int }                                    // WSP-013: a merge's second ticket, 0 = none; a batch of two stands for longer ones
  type S = {
    tk: int -> Tk, pr: int -> Pr,
    lkStart: int -> Own,   // spec/start/<ID>.lock (PIP-002/R7)
    lkRepo: Own,           // spec/start.lock (PIP-002/R7)
    lkMerge: Own,          // spec/merge.lock (WSP-006/R7)
    lkWt: int -> Own,      // spec/worktree-<ID>.lock (WSP-001/R6)
    conf: Set[Set[int]],   // which tickets have overlapping footprints (PIP-031, TKT-011/R9)
    edits: Set[Set[int]],  // which pairs share a committed unit or eligible file (PIP-027/R2)
    deps: Set[(int, int)], // directed, explicit waits on unmerged dependencies
    unitCitations: Set[(int, int)], // dependent and unique introducer for a cited unit, once its spec stage records (TKT-008/R7)
    released: Set[(int, int)], // older, younger pairs permitted out of order at merge preflight: the older was not done, or was done and waiting
    baseTip: int, baseTestRevision: int, // test revision represents changes outside the tested base's eligible ticket directory
    mainBr: int,   // branch checked out in the main tree: 0 base, t ticket, 9 other
    clock: int, mclock: int,
    viol: Set[str], seen: Set[(str, int)],
  }
  type R = { en: bool, s2: S }

  pure val FREE: Own = { p: 0, inc: 0 }
  pure val TK0: Tk = { status: "open", next: 0, rec: 0, ord: 0, startRec: false, stageStarted: 0,
                       ticketTip: 0, reviewStartTip: -1, merged: false, mseq: 0, reopened: false,
                       wt: "none", dirty: false, saved: false, operation: "", sy: 0, cand: false, ag: "none" }
  // What an add (or a start) leaves once git has made the worktree and the setup outcome is not recorded yet: with the pending marker (WSP-001/R7)
  // the marker is durable before the directory, so the two are one step here (a kill between them leaves a marker and no directory, which is ignored).
  pure val MADE: str = if (SETUP_PENDING) "pending" else "made"
  pure def setupRuns(w: str): bool =
    Set("failed", "moved", "pending").contains(w) or (not(TWO_SETUP_TOKENS) and Set("recreated", "unmatched").contains(w))
  pure val PR0: Pr = { kind: "idle", t: 0, pc: 0, alive: true, inc: 1, mode: "", pre: 0, syncTip: -1, prev: 0, tries: 0, snap: 0, testedBase: -1, also: 0 }

  // ---------------- small state helpers ----------------
  pure def no(s: S): R = { en: false, s2: s }
  pure def yes(s: S): R = { en: true, s2: s }
  pure def note(s: S, e: str, n: int): S = { ...s, seen: s.seen.union(Set((e, n))) }
  pure def bad(s: S, v: str): S = { ...s, viol: s.viol.union(Set(v)) }
  pure def setTk(s: S, t: int, f: Tk => Tk): S = { ...s, tk: s.tk.setBy(t, f) }
  // CLI-009/R1: a stash must have current, clear operation state in its own worktree.
  pure def stashWork(s: S, t: int): S = {
    val checked = if (s.tk.get(t).operation == "") s else bad(s, "stashed-during-operation")
    setTk(checked, t, y => { ...y, dirty: false, saved: y.dirty or y.saved })
  }
  pure def startedStage(t: Tk): Tk = {
    ...t, startRec: true, stageStarted: t.stageStarted + 2,
    reviewStartTip: if (t.next == 1) t.ticketTip else -1
  }
  pure def recordSetupChoice(s: S, t: int, retry: bool): S = {
    val w = s.tk.get(t).wt
    if (w == "pending" and retry) note(s, "setup:rerun-pending", t)
    else if (w == "moved" and retry) note(s, "setup:retry-moved", t)
    else if (Set("recreated", "unmatched").contains(w)) {
      if (retry) bad(s, "retried-without-matching-token")
      else if (w == "recreated") note(s, "setup:ignore-recreated", t)
      else note(s, "setup:ignore-unmatched", t)
    }
    else s
  }
  pure def setPr(s: S, p: int, f: Pr => Pr): S = { ...s, pr: s.pr.setBy(p, f) }
  pure def goto(s: S, p: int, n: int): S = setPr(s, p, x => { ...x, pc: n })
  pure def finish(s: S, p: int): S = setPr(s, p, x => { ...x, kind: "idle", pc: 0, t: 0, mode: "" })
  pure def me(s: S, p: int): Own = { p: p, inc: s.pr.get(p).inc }
  pure def mine(s: S, o: Own, p: int): bool = o.p == p and o.inc == s.pr.get(p).inc
  // A lock is open when free, or when its owner process has ended: dead-owner takeover (PIP-002/R7).
  pure def lockOpen(s: S, o: Own): bool = o.p == 0 or not(s.pr.get(o.p).alive and s.pr.get(o.p).inc == o.inc)
  pure def deadOwned(s: S, o: Own): bool = o.p != 0 and not(s.pr.get(o.p).alive and s.pr.get(o.p).inc == o.inc)

  pure def acqStart(s: S, p: int, t: int): S = {
    val s1 = if (s.lkStart.get(t).p != 0) note(s, "takeover:start", t) else s
    { ...s1, lkStart: s1.lkStart.set(t, me(s, p)) }
  }
  pure def acqRepo(s: S, p: int): S = {
    val s1 = if (s.lkRepo.p != 0) note(s, "takeover:repo", 0) else s
    { ...s1, lkRepo: me(s, p) }
  }
  pure def acqMerge(s: S, p: int): S = {
    val s1 = if (s.lkMerge.p != 0) note(s, "takeover:merge", 0) else s
    { ...s1, lkMerge: me(s, p) }
  }
  pure def acqWt(s: S, p: int, t: int): S = {
    val s1 = if (s.lkWt.get(t).p != 0) note(s, "takeover:wt", t) else s
    { ...s1, lkWt: s1.lkWt.set(t, me(s, p)) }
  }
  pure def relStart(s: S, p: int, t: int): S = if (mine(s, s.lkStart.get(t), p)) { ...s, lkStart: s.lkStart.set(t, FREE) } else s
  pure def relRepo(s: S, p: int): S = if (mine(s, s.lkRepo, p)) { ...s, lkRepo: FREE } else s
  pure def relMerge(s: S, p: int): S = if (mine(s, s.lkMerge, p)) { ...s, lkMerge: FREE } else s
  pure def relWt(s: S, p: int, t: int): S = if (mine(s, s.lkWt.get(t), p)) { ...s, lkWt: s.lkWt.set(t, FREE) } else s

  // ---------------- footprints, order, admission (PIP-002/R2, PIP-027/R1, TKT-011/R5, R8) ----------------
  pure def conflicts(s: S, a: int, b: int): bool = a != b and s.conf.contains(Set(a, b))
  pure def running(s: S, t: int): bool = s.tk.get(t).status == "in_progress"
  pure def writes(s: S, t: int): bool = s.tk.get(t).next < K and WRITES[s.tk.get(t).next]
  // Evidence of a running first stage's start is the start record (PIP-025/R2) or its recorded time (PIP-002/R2).
  // Its brief size and budget are projected out: altering or omitting them cannot affect ordering (INV-017).
  pure def unavailable(s: S, u: int): bool = running(s, u) and s.tk.get(u).rec == 0 and not(s.tk.get(u).startRec)
  // PIP-002/R2: order by first stage start; a ticket starting its first stage comes after every started ticket.
  pure def older(s: S, u: int, t: int): bool = s.tk.get(u).ord > 0 and (s.tk.get(t).ord == 0 or s.tk.get(u).ord < s.tk.get(t).ord)
  // A running ticket holds no start (PIP-002/R9 gives a note instead); only the variants before PROP-334 hold one.
  pure def blocksStart(s: S, u: int, t: int): bool = RUNNING_HOLDS and running(s, u) and (writes(s, u) or older(s, u, t))
  pure def dependencyHolders(s: S, t: int): Set[int] =
    TICKETS.filter(u => s.deps.contains((t, u)) and not(s.tk.get(u).merged))
  // For this projection, the first recorded stage introduces the unit and the merge lands it in the base.
  pure def introductionHolders(s: S, t: int): Set[int] =
    TICKETS.filter(u => s.unitCitations.contains((t, u)) and s.tk.get(u).rec > 0 and not(terminal(s, u)))
  pure def stageDependencyHolders(s: S, t: int): Set[int] =
    dependencyHolders(s, t).union(introductionHolders(s, t))
  pure def doneAdmissionHold(s: S, u: int, t: int): bool =
    LIVE_ORDER and s.tk.get(t).rec > 0 and older(s, t, u) and s.tk.get(u).status == "done"
      and s.tk.get(u).rec > 0 and not(s.tk.get(u).merged) and dependencyHolders(s, u).size() == 0
  pure def startHolders(s: S, t: int): Set[int] =
    if (not(writes(s, t))) Set() else TICKETS.filter(u =>
      conflicts(s, t, u) and (blocksStart(s, u, t) or doneAdmissionHold(s, u, t)))
  pure def unknownStart(s: S, t: int): bool =
    RUNNING_HOLDS and writes(s, t) and TICKETS.exists(u => conflicts(s, t, u) and unavailable(s, u))
  // PIP-002/R2: a read-only stage skips the overlap check; a file-changing one waits for a later-started done ticket.
  pure def admitted(s: S, t: int): bool =
    stageDependencyHolders(s, t).size() == 0 and startHolders(s, t).size() == 0 and not(unknownStart(s, t))
  pure def legacyMergeHolders(s: S, t: int): Set[int] =
    TICKETS.filter(u => conflicts(s, t, u) and s.tk.get(u).status != "absorbed" and not(s.tk.get(u).merged)
                        and (older(s, u, t) or unavailable(s, u))
                        and not(MERGE_EXEMPT and s.tk.get(u).status == "open" and writes(s, u)))
  pure def shareEdits(s: S, u: int, t: int): bool =
    s.tk.get(u).rec > 0 and s.tk.get(t).rec > 0 and s.edits.contains(Set(u, t))
  // PIP-027/R1: only an older done ticket whose dependencies have landed can hold a merge.
  // Every done ticket here has start evidence, so the refusals of PIP-027/R3 are outside this model.
  pure def potentialHolders(s: S, t: int): Set[int] =
    TICKETS.filter(u => older(s, u, t) and shareEdits(s, u, t) and not(s.tk.get(u).merged) and
      s.tk.get(u).status == "done" and dependencyHolders(s, u).size() == 0)
  // A holder must itself be free of merge order. With three tickets, the holder of a holder is the oldest, so nothing holds it.
  pure def mergeHolders(s: S, t: int): Set[int] =
    if (not(LIVE_ORDER)) legacyMergeHolders(s, t)
    else potentialHolders(s, t).filter(u => potentialHolders(s, u).size() == 0)
  // Older tickets that a merge of t may pass: not done, or done and waiting. An unfinished one may still have no recorded edit.
  pure def passableOlder(s: S, t: int): Set[int] =
    TICKETS.filter(u => older(s, u, t) and not(s.tk.get(u).merged) and s.edits.contains(Set(u, t)) and
      (s.tk.get(u).status != "done" or dependencyHolders(s, u).size() > 0 or mergeHolders(s, u).size() > 0))

  // TKT-011/R8: in flight while the branch holds a recorded stage not merged, whatever the status.
  pure def inFlight(s: S, u: int): bool = s.tk.get(u).rec > 0 and not(s.tk.get(u).merged) and s.tk.get(u).status != "absorbed"
                                          and (INFLIGHT_DONE or s.tk.get(u).status != "done")
  // TKT-011/R5: priority order: running, dependencies, in flight, then the order asked (by ID with no argument).
  pure def ahead(s: S, u: int, t: int): bool = inFlight(s, u) and (not(inFlight(s, t)) or u < t)
  // Who the plan puts ahead of t's file-changing next stage (so `spec next` with no ID does not start it).
  pure def planHolders(s: S, t: int): Set[int] =
    if (not(writes(s, t))) Set()                        // TKT-011/R5: a read-only next stage ignores overlap waits
    else if (not(RUNNING_HOLDS)) startHolders(s, t)     // TKT-011/R5, R8: the plan waits for what admission waits for
    else if (LIVE_ORDER) startHolders(s, t).union(TICKETS.filter(u =>
      conflicts(s, t, u) and s.tk.get(u).status == "open" and ahead(s, u, t) and admitted(s, u)))
    else TICKETS.filter(u => conflicts(s, t, u) and s.tk.get(u).status != "absorbed" and
           (if (running(s, u)) blocksStart(s, u, t) else ahead(s, u, t)))
  pure def planNow(s: S, t: int): bool = s.tk.get(t).status == "open" and s.tk.get(t).next < K
    and planHolders(s, t).size() == 0 and stageDependencyHolders(s, t).size() == 0 and not(unknownStart(s, t))

  // ---------------- start: `spec next` / `spec ticket start` (PIP-002/R7, CLI-007, CLI-009) ----------------
  // pc: 1 per-ticket lock   2 re-read   3 wt lock   4 make worktree   5 setup   6 release wt   7 sync
  //     8 repo lock   9 admit + mark running   10 start record   11 release repo lock   12 delegate
  //     13 switch main tree (direct)   14 deferred gate after sync
  pure def reportRunning(s: S, p: int, t: int): S = {
    val h = s.pr.get(s.lkStart.get(t).p)
    val starting = h.kind == "nx" or h.kind == "rst"           // the holder is a start: "concurrently starting" (CLI-009/R1)
    val removing = h.kind == "rm" or h.kind == "cls"           // the holder is a remove or a close (WSP-002/R2, TKT-012/R13)
    val recording = h.kind == "adv" and s.tk.get(t).status != "in_progress"   // the holder is an advance that has written the stage (CLI-009/S22, PROP-212)
    if (BUSY_REPORT and removing) note(s, if (s.tk.get(t).status == "done") "rep:done" else "rep:busy", t)   // CLI-009/S22: busy (a done ticket keeps its done answer); no wait, no state change
    else if (BUSY_ADVANCE and recording) note(s, if (s.tk.get(t).status == "done") "rep:done" else "rep:busyAdvance", t)   // CLI-009/S22: the same for an advance that has recorded its stage
    else {
      val s0 = if (removing) bad(s, "runningForRemoveClose") else s
      val s1 = if (not(starting or running(s, t))) bad(s0, "runningNotTruthful") else s0
      val s2 = if (not(running(s, t))) note(s1, "running-before-mark", t) else s1
      note(s2, "rep:running", t)
    }
  }
  pure def refuseStart(s: S, p: int, t: int): S = finish(relStart(s, p, t), p)
  // BUG-009: what a refused direct start does with the main tree. The rules say nothing; the code switched back, first always, then only while
  // the tree is still on the ticket's branch. Switching back off a branch the start did not put there clobbers whoever moved the tree.
  pure def switchBackP(s: S, p: int, t: int): S = {
    val x = s.pr.get(p)
    if (x.mode != "direct" or SWITCH_BACK == "none" or x.prev == t) s
    else if (SWITCH_BACK == "guarded" and s.mainBr != t) s
    else {
      val s1 = if (s.mainBr != t) bad(s, "clobberedCheckout") else s
      { ...s1, mainBr: x.prev }
    }
  }
  pure def refuseDirect(s: S, p: int, t: int): S = refuseStart(switchBackP(s, p, t), p, t)

  pure def hasStartCheckout(s: S, p: int, t: int): bool =
    s.mainBr == t or (s.pr.get(p).mode != "direct" and s.tk.get(t).wt != "none")
  pure def canUndoStartSync(s: S, p: int, t: int): bool = {
    val x = s.pr.get(p)
    hasStartCheckout(s, p, t) and s.tk.get(t).sy == x.syncTip
  }
  pure def undoStartSync(s: S, p: int, t: int): S = {
    val x = s.pr.get(p)
    if (x.syncTip == -1) s
    else if (canUndoStartSync(s, p, t)) setTk(s, t, y => { ...y, sy: x.pre, ticketTip: y.ticketTip - 1 })
    else note(s, if (SPLIT_GATE) "undo-unsafe" else "undo-skipped", t)
  }
  pure def observeSyncUndo(before: S, after: S, p: int, t: int): S = {
    val x = before.pr.get(p)
    val expectedTip = if (canUndoStartSync(before, p, t)) x.pre else before.tk.get(t).sy
    if (x.syncTip != -1 and after.tk.get(t).sy != expectedTip) note(after, "undo-skipped", t) else after
  }
  pure def syncStart(s: S, p: int, t: int, splitGate: bool, conflict: bool, gatePc: int, lockPc: int): R = {
    val tip = s.tk.get(t).sy
    val need = tip < s.baseTip
    val s1 = setPr(s, p, y => { ...y, pre: tip, syncTip: if (need and not(conflict)) s.baseTip else -1 })
    if (need and conflict) {
      val refused = note(s1, "rep:sync-conflict", t)
      yes(if (splitGate) refuseStart(refused, p, t) else refuseDirect(refused, p, t))
    } else {
      val synced = if (need) setTk(s1, t, y => { ...y, sy: s.baseTip, ticketTip: y.ticketTip + 1 }) else s1
      yes(goto(synced, p, if (splitGate) gatePc else lockPc))
    }
  }
  pure def deferredStartGate(s: S, p: int, t: int, passes: bool, unreadable: bool, lockPc: int): R = {
    if (passes) yes(goto(s, p, lockPc))
    else {
      val x = s.pr.get(p)
      val undone = observeSyncUndo(s, undoStartSync(s, p, t), p, t)
      val outcome = if (unreadable) "rep:gate-error" else "rep:gate-refused"
      val s1 = if (x.syncTip != -1 and undone.tk.get(t).sy == x.pre) note(undone, "gate:sync-undone", t) else undone
      val didUndo = x.syncTip != -1 and s1.tk.get(t).sy == x.pre
      val s2 = if (x.kind == "rst" and s1.tk.get(t).saved and didUndo)
        note(s1, "gate:restart-work-kept", t) else s1
      val refused = refuseStart(note(s2, outcome, t), p, t)
      val keptCheckout = x.mode == "direct" and x.prev != t and s.mainBr == t and refused.mainBr == t
      yes(if (didUndo and keptCheckout) note(refused, "gate:direct-checkout-kept", t) else refused)
    }
  }

  pure def nxP(s: S, p: int, c1: bool, c2: bool, splitGate: bool): R = {
    val x = s.pr.get(p)
    val t = x.t
    val tt = s.tk.get(t)
    if (not(x.alive) or x.kind != "nx") no(s)
    else if (x.pc == 1) {
      // a busy per-ticket lock is refused at once and reported as "running" (PIP-002/R7, CLI-009/S6)
      if (lockOpen(s, s.lkStart.get(t))) {
        // a hook request that waited: PROP-136 round 15 finding 2 answered "running" here without reading the ticket again
        if (x.mode == "hook" and x.prev == 1 and PRE_RELOAD) {
          val s1 = if (not(running(s, t))) bad(s, "runningNotTruthful") else s
          yes(finish(note(s1, "rep:running-after-wait", t), p))
        } else yes(goto(acqStart(s, p, t), p, 2))
      }
      else if (x.mode == "hook") { if (x.prev == 1) no(s) else yes(setPr(s, p, y => { ...y, prev: 1 })) }   // wait for the lock
      else yes(finish(reportRunning(s, p, t), p))
    }
    else if (x.pc == 2) {
      // read the ticket again once the lock is held (PIP-002/S26)
      if (tt.status == "in_progress") yes(refuseStart(note(s, "rep:running-reread", t), p, t))
      else if (tt.status != "open" or tt.next >= K) yes(refuseStart(s, p, t))
      // PIP-002/R7: refuse if the stage started since the first read (a whole stage may have run and been recorded meanwhile)
      else if (tt.rec != x.snap) yes(refuseStart(note(s, "rep:stale", t), p, t))
      else if (splitGate and (c2 or stageDependencyHolders(s, t).size() > 0)) yes(refuseStart(note(s, "rep:preflight", t), p, t))
      else yes(goto(s, p, if (x.mode == "direct") 13 else 3))
    }
    else if (x.pc == 3) { if (lockOpen(s, s.lkWt.get(t))) yes(goto(acqWt(s, p, t), p, 4)) else no(s) }
    else if (x.pc == 4) {
      if (tt.wt == "none") yes(goto(setTk(s, t, y => { ...y, wt: MADE }), p, 5))       // durable write: worktree made
      else {
        val retry = setupRuns(tt.wt)
        yes(goto(recordSetupChoice(s, t, retry), p, if (retry) 5 else 6))
      }
    }
    else if (x.pc == 5) {
      if (c1) {
        val prepared = setTk(s, t, y => { ...y, wt: "ready" })
        yes(goto(if (tt.wt == "failed") note(prepared, "setup:stage-retried-failure", t) else prepared, p, 6))
      }
      else yes(refuseStart(relWt(setTk(s, t, y => { ...y, wt: "failed" }), p, t), p, t))   // WorktreeSetupFailed
    }
    else if (x.pc == 6) yes(goto(relWt(s, p, t), p, 7))
    else if (x.pc == 13) {
      // spec ticket start in the main tree: switch to the ticket's branch (PIP-002/S4, R2, R3)
      if (tt.wt != "none" or (TICKETS.contains(s.mainBr) and s.mainBr != t and running(s, s.mainBr))) yes(refuseStart(s, p, t))
      else if (c2) yes(refuseStart(s, p, t))                                            // uncommitted work: PIP-002/R3
      else yes(goto(setPr({ ...s, mainBr: t }, p, y => { ...y, prev: s.mainBr }), p, 7))
    }
    else if (x.pc == 7) syncStart(s, p, t, splitGate, c2, 14, 8)
    else if (x.pc == 14) deferredStartGate(s, p, t, c1, c2, 8)
    else if (x.pc == 8) { if (lockOpen(s, s.lkRepo)) yes(goto(acqRepo(s, p), p, 9)) else no(s) }
    else if (x.pc == 9) {
      val branchOk = x.mode != "direct" or s.mainBr == t                                // PIP-002/R7: still checked out here
      val currentBase = not(splitGate) or tt.sy == s.baseTip
      if (branchOk and currentBase and admitted(s, t)) {
        val sB = if (tt.rec != x.snap) bad(s, "startedStaleStage") else s
        val o = if (tt.ord == 0) s.clock else tt.ord
        val s1 = setTk(sB, t, y => { ...y, status: "in_progress", ord: o, startRec: false })   // durable write: running mark
        yes(goto({ ...s1, clock: if (tt.ord == 0) s.clock + 1 else s.clock }, p, 10))
      } else {
        val s1 = observeSyncUndo(s, undoStartSync(s, p, t), p, t)
        val s2 = note(s1, if (currentBase) "rep:overlap" else "rep:stale-base", t)
        val s3 = relRepo(s2, p)
        val s4 = if (splitGate and currentBase) refuseStart(s3, p, t) else refuseDirect(s3, p, t)
        val restored = not(currentBase) and x.mode == "direct" and s.mainBr == t and x.prev != t and s4.mainBr == x.prev
        yes(if (restored and x.syncTip != -1 and s4.tk.get(t).sy == x.pre) note(s4, "admit:stale-checkout-restored", t) else s4)
      }
    }
    else if (x.pc == 10) yes(goto(setTk(s, t, startedStage), p, 11))   // durable write: start record
    else if (x.pc == 11) yes(goto(relRepo(s, p), p, 12))
    else if (x.pc == 12) {
      val s1 = if (tt.ag == "alive") bad(s, "twoAgentsOnTicket") else s
      val s2 = setTk(s1, t, y => { ...y, ag: "alive", dirty: false })
      yes(finish(relStart(note(s2, "rep:delegate", t), p, t), p))
    }
    else no(s)
  }

  // ---------------- advance: record a stage (PIP-008, TKT-013/R6: takes the start lock) ----------------
  // pc: 1 lock  2 intake  -1 wait for test turn and retake lock  4 publish  3 release
  pure def fileAdvance(x: Pr): bool = x.mode == "file" or x.mode == "file-wait"
  // In an advance process prev is the selected file's modification time (PIP-053/R3).
  pure def bindingProblem(t: Tk, x: Pr): str =
    if (not(fileAdvance(x))) ""
    else if (not(t.startRec) or x.prev <= t.stageStarted) "advance:file-time"
    else if (t.next == 1 and (t.reviewStartTip < 0 or t.ticketTip != t.reviewStartTip)) "advance:tip-moved"
    else ""

  pure def advP(s: S, p: int, c1: bool, c2: bool): R = {
    val x = s.pr.get(p)
    val t = x.t
    val tt = s.tk.get(t)
    if (not(x.alive) or x.kind != "adv") no(s)
    else if (x.pc == 1) { if (lockOpen(s, s.lkStart.get(t))) yes(goto(acqStart(s, p, t), p, 2)) else no(s) }
    else if (x.pc == -1) { if (lockOpen(s, s.lkStart.get(t))) yes(goto(acqStart(s, p, t), p, 4)) else no(s) }
    else if (x.pc == 2 or x.pc == 4) {
      val problem = bindingProblem(tt, x)
      if (tt.status != "in_progress") yes(refuseStart(s, p, t))
      else if (problem != "") yes(refuseStart(note(s, problem, t), p, t))
      else if (tt.ag != "fin_done" and tt.ag != "fin_blocked") yes(refuseStart(s, p, t))
      else if (x.pc == 2 and x.mode == "file-wait") yes(goto(relStart(s, p, t), p, -1))
      else if (x.pc == 2 and fileAdvance(x)) yes(goto(s, p, 4))
      else if (tt.ag == "fin_done") {
        val done = tt.next + 1 >= K
        yes(goto(setTk(s, t, y => { ...y, rec: y.rec + 1, ticketTip: y.ticketTip + 1, next: y.next + 1, status: if (done) "done" else "open",
                                          ag: "none", dirty: false }), p, 3))            // durable write: the stage's commit
      } else if (tt.operation != "") yes(refuseStart(note(s, "advance:operation", t), p, t))
      else yes(goto(setTk(stashWork(s, t), t, y => { ...y, rec: y.rec + 1, status: "blocked", ag: "none" }), p, 3))
    }
    else if (x.pc == 3) yes(finish(relStart(s, p, t), p))
    else no(s)
  }

  // ---------------- restart: `spec next <ID> --restart` (CLI-007/R10, R12) ----------------
  // pc: 1 lock  2 preflight (or legacy rewrite)  3 delegate again
  //     4 sync  5 deferred gate  6 repo lock  7 re-admit and rewrite start record
  pure def rstP(s: S, p: int, c1: bool, c2: bool, splitGate: bool): R = {
    val x = s.pr.get(p)
    val t = x.t
    val tt = s.tk.get(t)
    if (not(x.alive) or x.kind != "rst") no(s)
    else if (x.pc == 1) {
      if (lockOpen(s, s.lkStart.get(t))) yes(goto(acqStart(s, p, t), p, 2))
      else yes(finish(reportRunning(s, p, t), p))
    }
    else if (x.pc == 2) {
      if (tt.status != "in_progress" or (tt.ag != "dead" and tt.ag != "none")) yes(refuseStart(s, p, t))
      else if (not(splitGate)) yes(goto(setTk(s, t, startedStage), p, 3))
      else if (c2 or stageDependencyHolders(s, t).size() > 0) yes(refuseStart(note(s, "rep:preflight", t), p, t))
      else if (tt.operation != "") yes(refuseStart(note(s, "restart:operation", t), p, t))
      else {
        val s1 = if (tt.wt == "none" and s.mainBr != t) setTk(s, t, y => { ...y, wt: "ready" }) else s
        yes(goto(stashWork(s1, t), p, 4))
      }
    }
    else if (x.pc == 3) {
      // A restart finds the stage's checkout like any start (WSP-001): a ticket started in the main tree whose branch a person has since left
      // has none, and the restart makes its worktree (abstracted to one step: the add's own crash windows are in addP).
      val s1 = setTk(s, t, y => { ...y, ag: "alive", dirty: y.dirty or y.saved, saved: false,
        wt: if (y.wt == "none" and s.mainBr != t) "ready" else y.wt })
      yes(finish(relStart(note(s1, "rep:restart", t), p, t), p))
    }
    else if (x.pc == 4) syncStart(s, p, t, splitGate, c2, 5, 6)
    else if (x.pc == 5) deferredStartGate(s, p, t, c1, c2, 6)
    else if (x.pc == 6) { if (lockOpen(s, s.lkRepo)) yes(goto(acqRepo(s, p), p, 7)) else no(s) }
    else if (x.pc == 7) {
      if (hasStartCheckout(s, p, t) and tt.sy == s.baseTip and admitted(s, t)) yes(goto(relRepo(setTk(s, t, startedStage), p), p, 3))
      else {
        val undone = observeSyncUndo(s, undoStartSync(s, p, t), p, t)
        val outcome = if (tt.sy == s.baseTip) "rep:overlap" else "rep:stale-base"
        yes(refuseStart(relRepo(note(undone, outcome, t), p), p, t))
      }
    }
    else no(s)
  }

  // ---------------- merge (WSP-006, WSP-007, WSP-010, WSP-011) ----------------
  // pc: -2 preliminary check, -1 load wait. c1 abstracts whether configured thresholds are exceeded at that check;
  //     during the wait, c1 means they are still exceeded and c2 means the separate load deadline arrived.
  // pc: 1 merge lock  2 preflight  3 candidate  4 gate  5 publish  6 drop candidate  7 wt lock  8 remove tree
  //     9 release wt  10 release merge lock  11 failed gate: drop candidate  12 reopen  13 replacement checks
  // WSP-011/R2 and WSP-011/S23: pc 4 abstracts the gate outcome. turns.qnt checks replacement turn
  // admission before a gate rerun, including the absence of a load wait while the merge lock is held.
  pure def refuseMerge(s: S, p: int): S = finish(relMerge(s, p), p)
  pure def landTicket(s: S, t: int): S =
    { ...setTk(s, t, y => { ...y, merged: true, mseq: s.mclock }), mclock: s.mclock + 1 }
  // WSP-013/R1: the second ticket is checked as if the first had landed.
  pure def canJoin(landed: S, u: int): bool =
    landed.tk.get(u).status == "done" and not(landed.tk.get(u).merged)
      and dependencyHolders(landed, u).size() == 0 and mergeHolders(landed, u).size() == 0
  pure def mrgP(s: S, p: int, c1: bool, c2: bool): R = {
    val x = s.pr.get(p)
    val t = x.t
    val tt = s.tk.get(t)
    if (not(x.alive) or x.kind != "mrg") no(s)
    else if (x.pc == -2) {
      val headedForTests = tt.status == "done" and not(tt.merged) and s.mainBr == 0 and mergeHolders(s, t).size() == 0
      if (headedForTests and c1) yes(goto(s, p, -1)) else yes(goto(s, p, 1))
    }
    else if (x.pc == -1) {
      if (not(c1) or c2) yes(goto(note(s, "merge:load-finished", t), p, 1)) else no(s)
    }
    else if (x.pc == 1) { if (lockOpen(s, s.lkMerge)) yes(goto(acqMerge(s, p), p, 2)) else no(s) }
    else if (x.pc == 2) {
      // every merge holding the lock removes the leftovers of dead merges (WSP-011/R1)
      val s0 = { ...s, tk: s.tk.keys().mapBy(u => { ...s.tk.get(u), cand: false }) }
      if (tt.merged) yes(goto(setPr(note(s0, "merge:already", t), p, y => { ...y, mode: "already", also: 0 }), p, 7))   // WSP-007/R1
      else if (tt.status != "done") yes(refuseMerge(s0, p))
      else if (s.mainBr != 0) yes(refuseMerge(note(s0, "merge:not-on-base", t), p))
      else if (dependencyHolders(s0, t).size() > 0) yes(refuseMerge(note(s0, "merge:refused-dependency", t), p))
      else if (mergeHolders(s0, t).size() > 0) yes(refuseMerge(note(s0, "merge:refused-order", t), p))   // PIP-027/R1
      else {
        val passed = if (LIVE_ORDER) { ...s0, released: s0.released.union(passableOlder(s, t).map(u => (u, t))) } else s0
        // WSP-013/R1: c2 abstracts a second candidate that cannot be prepared. A ticket left out stays done for a later merge.
        val landed = landTicket(s0, t)
        val joins = x.also != 0 and not(c2) and canJoin(landed, x.also)
        val preflight = if (joins and LIVE_ORDER)
          { ...passed, released: passed.released.union(passableOlder(landed, x.also).map(u => (u, x.also))) } else passed
        yes(goto(setPr(preflight, p, y => { ...y, snap: s.baseTip, testedBase: s.baseTestRevision, tries: 0,
          also: if (joins) y.also else 0 }), p, 3))
      }
    }
    else if (x.pc == 3) yes(goto(setTk(s, t, y => { ...y, cand: true }), p, 4))               // durable: temp ref and worktree
    else if (x.pc == 4 and not(c1) and x.also != 0) {
      // WSP-013/R4: a failed batch reopens no ticket. The first is merged alone; the second stays done for a later merge.
      val discarded = setTk(note(s, "merge:batch-fallback", t), t, y => { ...y, cand: false })
      yes(goto(setPr(relMerge(discarded, p), p, y => { ...y, also: 0 }), p, if (MERGE_LOAD) -2 else 1))
    }
    else if (x.pc == 4) yes(goto(note(s, "merge:gate", t), p, if (c1) 5 else 11))
    else if (x.pc == 5) {
      if (s.mainBr != 0) yes(refuseMerge(setTk(s, t, y => { ...y, cand: false }), p))         // WSP-011/R3: NotOnBaseBranch
      else if (x.snap != s.baseTip) {
        // WSP-011/R9: matching test revisions abstract the net path comparison with the tested base.
        // c2 abstracts eligibility under that base's policy and verification of the replacement.
        if (x.testedBase == s.baseTestRevision and c2)
          yes(goto(setPr(note(s, "merge:ticket-only", t), p, y => { ...y, snap: s.baseTip }), p, 13))
        else if (x.tries == 0) {
          val discarded = setTk(note(s, "merge:fresh-gate", t), t, y => { ...y, cand: false })
          yes(goto(setPr(discarded, p, y => { ...y, tries: 1, snap: s.baseTip, testedBase: s.baseTestRevision }), p, 3))
        }
        else yes(refuseMerge(setTk(note(s, "merge:base-moved", t), t, y => { ...y, cand: false }), p))
      } else {
        val verified = if (x.testedBase == s.baseTestRevision) s else bad(s, "merge-published-without-matching-tests")
        // WSP-013/R3: one publication lands the whole batch, in order.
        val lead = landTicket(verified, t)
        val s1 = if (x.also == 0) lead else landTicket(note(lead, "merge:batch-landed", t), x.also)
        val s2 = { ...s1, baseTestRevision: s.baseTestRevision + 1,
          baseTip: if (s.baseTip < MAXTIP) s.baseTip + 1 else s.baseTip }
        yes(goto(if (tt.reopened) note(s2, "merge:landed-after-reopen", t) else note(s2, "merge:landed", t), p, 6))
      }
    }
    else if (x.pc == 6) yes(goto(setTk(s, t, y => { ...y, cand: false }), p, 7))
    else if (x.pc == 7) { if (lockOpen(s, s.lkWt.get(t))) yes(goto(acqWt(s, p, t), p, 8)) else no(s) }   // WSP-006/R8
    else if (x.pc == 8) {
      val keep = tt.wt == "none" or tt.dirty or c2                                              // git keeps a tree with changes
      yes(goto(if (keep) s else setTk(s, t, y => { ...y, wt: "none" }), p, 9))
    }
    else if (x.pc == 9) yes(goto(relWt(s, p, t), p, 10))
    else if (x.pc == 10 and x.also != 0) yes(goto(setPr(s, p, y => { ...y, t: y.also, also: 0 }), p, 7))   // WSP-013/R3
    else if (x.pc == 10) yes(finish(relMerge(s, p), p))
    else if (x.pc == 11) yes(goto(setTk(s, t, y => { ...y, cand: false }), p, 12))
    else if (x.pc == 12) {
      // WSP-010/R2, R6: reopen only if the live ticket still matches the tested snapshot
      if (tt.status == "done" and not(tt.merged))
        yes(goto(note(setTk(s, t, y => { ...y, status: "open", next: IMPL, rec: y.rec + 1, reopened: true, ag: "none" }), "merge:reopened", t), p, 10))
      else yes(goto(s, p, 10))
    }
    else if (x.pc == 13) {
      if (c1) yes(goto(s, p, 5))
      else yes(refuseMerge(setTk(s, t, y => { ...y, cand: false }), p))
    }
    else no(s)
  }

  // ---------------- worktree add / remove (WSP-001, WSP-002) ----------------
  // add pc: 1 lock  2 make  3 setup  4 release
  pure def addP(s: S, p: int, c1: bool, c2: bool): R = {
    val x = s.pr.get(p)
    val t = x.t
    val tt = s.tk.get(t)
    if (not(x.alive) or x.kind != "add") no(s)
    else if (x.pc == 1) { if (lockOpen(s, s.lkWt.get(t))) yes(goto(acqWt(s, p, t), p, 2)) else no(s) }
    else if (x.pc == 2) {
      if (tt.wt == "none") yes(goto(setTk(s, t, y => { ...y, wt: MADE }), p, 3))                 // durable: worktree made
      else {
        val retry = setupRuns(tt.wt)
        yes(goto(recordSetupChoice(s, t, retry), p, if (retry) 3 else 4))
      }
    }
    else if (x.pc == 3) yes(goto(setTk(s, t, y => { ...y, wt: if (c1) "ready" else "failed" }), p, 4))   // marker written
    else if (x.pc == 4) yes(finish(relWt(s, p, t), p))
    else no(s)
  }
  // remove pc: 1 start lock  2 wt lock  3 remove  4 release wt  5 release start
  pure def rmP(s: S, p: int, c1: bool, c2: bool): R = {
    val x = s.pr.get(p)
    val t = x.t
    val tt = s.tk.get(t)
    if (not(x.alive) or x.kind != "rm") no(s)
    else if (x.pc == 1) { if (lockOpen(s, s.lkStart.get(t))) yes(goto(acqStart(s, p, t), p, 2)) else no(s) }
    else if (x.pc == 2) { if (lockOpen(s, s.lkWt.get(t))) yes(goto(acqWt(s, p, t), p, 3)) else no(s) }
    else if (x.pc == 3) {
      // WSP-002/R4: the ticket is read under the start lock this remove holds; a running stage keeps its tree
      if (REMOVE_GUARD and running(s, t)) yes(goto(note(s, "rm:refused-running", t), p, 4))
      else {
        val keep = tt.wt == "none" or tt.dirty or c2          // WSP-002/R1: a tree with uncommitted changes is not removed
        yes(goto(if (keep) s else setTk(s, t, y => { ...y, wt: "none" }), p, 4))
      }
    }
    else if (x.pc == 4) yes(goto(relWt(s, p, t), p, 5))
    else if (x.pc == 5) yes(finish(relStart(s, p, t), p))
    else no(s)
  }

  // ---------------- close (TKT-012/R13, TKT-013/R6): start lock, then merge lock, neither waited for ----------------
  // pc: 1 start lock  2 merge lock  3 commit absorbed  4 release merge  5 release start
  pure def clsP(s: S, p: int, c1: bool, c2: bool): R = {
    val x = s.pr.get(p)
    val t = x.t
    val tt = s.tk.get(t)
    if (not(x.alive) or x.kind != "cls") no(s)
    else if (x.pc == 1) {
      if (lockOpen(s, s.lkStart.get(t))) yes(goto(acqStart(s, p, t), p, 2)) else yes(finish(note(s, "close:busy", t), p))
    }
    else if (x.pc == 2) {
      if (lockOpen(s, s.lkMerge)) yes(goto(acqMerge(s, p), p, 3)) else yes(refuseStart(note(s, "close:merge-busy", t), p, t))
    }
    else if (x.pc == 3) {
      val preservesStage = tt.status == "in_progress" and tt.wt != "none"
      if (tt.status == "done" or tt.status == "absorbed" or tt.merged) yes(goto(s, p, 4))
      else if (preservesStage and tt.operation != "") yes(goto(note(s, "close:operation", t), p, 4))
      else {
        val saved = if (preservesStage) stashWork(s, t) else s
        yes(goto(setTk(saved, t, y => { ...y, status: "absorbed", ag: if (y.ag == "alive") "dead" else y.ag }), p, 4))
      }
    }
    else if (x.pc == 4) yes(goto(relMerge(s, p), p, 5))
    else if (x.pc == 5) yes(finish(relStart(s, p, t), p))
    else no(s)
  }

  pure def runProcWithGate(s: S, p: int, c1: bool, c2: bool, splitGate: bool): R = {
    val k = s.pr.get(p).kind
    if (k == "nx") nxP(s, p, c1, c2, splitGate)
    else if (k == "adv") advP(s, p, c1, c2)
    else if (k == "mrg") mrgP(s, p, c1, c2)
    else if (k == "add") addP(s, p, c1, c2)
    else if (k == "rm") rmP(s, p, c1, c2)
    else if (k == "cls") clsP(s, p, c1, c2)
    else if (k == "rst") rstP(s, p, c1, c2, splitGate)
    else no(s)
  }
  pure def runProc(s: S, p: int, c1: bool, c2: bool): R = runProcWithGate(s, p, c1, c2, SPLIT_GATE)

  // A wait that ends by timeout: a start gives up on the repo lock after 60 s (PIP-002/R7), add and remove after 15 minutes
  // (WSP-001/R6, WSP-002/R2), a merge after 30 minutes for the merge lock and 15 for a ticket's lock (WSP-011/R4, WSP-006/R8).
  pure def giveUpP(s: S, p: int): R = {
    val x = s.pr.get(p)
    val t = x.t
    val tt = s.tk.get(t)
    if (not(x.alive)) no(s)
    else if (x.kind == "nx" and x.pc == 3 and not(lockOpen(s, s.lkWt.get(t)))) yes(refuseStart(note(s, "timeout:wt", t), p, t))
    else if (((x.kind == "nx" and x.pc == 8) or (x.kind == "rst" and x.pc == 6)) and not(lockOpen(s, s.lkRepo))) {
      val s1 = observeSyncUndo(s, undoStartSync(s, p, t), p, t)
      yes(refuseDirect(note(s1, "rep:running-timeout", t), p, t))
    }
    else if (x.kind == "mrg" and x.pc == 1 and not(lockOpen(s, s.lkMerge))) yes(finish(note(s, "timeout:merge", t), p))
    else if (x.kind == "mrg" and x.pc == 7 and not(lockOpen(s, s.lkWt.get(t)))) yes(goto(note(s, "timeout:merge-wt", t), p, 10))
    else if (x.kind == "add" and x.pc == 1 and not(lockOpen(s, s.lkWt.get(t)))) yes(finish(note(s, "timeout:add", t), p))
    else if (x.kind == "rm" and x.pc == 1 and not(lockOpen(s, s.lkStart.get(t)))) yes(finish(note(s, "timeout:rm", t), p))
    else if (x.kind == "rm" and x.pc == 2 and not(lockOpen(s, s.lkWt.get(t)))) yes(refuseStart(note(s, "timeout:rm-wt", t), p, t))
    else no(s)
  }

  // ---------------- initial state and the environment ----------------
  pure val CONFS: Set[Set[Set[int]]] = Set(
    Set(Set(1, 2)), Set(Set(1, 2), Set(2, 3)), Set(Set(1, 2), Set(1, 3), Set(2, 3)), Set(Set(1, 3), Set(2, 3)), Set())

  var st: S

  action init = {
    nondet cf = CONFS.oneOf()
    nondet edited = CONFS.oneOf()
    st' = { tk: TICKETS.mapBy(t => TK0), pr: PROCS.mapBy(p => PR0),
            lkStart: TICKETS.mapBy(t => FREE), lkRepo: FREE, lkMerge: FREE, lkWt: TICKETS.mapBy(t => FREE),
            conf: cf, edits: edited, deps: Set(), unitCitations: Set(), released: Set(), baseTip: 0, baseTestRevision: 0,
            mainBr: 0, clock: 1, mclock: 1, viol: Set(), seen: Set() }
  }

  // The session or a person starts a command in a free process slot.
  pure def spawn(s: S, p: int, kind: str, t: int, mode: str): S =
    setPr(note(s, kind, t), p, x => { ...x, kind: kind, t: t, pc: if (MERGE_LOAD and kind == "mrg") -2 else 1,
      mode: mode, tries: 0, also: 0, snap: s.tk.get(t).rec,
      pre: 0, syncTip: -1, prev: if (kind == "adv") s.tk.get(t).stageStarted + 1 else 0 })

  pure def idle(s: S, p: int): bool = s.pr.get(p).alive and s.pr.get(p).kind == "idle"

  action spawnNext = {
    nondet p = PROCS.filter(q => idle(st, q)).oneOf()
    nondet t = TICKETS.filter(u => st.tk.get(u).status == "open" and st.tk.get(u).next < K).oneOf()
    nondet mode = (if (HOOK) Set("wave", "id", "direct", "hook") else Set("wave", "id", "direct")).oneOf()
    all {
      mode == "wave" implies planNow(st, t),
      mode == "direct" implies (st.tk.get(t).wt == "none"),
      st' = spawn(st, p, "nx", t, mode),
    }
  }
  pure def okFor(s: S, kind: str, u: int): bool = {
    val x = s.tk.get(u)
    if (kind == "adv") x.ag == "fin_done" or x.ag == "fin_blocked"
    else if (kind == "mrg") x.status == "done" or (x.merged and x.wt != "none")
    else if (kind == "add") x.status != "absorbed" and not(x.merged)
    else if (kind == "rm") x.wt != "none"
    else if (kind == "cls") x.status != "absorbed" and x.status != "done" and not(x.merged)
    else if (kind == "rst") x.status == "in_progress" and (x.ag == "dead" or x.ag == "none")
    else false
  }
  action spawnKind(kind: str): bool = {
    nondet p = PROCS.filter(q => idle(st, q)).oneOf()
    nondet t = TICKETS.filter(u => okFor(st, kind, u)).oneOf()
    st' = spawn(st, p, kind, t, "")
  }
  action spawnAdv = spawnKind("adv")
  action spawnMrg = spawnKind("mrg")
  action spawnAdd = spawnKind("add")
  action spawnRm = spawnKind("rm")
  action spawnCls = spawnKind("cls")
  action spawnRst = spawnKind("rst")

  action processStep(splitGate: bool): bool = {
    nondet c1 = Set(true, false).oneOf()
    nondet c2 = Set(true, false).oneOf()
    nondet p = PROCS.filter(q => runProcWithGate(st, q, c1, c2, splitGate).en).oneOf()
    st' = runProcWithGate(st, p, c1, c2, splitGate).s2
  }
  action procStep = processStep(SPLIT_GATE)
  action giveUp = {
    nondet p = PROCS.filter(q => giveUpP(st, q).en).oneOf()
    st' = giveUpP(st, p).s2
  }

  pure def kcode(k: str): int =
    if (k == "nx") 100 else if (k == "adv") 200 else if (k == "mrg") 300 else if (k == "add") 400
    else if (k == "rm") 500 else if (k == "cls") 600 else 700
  // A process is killed at any point. Its locks stay in the lock files with a dead owner.
  action crash = {
    nondet p = PROCS.filter(q => st.pr.get(q).alive and st.pr.get(q).kind != "idle").oneOf()
    val x = st.pr.get(p)
    val s1 = setPr(note(st, "crash", kcode(x.kind) + x.pc), p, y => { ...y, alive: false })
    val s2 = if (mine(st, st.lkStart.get(x.t), p)) note(s1, "crash-holding:start", x.t) else s1
    val s3 = if (mine(st, st.lkRepo, p)) note(s2, "crash-holding:repo", 0) else s2
    val s4 = if (mine(st, st.lkMerge, p)) note(s3, "crash-holding:merge", 0) else s3
    val s5 = if (mine(st, st.lkWt.get(x.t), p)) note(s4, "crash-holding:wt", x.t) else s4
    st' = s5
  }
  // A dead slot is replaced by a new process; the old one's lock files keep naming the old incarnation.
  action reap = {
    nondet p = PROCS.filter(q => not(st.pr.get(q).alive)).oneOf()
    st' = setPr(st, p, x => { ...PR0, inc: x.inc + 1 })
  }

  action agentFinish = {
    nondet t = TICKETS.filter(u => st.tk.get(u).ag == "alive").oneOf()
    nondet k = 0.to(5).oneOf()          // a stage mostly finishes; one in six blocks on a question
    st' = setTk(st, t, y => { ...y, ag: if (k != 0) "fin_done" else "fin_blocked" })
  }
  action agentCrash = {
    nondet t = TICKETS.filter(u => st.tk.get(u).ag == "alive").oneOf()
    st' = setTk(st, t, y => { ...y, ag: "dead" })
  }
  action agentWrite = {
    nondet t = TICKETS.filter(u => st.tk.get(u).ag == "alive" and not(st.tk.get(u).dirty)).oneOf()
    st' = setTk(st, t, y => { ...y, dirty: true })
  }
  action answer = {
    nondet t = TICKETS.filter(u => st.tk.get(u).status == "blocked").oneOf()
    st' = setTk(st, t, y => { ...y, status: "open" })
  }
  action baseMoves = all {
    st.baseTip < MAXTIP,
    st' = { ...st, baseTip: st.baseTip + 1, baseTestRevision: st.baseTestRevision + 1 },
  }
  action baseArchivesTickets = all {
    st.baseTip < MAXTIP,
    st' = { ...st, baseTip: st.baseTip + 1 },
  }
  // A person checks out another branch in the main tree. If the tree was on a running ticket's branch, the stage's checkout is gone by the person's
  // own act, not spec's: recorded as ("person-left", t) so that inv_runningHasWorktree does not blame spec for it.
  action checkout = checkoutTo
  action checkoutTo = {
    nondet b = Set(0, 9).union(TICKETS.filter(c => st.tk.get(c).wt == "none")).oneOf()
    st' = { ...(if (TICKETS.contains(st.mainBr) and running(st, st.mainBr)) note(st, "person-left", st.mainBr) else st), mainBr: b }
  }

  // WSP-001/S26-S28: an external change leaves an existing checkout and the common failure marker.
  action changeFailedCheckout = {
    nondet t = TICKETS.filter(u => st.tk.get(u).wt == "failed" and lockOpen(st, st.lkWt.get(u))).oneOf()
    nondet kind = Set("moved", "recreated", "unmatched").oneOf()
    st' = setTk(st, t, y => { ...y, wt: kind })
  }

  action stepSetup = any {
    spawnAdd, spawnNext, changeFailedCheckout, procStep, procStep, procStep, procStep, procStep,
  }

  // Profiles. `stepSafe`: no process dies and no wait times out, so runs get deep. `step`: faults too.
  action safeStep(splitGate: bool): bool = any {
    spawnNext, spawnNext, spawnAdv, spawnAdv, spawnMrg, spawnMrg, spawnAdd, spawnRm, spawnRst,
    processStep(splitGate), processStep(splitGate), processStep(splitGate), processStep(splitGate),
    processStep(splitGate), processStep(splitGate), processStep(splitGate), processStep(splitGate),
    agentFinish, agentFinish, agentFinish, agentWrite, answer, baseMoves, checkout,
  }
  action faultStep(splitGate: bool): bool = any {
    safeStep(splitGate), safeStep(splitGate), safeStep(splitGate), safeStep(splitGate),
    safeStep(splitGate), safeStep(splitGate), safeStep(splitGate), safeStep(splitGate),
    crash, reap, giveUp, agentCrash, spawnCls,
  }
  action stepSafe = safeStep(SPLIT_GATE)
  action step = faultStep(SPLIT_GATE)

  // Test-turn waits provide an interleaving in which Git can stop after intake.
  action stepStoppedOperation = if (st.seen == Set()) {
    val running = startedStage({ ...TK0, status: "in_progress", wt: "ready", ag: "dead", dirty: true, operation: "rebase" })
    val held = { ...st, tk: TICKETS.mapBy(t => if (t == 2) { ...running, ag: "fin_blocked", operation: "" } else running) }
    st' = spawn(spawn(spawn(held, 1, "cls", 1, ""), 2, "adv", 2, "file-wait"), 3, "rst", 3, "")
  } else if (st.pr.get(2).pc == -1 and st.tk.get(2).operation == "") {
    st' = setTk(st, 2, t => { ...t, operation: "rebase" })
  } else procStep

  // TKT-011/S29, TKT-008/S19: the citation has no direct overlap and the introducer can land independently.
  action stepUnitIntroduction =
    if (st.unitCitations.size() == 0)
      st' = { ...st, conf: Set(), edits: Set(), unitCitations: Set((2, 1)) }
    else safeStep(SPLIT_GATE)

  // Begin with work from a stopped delegate, then let the synced gate refuse the restart.
  action stepRestartGate = if (st.baseTip == 0) {
    val running = setTk(st, 1, t => { ...t, status: "in_progress", wt: "ready", ag: "dead", dirty: true, startRec: true, ord: 1 })
    st' = spawn({ ...running, baseTip: 1, clock: 2 }, 1, "rst", 1, "")
  } else {
    val result = runProc(st, 1, false, false)
    all { result.en, st' = result.s2 }
  }

  // Move the base after the synced gate passed and the direct start acquired the admission lock.
  action stepStaleAdmission = if (st.baseTip == 0) {
    st' = spawn({ ...st, baseTip: 1 }, 1, "nx", 1, "direct")
  } else if (st.baseTip == 1 and st.pr.get(1).pc == 9) baseMoves
  else {
    val result = runProc(st, 1, true, false)
    all { result.en, st' = result.s2 }
  }

  // PIP-053/S4: restart during a turn wait, then change the admitted tip or file time during checks.
  action stepReportBinding = {
    val ticket = st.tk.get(1)
    val advance = st.pr.get(1)
    val restart = st.pr.get(2)
    if (not(ticket.startRec)) {
      val waiting = startedStage({ ...TK0, status: "in_progress", next: 2, rec: 2, wt: "ready", ag: "fin_done" })
      st' = spawn(setTk(st, 1, _ => waiting), 1, "adv", 1, "file-wait")
    } else if (advance.pc == -1 and not(saw(st, "rst"))) {
      st' = spawn(setTk(st, 1, t => { ...t, ag: "dead" }), 2, "rst", 1, "")
    } else if (restart.kind == "rst") {
      val result = runProc(st, 2, true, false)
      all { result.en, st' = result.s2 }
    } else if (advance.kind == "idle" and st.seen.contains(("advance:file-time", 1)) and not(st.seen.contains(("adv", 2)))) {
      val review = startedStage({ ...TK0, status: "in_progress", next: 1, rec: 1, ticketTip: 1, wt: "ready", ag: "fin_done" })
      st' = spawn(setTk(st, 2, _ => review), 1, "adv", 2, "file")
    } else if (advance.kind == "idle" and st.seen.contains(("advance:tip-moved", 2)) and not(st.seen.contains(("adv", 3)))) {
      val running = startedStage({ ...TK0, status: "in_progress", next: 2, rec: 2, wt: "ready", ag: "fin_done" })
      st' = spawn(setTk(st, 3, _ => running), 1, "adv", 3, "file")
    } else if (advance.pc == 4 and advance.t == 2 and st.tk.get(2).ticketTip == 1) {
      st' = setTk(st, 2, t => { ...t, ticketTip: 2 })
    } else if (advance.pc == 4 and advance.t == 3 and advance.prev > st.tk.get(3).stageStarted) {
      st' = setPr(st, 1, p => { ...p, prev: st.tk.get(3).stageStarted })
    } else {
      val result = runProc(st, 1, false, false)
      all { result.en, st' = result.s2 }
    }
  }

  // WSP-011/S23: begin with two completed tickets ready to merge, then interleave their load and lock waits.
  action stepMergeLoad = any {
    all {
      st.seen == Set(),
      val ready = { ...st, tk: TICKETS.mapBy(t => if (t <= 2)
        { ...TK0, status: "done", rec: K, next: K } else TK0) }
      st' = spawn(spawn(ready, 1, "mrg", 1, ""), 2, "mrg", 2, "")
    },
    procStep, baseMoves, baseArchivesTickets, giveUp,
  }

  // WSP-013: begin with three done tickets, two of them named in one merge, then interleave other merges, base moves and faults.
  action stepMergeBatch = if (st.seen == Set()) {
    nondet t = TICKETS.oneOf()
    nondet u = TICKETS.exclude(Set(t)).oneOf()
    val ready = { ...st, clock: 4,
      tk: TICKETS.mapBy(k => { ...TK0, status: "done", rec: K, next: K, ord: k, startRec: true, wt: "ready" }) }
    st' = setPr(spawn(ready, 1, "mrg", t, ""), 1, x => { ...x, also: u })
  } else any {
    spawnMrg, procStep, procStep, procStep, procStep, baseMoves, baseArchivesTickets, giveUp, crash, reap,
  }

  // ---------------- invariants: what must always hold ----------------
  pure def believesStart(x: Pr, t: int): bool =
    x.alive and x.t == t and (
      (x.kind == "nx" and x.pc >= 2) or (x.kind == "adv" and x.pc >= 2) or (x.kind == "rm" and x.pc >= 2) or
      (x.kind == "cls" and x.pc >= 2) or (x.kind == "rst" and x.pc >= 2))
  pure def believesRepo(x: Pr): bool = x.alive and ((x.kind == "nx" and x.pc >= 9 and x.pc <= 11)
    or (x.kind == "rst" and x.pc == 7))
  pure def believesMerge(x: Pr): bool = x.alive and ((x.kind == "mrg" and x.pc >= 2) or (x.kind == "cls" and x.pc >= 3 and x.pc <= 4))
  pure def believesWt(x: Pr, t: int): bool =
    x.alive and x.t == t and ((x.kind == "nx" and x.pc >= 4 and x.pc <= 6) or (x.kind == "add" and x.pc >= 2)
                              or (x.kind == "rm" and x.pc >= 3 and x.pc <= 4) or (x.kind == "mrg" and x.pc >= 8 and x.pc <= 9))
  pure def count(s: S, f: Pr => bool): int = PROCS.filter(p => f(s.pr.get(p))).size()

  // Mutual exclusion of each lock: at most one live process is inside its critical section, and it is the owner.
  val inv_mutexStart = TICKETS.forall(t => count(st, x => believesStart(x, t)) <= 1 and
    PROCS.forall(p => believesStart(st.pr.get(p), t) implies mine(st, st.lkStart.get(t), p)))
  val inv_mutexRepo = count(st, x => believesRepo(x)) <= 1 and
    PROCS.forall(p => believesRepo(st.pr.get(p)) implies mine(st, st.lkRepo, p))
  val inv_mutexMerge = count(st, x => believesMerge(x)) <= 1 and
    PROCS.forall(p => believesMerge(st.pr.get(p)) implies mine(st, st.lkMerge, p))
  val inv_loadWaitOutsideMergeLock = PROCS.forall(p => {
    val x = st.pr.get(p)
    (x.alive and x.kind == "mrg" and x.pc == -1) implies not(mine(st, st.lkMerge, p))
  })
  val inv_mutexWt = TICKETS.forall(t => count(st, x => believesWt(x, t)) <= 1 and
    PROCS.forall(p => believesWt(st.pr.get(p), t) implies mine(st, st.lkWt.get(t), p)))
  // No finished process still holds a lock (a leak would block everyone until a timeout).
  pure def leaked(s: S, o: Own): bool = o.p != 0 and s.pr.get(o.p).alive and s.pr.get(o.p).inc == o.inc and s.pr.get(o.p).kind == "idle"
  val inv_noLeakedLock = TICKETS.forall(t => not(leaked(st, st.lkStart.get(t))) and not(leaked(st, st.lkWt.get(t)))) and
    not(leaked(st, st.lkRepo)) and not(leaked(st, st.lkMerge))

  // Before PROP-334, two conflicting tickets never both ran a file-changing stage. PIP-002/R2 now allows it: each writes in its own
  // worktree, and a clash shows at the next sync (PIP-060/S24).
  val inv_noTwoWriters = RUNNING_HOLDS implies TICKETS.forall(a => TICKETS.forall(b =>
    (a < b and conflicts(st, a, b) and running(st, a) and running(st, b)) implies not(writes(st, a) and writes(st, b))))
  // PIP-002/R7, CLI-009/S6: one start per ticket, one subagent per ticket.
  val inv_noDoubleAgent = not(st.viol.contains("twoAgentsOnTicket"))
  val inv_staleReportKeepsStage = Set(1, 3).forall(t =>
    st.seen.contains(("advance:file-time", t)) implies (st.tk.get(t).rec == 2 and st.tk.get(t).status == "in_progress"))
  val inv_movedReviewKeepsStage = st.seen.contains(("advance:tip-moved", 2)) implies
    (st.tk.get(2).rec == 1 and st.tk.get(2).status == "in_progress" and st.tk.get(2).ticketTip == 2)
  // CLI-009/R1: a racing `spec next` reports "running" only if the ticket runs, or its lock holder is a start (concurrently starting).
  val inv_startsOnlyWhatItRead = not(st.viol.contains("startedStaleStage"))
  // PROP-136 round 15 finding 2: a request that waited for the lock never answers "running" for a ticket that is not running.
  val inv_noRunningAfterWait = not(st.seen.exists(e => e._1 == "rep:running-after-wait"))
  val inv_noClobber = not(st.viol.contains("clobberedCheckout"))
  val inv_runningReportTrue = not(st.viol.contains("runningNotTruthful"))
  // CLI-009/R1, S22 (PROP-210): a busy start lock held by a remove or a close is never reported "running", whatever the ticket's state.
  val inv_busyNotRunning = not(st.viol.contains("runningForRemoveClose"))
  // The strict reading: "running" only if the ticket is already marked running.
  val inv_runningReportStrict = not(st.seen.exists(e => e._1 == "running-before-mark"))
  // The earlier rules held overlapping tickets in start order.
  val inv_mergeOrder = TICKETS.forall(a => TICKETS.forall(b =>
    (conflicts(st, a, b) and st.tk.get(a).merged and st.tk.get(b).merged and st.tk.get(a).ord < st.tk.get(b).ord)
      implies st.tk.get(a).mseq < st.tk.get(b).mseq))
  // PIP-027/R1: an earlier shared edit lands first unless preflight released the order.
  val inv_progressMergeOrder = TICKETS.forall(a => TICKETS.forall(b =>
    (shareEdits(st, a, b) and not(st.released.contains((a, b))) and
      st.tk.get(a).merged and st.tk.get(b).merged and st.tk.get(a).ord < st.tk.get(b).ord)
      implies st.tk.get(a).mseq < st.tk.get(b).mseq))
  // WSP-001/R6: no half-made worktree: "made" (no marker) exists only while a live add or start holds the ticket's lock.
  val inv_noHalfWorktree = TICKETS.forall(t => st.tk.get(t).wt == "made" implies PROCS.exists(p => believesWt(st.pr.get(p), t)))
  // WSP-001/R5: neither add nor stage preparation retries setup for a different or absent token.
  val inv_checkoutSetupMatches = not(st.viol.contains("retried-without-matching-token"))
  // WSP-002/R1, PIP-002/R2: a running stage has its worktree.
  // (Unless a person took the main tree off the ticket's branch under a running direct start: saw(person-left), a restart then makes the worktree.)
  val inv_runningHasWorktree = TICKETS.forall(t => (running(st, t) and st.tk.get(t).ag == "alive") implies
    st.tk.get(t).wt != "none" or st.mainBr == t or st.seen.contains(("person-left", t)))
  // PIP-002/R5-R7: a ticket marked running has a start record, or a live start is about to write it; else its order is unknown (PIP-027/S8).
  val inv_noHalfStart = TICKETS.forall(t => (running(st, t) and st.tk.get(t).rec == 0) implies
    (st.tk.get(t).startRec or PROCS.exists(p => st.pr.get(p).alive and st.pr.get(p).t == t and st.pr.get(p).kind == "nx" and st.pr.get(p).pc >= 9 and st.pr.get(p).pc <= 10)))
  // PIP-002/R5-R7: a running ticket has a subagent, or a live start or restart is about to launch it.
  val inv_runningHasAgent = TICKETS.forall(t => running(st, t) implies
    (st.tk.get(t).ag != "none" or PROCS.exists(p => st.pr.get(p).alive and st.pr.get(p).t == t and (st.pr.get(p).kind == "nx" or st.pr.get(p).kind == "rst") and st.pr.get(p).pc >= 9)))
  // WSP-011/R1: a merge candidate exists only while a live merge works on it, until the next merge takes the lock and removes it.
  val inv_noLeftCandidate = TICKETS.forall(t => st.tk.get(t).cand implies
    (PROCS.exists(p => st.pr.get(p).alive and st.pr.get(p).kind == "mrg" and st.pr.get(p).t == t) or lockOpen(st, st.lkMerge)))
  val inv_mergeTestsMatchBase = not(st.viol.contains("merge-published-without-matching-tests"))
  // WSP-013/R3, R5: while a merge works on a batch, either both of its tickets have landed or neither has.
  val inv_batchLandsTogether = PROCS.forall(p => {
    val x = st.pr.get(p)
    (x.alive and x.kind == "mrg" and x.pc >= 3 and x.also != 0) implies st.tk.get(x.t).merged == st.tk.get(x.also).merged
  })
  // WSP-013/R4: a failed batch alone never reopens a ticket; only a later gate for one ticket does.
  val inv_batchFailureReopensNone = TICKETS.forall(t =>
    (st.seen.contains(("merge:batch-fallback", t)) and not(st.seen.contains(("merge:gate", t)))) implies not(st.tk.get(t).reopened))
  // PIP-002/R6, PIP-027/S12: a refused start leaves no sync commit behind when it could undo it.
  val inv_noOrphanSync = not(st.seen.exists(e => e._1 == "undo-skipped"))
  val inv_noStashDuringGitOperation = not(st.viol.contains("stashed-during-operation"))
  val w_deferredGateUndo = not(saw(st, "gate:sync-undone")) // PIP-002/R6, CLI-009/S23, CLI-007/S26
  val w_restartGateKeepsWork = not(saw(st, "gate:restart-work-kept")) // CLI-007/S26
  val w_directGateKeepsCheckout = not(saw(st, "gate:direct-checkout-kept")) // CLI-009/S27
  val w_staleAdmissionRestoresCheckout = not(saw(st, "admit:stale-checkout-restored")) // CLI-009/S27
  val w_staleStageReport = not(saw(st, "rep:restart") and st.seen.contains(("advance:file-time", 1))) // PIP-053/S4
  val w_reportTimeChangesDuringAdvance = not(st.seen.contains(("advance:file-time", 3))) // PIP-053/S4
  val w_reviewTipMovesDuringAdvance = not(st.seen.contains(("advance:tip-moved", 2))) // PIP-053/S4

  val w_stoppedOperationKeepsWork = not(st.seen.contains(("close:operation", 1)) and st.seen.contains(("advance:operation", 2))
    and st.seen.contains(("restart:operation", 3)) and TICKETS.forall(t => running(st, t) and st.tk.get(t).dirty
      and not(st.tk.get(t).saved) and st.tk.get(t).operation == "rebase")) // CLI-009/S20, PIP-008/S21, TKT-012/S20

  // ---- waits between tickets: a start held back, a merge held back (BUG-005 class) ----
  // waitsFor: whom the ticket's next command waits for. A running ticket waits for no one (its subagent ends or `--restart` follows).
  pure def waitsWave(s: S, t: int): Set[int] = {
    val tt = s.tk.get(t)
    if (tt.status == "open" and tt.next < K) planHolders(s, t).union(stageDependencyHolders(s, t))
    else if (tt.status == "done" and not(tt.merged)) mergeHolders(s, t).union(dependencyHolders(s, t))
    else Set()
  }
  pure def waitsDirect(s: S, t: int): Set[int] = {
    val tt = s.tk.get(t)
    if (tt.status == "open" and tt.next < K) startHolders(s, t).union(stageDependencyHolders(s, t))
    else if (tt.status == "done" and not(tt.merged)) mergeHolders(s, t).union(dependencyHolders(s, t))
    else Set()
  }
  pure def terminal(s: S, t: int): bool = s.tk.get(t).merged or s.tk.get(t).status == "absorbed"
  pure def grow(w: int -> Set[int], x: Set[int]): Set[int] = x.union(x.fold(Set(), (acc, y) => acc.union(w.get(y))))
  pure def waitMap(s: S, f: (S, int) => Set[int]): int -> Set[int] = TICKETS.mapBy(t => f(s, t))
  pure def hasCycle(w: int -> Set[int]): bool = TICKETS.exists(t => grow(w, grow(w, w.get(t))).contains(t))
  // Every ticket either is done with, or can eventually move: all it waits for can move.
  pure def movable(s: S, w: int -> Set[int]): Set[int] = {
    val p0 = TICKETS.filter(t => terminal(s, t) or w.get(t).size() == 0)
    val up = TICKETS.filter(t => w.get(t).subseteq(p0))
    val p1 = p0.union(up)
    val p2 = p1.union(TICKETS.filter(t => w.get(t).subseteq(p1)))
    p2.union(TICKETS.filter(t => w.get(t).subseteq(p2)))
  }
  val inv_noWaitCycleWave = not(hasCycle(waitMap(st, waitsWave)))
  val inv_noWaitCycleDirect = not(hasCycle(waitMap(st, waitsDirect)))
  val inv_everyTicketCanMoveWave = movable(st, waitMap(st, waitsWave)) == TICKETS
  val inv_everyTicketCanMoveDirect = movable(st, waitMap(st, waitsDirect)) == TICKETS
  val inv_unitIntroductionHoldsStage = TICKETS.forall(t =>
    introductionHolders(st, t).size() == 0 or (not(planNow(st, t)) and not(admitted(st, t))))

  // ---- lock waits between processes: no cycle ----
  pure def lockWaitedBy(s: S, p: int): Set[int] = {
    val x = s.pr.get(p)
    val t = x.t
    val l: Own =
      if (not(x.alive)) FREE
      else if (x.kind == "nx" and x.pc == 3) s.lkWt.get(t)
      else if ((x.kind == "nx" and x.pc == 8) or (x.kind == "rst" and x.pc == 6)) s.lkRepo
      else if (x.kind == "adv" and x.pc == 1) s.lkStart.get(t)
      else if (x.kind == "mrg" and x.pc == 1) s.lkMerge
      else if (x.kind == "mrg" and x.pc == 7) s.lkWt.get(t)
      else if (x.kind == "add" and x.pc == 1) s.lkWt.get(t)
      else if (x.kind == "rm" and x.pc == 1) s.lkStart.get(t)
      else if (x.kind == "rm" and x.pc == 2) s.lkWt.get(t)
      else FREE
    if (l.p != 0 and not(lockOpen(s, l))) Set(l.p) else Set()
  }
  pure def lockGrow(s: S, x: Set[int]): Set[int] = x.union(x.fold(Set(), (acc, y) => acc.union(lockWaitedBy(s, y))))
  val inv_noLockDeadlock = PROCS.forall(p => not(lockGrow(st, lockGrow(st, lockWaitedBy(st, p))).contains(p)))

  val inv_all = inv_mutexStart and inv_mutexRepo and inv_mutexMerge and inv_mutexWt and inv_noLeakedLock and inv_noTwoWriters and
    inv_noDoubleAgent and inv_runningReportTrue and inv_mergeOrder and inv_noLockDeadlock and inv_mergeTestsMatchBase

  // ---------------- witnesses: each must be reached (the simulator must report a violation) ----------------
  pure def saw(s: S, e: str): bool = s.seen.exists(x => x._1 == e)
  val w_unitIntroductionHoldsDoneUnmerged = not(st.unitCitations.contains((2, 1)) and st.tk.get(1).status == "done"
    and not(st.tk.get(1).merged) and waitsWave(st, 2).contains(1) and waitsDirect(st, 2).contains(1))
  val w_unitIntroductionLands = not(st.unitCitations.contains((2, 1)) and st.tk.get(1).merged and planNow(st, 2) and admitted(st, 2))
  val w_raceReportsRunning = not(saw(st, "rep:running") and saw(st, "rep:delegate"))
  val w_raceRereadRunning = not(saw(st, "rep:running-reread"))
  val w_raceBothArrive = not(TICKETS.exists(t => PROCS.filter(p => st.pr.get(p).kind == "nx" and st.pr.get(p).t == t and st.pr.get(p).alive).size() >= 2))
  val w_crashHoldingStart = not(saw(st, "crash-holding:start"))
  val w_crashHoldingRepo = not(saw(st, "crash-holding:repo"))
  val w_crashHoldingMerge = not(saw(st, "crash-holding:merge"))
  val w_crashHoldingWt = not(saw(st, "crash-holding:wt"))
  val w_takeoverStart = not(saw(st, "takeover:start"))
  val w_takeoverRepo = not(saw(st, "takeover:repo"))
  val w_takeoverMerge = not(saw(st, "takeover:merge"))
  val w_takeoverWt = not(saw(st, "takeover:wt"))
  val w_olderYoungerOverlap = not(TICKETS.exists(a => TICKETS.exists(b => conflicts(st, a, b) and st.tk.get(a).ord > 0 and st.tk.get(b).ord > 0
                                  and st.tk.get(a).ord < st.tk.get(b).ord and running(st, a) and running(st, b))))
  val w_startRefusedOverlap = not(saw(st, "rep:overlap"))
  val w_mergeRefusedOlder = not(saw(st, "merge:refused-order"))
  val w_waitReleasesMerge = not(TICKETS.exists(u => TICKETS.exists(t =>
    st.tk.get(u).status == "open" and st.tk.get(t).status == "done" and
    shareEdits(st, u, t) and startHolders(st, u).contains(t) and not(mergeHolders(st, t).contains(u)))))
  val w_mergeLanded = not(saw(st, "merge:landed"))
  val w_mergeReopened = not(saw(st, "merge:reopened"))
  val w_mergeLandedAfterReopen = not(saw(st, "merge:landed-after-reopen"))
  val w_mergeAlreadyCleanup = not(saw(st, "merge:already"))
  val w_mergeReusesTestsAfterArchive = not(TICKETS.exists(t =>
    st.tk.get(t).merged and st.seen.contains(("merge:ticket-only", t)) and not(st.seen.contains(("merge:fresh-gate", t)))))
  val w_batchLands = not(saw(st, "merge:batch-landed"))                                          // WSP-013/S1
  val w_batchFallsBack = not(TICKETS.exists(t =>                                                  // WSP-013/S3
    st.seen.contains(("merge:batch-fallback", t)) and st.seen.contains(("merge:landed", t))))
  val w_concurrentMergeLoadWait = not(lockOpen(st, st.lkMerge) and count(st, x => x.alive and x.kind == "mrg" and x.pc == -1) == 2)
  val w_mergeWaitsForLockAfterLoad = not(st.seen.contains(("merge:load-finished", 2))
    and st.pr.get(2).kind == "mrg" and st.pr.get(2).pc == 1 and mine(st, st.lkMerge, 1))
  val w_secondMergeGatesOnNewBase = not(st.seen.contains(("merge:load-finished", 2)) and
    st.seen.contains(("merge:landed", 1)) and st.pr.get(2).kind == "mrg" and st.pr.get(2).pc == 4 and
    st.pr.get(2).snap == st.baseTip and mine(st, st.lkMerge, 2))
  val w_closeBusy = not(saw(st, "close:merge-busy") or saw(st, "close:busy"))
  val w_restart = not(saw(st, "rep:restart"))
  val w_pendingRerun = not(saw(st, "setup:rerun-pending"))                                       // reached only with SETUP_PENDING
  val w_movedSetupRetries = not(saw(st, "setup:retry-moved"))                                     // WSP-001/S26
  val w_recreatedSetupIgnored = not(saw(st, "setup:ignore-recreated"))                            // WSP-001/S27
  val w_unmatchedSetupIgnored = not(saw(st, "setup:ignore-unmatched"))                            // WSP-001/S28
  val w_stageRetriesSetup = not(saw(st, "setup:stage-retried-failure"))                           // WSP-001/S29
  val w_raceReportsBusy = not(saw(st, "rep:busy"))                                             // reached only with BUSY_REPORT: a request met a remove or a close
  val w_raceReportsBusyAdvance = not(saw(st, "rep:busyAdvance"))                                // reached only with BUSY_ADVANCE: a request met an advance that had recorded its stage
  val w_removeRefusedRunning = not(saw(st, "rm:refused-running"))                              // reached only with REMOVE_GUARD
  // The BUG-005 shape: an older ticket open with a file-changing next stage, a younger overlapping ticket done and waiting to merge.
  val w_youngerDoneOlderOpen = not(TICKETS.exists(a => TICKETS.exists(b => conflicts(st, a, b) and st.tk.get(a).ord > 0 and st.tk.get(a).ord < st.tk.get(b).ord
        and st.tk.get(b).status == "done" and not(st.tk.get(b).merged) and st.tk.get(a).status == "open" and writes(st, a))))
  val w_youngerInFlightOlderOpen = not(TICKETS.exists(a => TICKETS.exists(b => conflicts(st, a, b) and st.tk.get(a).ord > 0 and st.tk.get(a).ord < st.tk.get(b).ord
        and inFlight(st, b) and st.tk.get(a).status == "open" and writes(st, a))))
  // BUG-005 fix: the younger ticket lands while the older, overlapping one is still unmerged (what the exemption trades away).
  val w_youngerMergedFirst = not(TICKETS.exists(a => TICKETS.exists(b => conflicts(st, a, b) and st.tk.get(a).ord > 0 and st.tk.get(a).ord < st.tk.get(b).ord
        and st.tk.get(b).merged and not(st.tk.get(a).merged) and st.tk.get(a).status != "absorbed")))
  val w_anyDone = not(TICKETS.exists(t => st.tk.get(t).status == "done"))
  val w_anyRunning = not(TICKETS.exists(t => st.tk.get(t).status == "in_progress"))
  val w_anyRec = not(TICKETS.exists(t => st.tk.get(t).rec >= 1))
  val w_rec2 = not(TICKETS.exists(t => st.tk.get(t).rec >= 2))
  val w_rec3 = not(TICKETS.exists(t => st.tk.get(t).rec >= 3))
}

// The blind model: the rules read as written (a done ticket is "in flight", no merge exemption, no hook wait, no switch back).
module blind { import concurrency(INFLIGHT_DONE = true, MERGE_EXEMPT = false, LIVE_ORDER = false, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "none", SETUP_PENDING = false, TWO_SETUP_TOKENS = false, REMOVE_GUARD = false, BUSY_REPORT = false, BUSY_ADVANCE = false, MERGE_LOAD = true, SPLIT_GATE = false, RUNNING_HOLDS = true).* }
// The workspace gate after PROP-145, with the older merge-order policy: a done ticket does not hold a start; an add writes the pending-setup
// marker before git makes the worktree (WSP-001/R7, C3 fixed); remove refuses a running stage (WSP-002/R4, C4 fixed); a start lock held by
// a remove or a close is reported busy, not running (CLI-009/S22, PROP-210, C2 fixed), and so is an advance that has recorded its stage (PROP-212, C9 fixed);
// a common setup marker authorizes a retry only with a matching checkout marker (WSP-001/R5, PROP-229).
module code_now { import concurrency(INFLIGHT_DONE = false, MERGE_EXEMPT = false, LIVE_ORDER = false, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "guarded", SETUP_PENDING = true, TWO_SETUP_TOKENS = true, REMOVE_GUARD = true, BUSY_REPORT = true, BUSY_ADVANCE = true, MERGE_LOAD = true, SPLIT_GATE = true, RUNNING_HOLDS = false).* }
// The code before PROP-334 (what `code_now` was after PROP-145): a running conflicting ticket holds a file-changing start.
module prefix_prop334 { import concurrency(INFLIGHT_DONE = false, MERGE_EXEMPT = false, LIVE_ORDER = false, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "guarded", SETUP_PENDING = true, TWO_SETUP_TOKENS = true, REMOVE_GUARD = true, BUSY_REPORT = true, BUSY_ADVANCE = true, MERGE_LOAD = true, SPLIT_GATE = true, RUNNING_HOLDS = true).* }
// The code before PROP-148 (what `code_now` was after PROP-229): a merge headed for tests takes the merge lock without first waiting for load.
module prefix_prop148 { import concurrency(INFLIGHT_DONE = false, MERGE_EXEMPT = false, LIVE_ORDER = false, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "guarded", SETUP_PENDING = true, TWO_SETUP_TOKENS = true, REMOVE_GUARD = true, BUSY_REPORT = true, BUSY_ADVANCE = true, MERGE_LOAD = false, SPLIT_GATE = false, RUNNING_HOLDS = true).* }
// The code before PROP-212 (what `code_now` was after PROP-210): an advance that has recorded its stage and still holds the start lock is reported "running" (C9).
module prefix_prop212 { import concurrency(INFLIGHT_DONE = false, MERGE_EXEMPT = false, LIVE_ORDER = false, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "guarded", SETUP_PENDING = true, TWO_SETUP_TOKENS = false, REMOVE_GUARD = true, BUSY_REPORT = true, BUSY_ADVANCE = false, MERGE_LOAD = false, SPLIT_GATE = false, RUNNING_HOLDS = true).* }
// The code before the C3 and C4 fixes (what `code_now` was, apart from PROP-210): the pre-fix variant of the benchmark.
module prefix_c3c4 { import concurrency(INFLIGHT_DONE = false, MERGE_EXEMPT = false, LIVE_ORDER = false, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "guarded", SETUP_PENDING = false, TWO_SETUP_TOKENS = false, REMOVE_GUARD = false, BUSY_REPORT = false, BUSY_ADVANCE = false, MERGE_LOAD = false, SPLIT_GATE = false, RUNNING_HOLDS = true).* }
// The code before PROP-210 (what `code_now` was after the C3 and C4 fixes): a remove or a close holding the start lock is reported "running".
module prefix_prop210 { import concurrency(INFLIGHT_DONE = false, MERGE_EXEMPT = false, LIVE_ORDER = false, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "guarded", SETUP_PENDING = true, TWO_SETUP_TOKENS = false, REMOVE_GUARD = true, BUSY_REPORT = false, BUSY_ADVANCE = false, MERGE_LOAD = false, SPLIT_GATE = false, RUNNING_HOLDS = true).* }
// BUG-005 before its fix: older ticket held by the done younger one's merge; the younger refused behind the older. (Same cycle as `blind`.)
module prefix_bug005 { import concurrency(INFLIGHT_DONE = true, MERGE_EXEMPT = false, LIVE_ORDER = false, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "none", SETUP_PENDING = false, TWO_SETUP_TOKENS = false, REMOVE_GUARD = false, BUSY_REPORT = false, BUSY_ADVANCE = false, MERGE_LOAD = false, SPLIT_GATE = false, RUNNING_HOLDS = true).* }
// BUG-005 as 0d35bc81 and f6de1033 fixed it: the younger may merge ahead of an idle older ticket it holds.
module fixed_bug005 { import concurrency(INFLIGHT_DONE = true, MERGE_EXEMPT = true, LIVE_ORDER = false, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "none", SETUP_PENDING = false, TWO_SETUP_TOKENS = false, REMOVE_GUARD = false, BUSY_REPORT = false, BUSY_ADVANCE = false, MERGE_LOAD = false, SPLIT_GATE = false, RUNNING_HOLDS = true).* }
// PROP-136 round 15 finding 2: a request that waits for the start lock and then answers "running" without reloading.
module prefix_prop136 { import concurrency(INFLIGHT_DONE = false, MERGE_EXEMPT = false, LIVE_ORDER = false, HOOK = true, PRE_RELOAD = true, SWITCH_BACK = "guarded", SETUP_PENDING = false, TWO_SETUP_TOKENS = false, REMOVE_GUARD = false, BUSY_REPORT = false, BUSY_ADVANCE = false, MERGE_LOAD = false, SPLIT_GATE = false, RUNNING_HOLDS = true).* }
module fixed_prop136 { import concurrency(INFLIGHT_DONE = false, MERGE_EXEMPT = false, LIVE_ORDER = false, HOOK = true, PRE_RELOAD = false, SWITCH_BACK = "guarded", SETUP_PENDING = false, TWO_SETUP_TOKENS = false, REMOVE_GUARD = false, BUSY_REPORT = false, BUSY_ADVANCE = false, MERGE_LOAD = false, SPLIT_GATE = false, RUNNING_HOLDS = true).* }
// BUG-009 before 9c3ab4b5: the refused start switches the tree back whatever branch it is on now.
module prefix_bug009 { import concurrency(INFLIGHT_DONE = false, MERGE_EXEMPT = false, LIVE_ORDER = false, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "always", SETUP_PENDING = false, TWO_SETUP_TOKENS = false, REMOVE_GUARD = false, BUSY_REPORT = false, BUSY_ADVANCE = false, MERGE_LOAD = false, SPLIT_GATE = false, RUNNING_HOLDS = true).* }
module fixed_bug009 { import concurrency(INFLIGHT_DONE = false, MERGE_EXEMPT = false, LIVE_ORDER = false, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "guarded", SETUP_PENDING = false, TWO_SETUP_TOKENS = false, REMOVE_GUARD = false, BUSY_REPORT = false, BUSY_ADVANCE = false, MERGE_LOAD = false, SPLIT_GATE = false, RUNNING_HOLDS = true).* }

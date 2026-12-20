// Repository-wide test-run turns, from PIP-009/R3, PIP-009/R4, PIP-009/R5, PIP-054/R2 and INV-016.
// PIP-009/R4 formats holder commands in plain double quotes and keeps the unknown-run form.
// The model abstracts the notice text and tracks the wait and its ordering.
// Admission publishes the held record before its acquisition file. Release unlinks the record
// first, and reaping under the gate unlinks the acquisition file first. Operations on these two
// files are separate actions so a crash can leave one without the other.
module turnProtocol {
  const EXPLICIT_GATE: bool
  const WAIT_FOR_LOAD: bool // PIP-009/R6: a load wait belongs to the turn holder, before each invocation
  const ORDER_REQUESTS: bool // PIP-039/R1, WSP-012/R2: verified eligible merges and landings share priority and the same record shape
  const CHECK_OWNERSHIP: bool // PIP-039/R2: each invocation must authorize its start against the current held turn
  const BOUNDED_REPLACEMENT: bool // PIP-039/S13: limit rejections of turns newly taken for this invocation
  // BUG-014 (PIP-009/R3, R4, S18, S24, S25): a stale gate is reclaimed only while the gate judged stale is still in place, and a
  // holder that no longer holds the gate after publishing gives back what it took; a gate left before boot is stale; a folder
  // removed under the gate is made again once before falling back; an interrupt stops the command's whole process tree.
  const TURN_REPAIRS: bool
  const REPLACE_OWN_RECORD: bool // PIP-039/R1, PIP-009/R3: a run never counts or waits on a record named after its own pid
  // PIP-039/R1, R3, S20–S26: a merge must publish each required mark before keeping its turn. Marks rank verified
  // requests with merges. `passed` records only admissions that actually passed those request IDs.
  const BOUND_MERGE_PRIORITY: bool
  pure val PIDS = Set(1, 2, 3)
  pure val EMPTY: Record = { incarnation: 0, form: "absent", duringRemoval: false }
  pure val NO_REQUEST: Request = { incarnation: 0, order: 0, requestedAt: 0, merge: false, limit: 0 }
  pure val IDLE: Proc = { incarnation: 0, phase: "idle", parent: 0, turn: 0, waited: false, degraded: false, removesGate: false,
    orphan: false, registered: NO_REQUEST, ordered: false, merge: false, invocation: "first", acquisition: 0, replacing: false,
    freshTurn: false, rejectedTurns: 0, judged: -1, restored: false, passing: Set(), requiredMarks: Set() }

  type Record = { incarnation: int, form: str, duringRemoval: bool }
  // order is the unique request ID. Multiple requests can share a timestamp.
  type Request = { incarnation: int, order: int, requestedAt: int, merge: bool, limit: int }
  // turn is the pid whose record the run uses, or zero for an untracked run.
  // orphan: the test command started a process in a session of its own (it leaves the command's process group).
  // judged: the owner of the gate this run judged stale, or -1. The code compares the gate's file identity; two gates with the
  // same owner then look alike, which only adds interleavings. restored: the folder was made again in this gate attempt.
  type Proc = { incarnation: int, phase: str, parent: int, turn: int, waited: bool, degraded: bool, removesGate: bool,
    orphan: bool, registered: Request, ordered: bool, merge: bool, invocation: str, acquisition: int, replacing: bool,
    freshTurn: bool, rejectedTurns: int, judged: int, restored: bool,
    passing: Set[(int, int)], requiredMarks: Set[(int, Request)] }
  type State = {
    limit: int, // effective limit for the shared profile, before any per-caller override
    machineLimit: int,
    overrides: int -> int,
    dir: str,
    removing: bool,
    gate: bool,
    gateOwner: int,
    gateBeforeBoot: bool,
    emptyGateAged: bool,
    candidates: int -> str,
    displaced: int -> int,
    temps: Set[int],
    records: int -> Record,
    acquisitions: int -> int,
    requests: int -> Request,
    lastRequest: int,
    lastRequestedAt: int,
    marks: int -> int,
    passed: Set[int],
    procs: int -> Proc,
    rmRemovedWaiters: Set[int],
    freed: Set[int],
    progress: Set[(int, str)],
    highLoad: bool,
    processInspectionAvailable: bool,
    seen: Set[str]
  }
  var st: State

  pure def say(s: State, e: str): State = s.with("seen", s.seen.union(Set(e)))
  pure def proc(s: State, p: int, x: Proc): State = s.with("procs", s.procs.set(p, x))
  pure def record(s: State, p: int, r: Record): State = s.with("records", s.records.set(p, r))
  // Zero means the acquisition file is absent. Legacy readers only see the held record.
  pure def acquisition(s: State, p: int, id: int): State = s.with("acquisitions", s.acquisitions.set(p, id))
  pure def alive(x: Proc): bool = x.phase != "idle" and x.phase != "dead"
  pure def active(x: Proc): bool = x.phase == "running" or x.phase == "rerunning"
  pure def waitingForLoad(x: Proc): bool = Set("load", "rerun-load", "retry-load").contains(x.phase)
  pure def needsLoadWait(s: State, p: int): bool = WAIT_FOR_LOAD and s.highLoad and s.procs.get(p).turn == p
  pure def present(s: State, p: int): bool = s.records.get(p).form != "absent"
  pure def live(s: State, p: int): bool =
    if (PIDS.contains(p)) s.records.get(p).form == "valid" and alive(s.procs.get(p)) else false
  pure def ours(s: State, p: int): bool =
    live(s, p) and s.records.get(p).incarnation == s.procs.get(p).incarnation and
    (not(s.procs.get(p).ordered) or
      (s.acquisitions.get(p) > 0 and s.acquisitions.get(p) == s.procs.get(p).acquisition))
  pure def ownActive(s: State, p: int): bool = active(s.procs.get(p)) and s.procs.get(p).turn == p
  // Zero represents an omitted setting. A stage caller's project limit comes from its base.
  pure def effectiveLimit(projectLimit: int, machineLimit: int): int =
    if (machineLimit == 0) {
      if (projectLimit == 0) 1 else projectLimit
    } else if (projectLimit == 0 or machineLimit < projectLimit) machineLimit
    else projectLimit

  pure def configuredLimit(s: State, p: int): int = {
    val override = s.overrides.get(p)
    if (override == 0) s.limit else effectiveLimit(override, s.machineLimit)
  }
  pure def liveCount(s: State): int = PIDS.filter(p => live(s, p)).size()
  // PIP-039/R1: the holders a run counts. Every other run still counts a record that names this run's pid.
  pure def holdersFor(s: State, p: int): int =
    if (REPLACE_OWN_RECORD) PIDS.filter(q => q != p and live(s, q)).size() else liveCount(s)
  // The registration is independent of the queue file, and a reused PID has a different incarnation.
  pure def verified(s: State, p: int): bool = {
    val x = s.procs.get(p)
    val r = s.requests.get(p)
    alive(x) and x.phase != "done" and r.order != 0 and r == x.registered and r.incarnation == x.incarnation
  }
  pure def eligible(s: State, p: int): bool =
    verified(s, p) and (if (REPLACE_OWN_RECORD) not(ours(s, p)) else not(live(s, p))) and
      holdersFor(s, p) < s.requests.get(p).limit
  pure def looksEligible(s: State, p: int): bool =
    s.requests.get(p).order != 0 and holdersFor(s, p) < s.requests.get(p).limit
  // PIP-039/R3: a mark counts only while it names the request's current ID.
  pure def marked(s: State, p: int): bool =
    BOUND_MERGE_PRIORITY and s.requests.get(p).order != 0 and s.marks.get(p) == s.requests.get(p).order
  pure def mergeRank(s: State, p: int): bool = s.requests.get(p).merge or marked(s, p)
  pure def earlier(p: int, a: Request, q: int, b: Request): bool =
    a.requestedAt < b.requestedAt or (a.requestedAt == b.requestedAt and p < q)
  pure def earlierRequest(s: State, p: int, q: int): bool =
    earlier(p, s.requests.get(p), q, s.requests.get(q))
  pure def ahead(s: State, p: int, q: int): bool =
    if (mergeRank(s, p) != mergeRank(s, q)) mergeRank(s, p) else earlierRequest(s, p, q)
  pure def earlierOtherCommands(s: State, p: int): Set[int] =
    if (s.procs.get(p).ordered and s.procs.get(p).merge)
      PIDS.filter(q => q != p and not(s.requests.get(q).merge) and earlierRequest(s, q, p))
    else Set()
  // PIP-039/R3: the earlier eligible requests of other commands that a merge admitted now passes. Every variant records
  // them, so inv_mergePassesOnce can see a second pass; only BOUND_MERGE_PRIORITY lets the mark change the order.
  pure def passedBy(s: State, p: int): Set[(int, int)] =
    earlierOtherCommands(s, p).filter(q => eligible(s, q)).map(q => (q, s.requests.get(q).order))
  // PIP-039/S26: without a completed snapshot, marks cover every eligible-looking candidate,
  // while pass accounting still tracks the genuine eligible requests.
  pure def marksRequiredBy(s: State, p: int): Set[(int, Request)] =
    earlierOtherCommands(s, p)
      .filter(q => if (s.processInspectionAvailable) eligible(s, q) else looksEligible(s, q))
      .map(q => (q, s.requests.get(q)))
  pure def publishMarks(s: State, required: Set[(int, Request)]): State =
    s.with("marks", required.fold(s.marks, (marks, entry) => marks.set(entry._1, entry._2.order)))
  pure def recordPasses(s: State, passing: Set[(int, int)]): State = {
    val ids = passing.map(entry => entry._2)
    val noted = if (ids.exists(id => s.passed.contains(id))) say(s, "request-passed-twice") else s
    noted.with("passed", noted.passed.union(ids))
  }
  // Cleanup compares the request and mark together. The folds normally read and remove in
  // one action, but the comparison also preserves a replacement made after the initial read.
  pure def sameRequestAndMark(s: State, p: int, request: Request, mark: int): bool =
    s.requests.get(p) == request and s.marks.get(p) == mark
  pure def removeStaleMark(s: State, p: int, request: Request, mark: int): State =
    if (mark != 0 and mark != request.order and sameRequestAndMark(s, p, request, mark))
      s.with("marks", s.marks.set(p, 0))
    else s
  pure def cleanStaleMarks(s: State): State =
    PIDS.fold(s, (state, p) => removeStaleMark(state, p, s.requests.get(p), s.marks.get(p)))
  // Only absence from a completed snapshot proves death. A reused PID lacks a matching
  // registration but is still present, so verification disregards its request without reaping.
  pure def reapDeadRequests(s: State): State =
    PIDS.filter(p => s.requests.get(p).order != 0 and not(alive(s.procs.get(p)))).fold(s, (state, p) => {
      val request = s.requests.get(p)
      val mark = s.marks.get(p)
      if (sameRequestAndMark(state, p, request, mark)) {
        val marks = if (mark == request.order) state.marks.set(p, 0) else state.marks
        state.with("marks", marks).with("requests", state.requests.set(p, NO_REQUEST))
      } else state
    })
  // PIP-039/S14: a plausible predecessor requires inspection, whether or not its registration is genuine.
  pure def inspectionNeeded(s: State, p: int): bool =
    PIDS.exists(q => q != p and looksEligible(s, q) and ahead(s, q, p))
  pure def canTake(s: State, p: int): bool = {
    val x = s.procs.get(p)
    holdersFor(s, p) < configuredLimit(s, p) and (not(x.ordered) or
      (eligible(s, p) and (s.processInspectionAvailable or not(inspectionNeeded(s, p))) and
        not(PIDS.exists(q => q != p and eligible(s, q) and ahead(s, q, p)))))
  }
  pure def queueAt(s: State, p: int, sameTime: bool): State = {
    val x = s.procs.get(p)
    val time = if (sameTime) s.lastRequestedAt else s.lastRequestedAt + 1
    val r = { incarnation: x.incarnation, order: s.lastRequest + 1, requestedAt: time,
      merge: x.merge, limit: configuredLimit(s, p) }
    if (x.ordered)
      proc(s.with("lastRequest", r.order).with("lastRequestedAt", time).with("requests", s.requests.set(p, r))
        .with("marks", s.marks.set(p, 0)), p, x.with("registered", r))
    else s
  }
  pure def queue(s: State, p: int): State = queueAt(s, p, false)
  pure def dequeue(s: State, p: int): State =
    proc(s.with("requests", s.requests.set(p, NO_REQUEST)).with("marks", s.marks.set(p, 0)), p,
      s.procs.get(p).with("registered", NO_REQUEST))
  pure def takeRecord(s: State, p: int, phase: str): State = {
    val x = s.procs.get(p)
    val taken = record(s.with("freed", s.freed.exclude(Set(p))), p,
      { incarnation: x.incarnation, form: "valid", duringRemoval: s.removing })
    proc(dequeue(taken, p), p, x.with("registered", NO_REQUEST).with("acquisition", x.registered.order)
      .with("turn", p).with("phase", phase).with("replacing", false).with("freshTurn", BOUNDED_REPLACEMENT and x.ordered))
  }
  // With TURN_REPAIRS the request stays until the holder has seen that it still holds the gate (checkGateToken).
  // The new record replaces any record that names this pid (PIP-039/R1).
  pure def publishTurn(s: State, p: int, phase: str): State = {
    val x = s.procs.get(p)
    val r = s.records.get(p)
    val replacedOwn = REPLACE_OWN_RECORD and r.form == "valid" and alive(x) and not(ours(s, p))
    val marked = if (replacedOwn) say(s, "replaced-own-record") else s
    if (TURN_REPAIRS)
      proc(record(marked.with("freed", s.freed.exclude(Set(p))), p,
        { incarnation: x.incarnation, form: "valid", duringRemoval: s.removing }), p,
        x.with("acquisition", x.registered.order).with("turn", p).with("phase", phase))
    else takeRecord(marked, p, phase)
  }
  pure def startReady(x: Proc): bool = x.phase == "ready" or x.phase == "poll"
  pure def progressForWaiters(s: State, cause: str): State =
    s.with("progress", s.progress.union(PIDS.filter(p => {
      val x = s.procs.get(p)
      x.waited and Set("waiting", "poll", "critical", "candidate", "gate-wait").contains(x.phase)
    }).map(p => (p, cause))))

  // The spare PID can represent a preexisting record or an unrelated live process. The incarnation
  // is ground truth for the model. The protocol sees the PID and whether the file predates boot.
  pure def initial(limit: int, seed: str, dir: str, oldGate: bool): State = {
    val x =
      if (seed == "dead") IDLE.with("incarnation", 1).with("phase", "dead")
      else if (seed != "none") IDLE.with("incarnation", 2).with("phase", "unrelated")
      else IDLE
    val r =
      if (seed == "none") EMPTY
      else { ...EMPTY, incarnation: 1,
        form: if (seed == "preboot") "old" else if (seed == "malformed") "bad" else "valid",
        duringRemoval: false }
    {
      limit: limit, machineLimit: 0, overrides: PIDS.mapBy(_ => 0), dir: dir, removing: false, rmRemovedWaiters: Set(), freed: Set(), progress: Set(),
      highLoad: false, processInspectionAvailable: true, seen: Set(),
      gate: oldGate, gateOwner: if (oldGate) 1 else 0, gateBeforeBoot: oldGate, emptyGateAged: false,
      candidates: PIDS.mapBy(_ => "none"), displaced: PIDS.mapBy(_ => -1), temps: Set(),
      records: PIDS.mapBy(p => if (p == 1) r else EMPTY),
      acquisitions: PIDS.mapBy(_ => 0),
      requests: PIDS.mapBy(_ => NO_REQUEST), lastRequest: 0, lastRequestedAt: 0, marks: PIDS.mapBy(_ => 0), passed: Set(),
      procs: PIDS.mapBy(p => if (p == 1) x else IDLE)
    }
  }

  // The concrete explorer also starts at reachable prefixes of the scripted races, so
  // sampling spends its time on the contested operations instead of idle launch sequences.
  pure def holderAndWaiter(s: State): State =
    proc(proc(record(s, 1, { ...EMPTY, incarnation: 1, form: "valid" }), 1,
      { ...IDLE, incarnation: 1, phase: "running", turn: 1 }), 2,
      { ...IDLE, incarnation: 1, phase: "waiting", waited: true })

  pure def priorityPrefix(s: State): State = {
    val waiting = holderAndWaiter(s)
    if (ORDER_REQUESTS)
      queue(proc(queue(proc(waiting, 2, waiting.procs.get(2).with("ordered", true)), 2), 3,
        { ...IDLE, incarnation: 1, phase: "waiting", waited: true, ordered: true, merge: true }), 3)
    else waiting
  }
  pure def beforeLaunch(s: State): State = {
    val x = { ...IDLE, incarnation: 1, phase: "admitted", turn: 1, ordered: ORDER_REQUESTS,
      acquisition: if (ORDER_REQUESTS) 1 else 0, freshTurn: BOUNDED_REPLACEMENT }
    val ready = record(s.with("removing", true), 1, { ...EMPTY, incarnation: 1, form: "valid" })
    proc(acquisition(ready, 1, x.acquisition).with("lastRequest", x.acquisition)
      .with("lastRequestedAt", x.acquisition), 1, x)
  }

  pure def racePrefix(s: State, setup: int): State =
    if (setup == 8) holderAndWaiter(s)
    else if (setup == 9) beginPublish(s, 1).with("removing", true)
    else if (setup == 10) beforeLaunch(s)
    else if (setup == 11) candidate(proc(proc(s, 1, { ...IDLE, incarnation: 1, phase: "slot" }), 2,
      { ...IDLE, incarnation: 1, phase: "candidate" }), 2, "owned").with("removing", true)
    else if (setup == 12) (if (TURN_REPAIRS) reclaimedLiveGate(s) else displacedLiveGate(s))
    else if (setup == 13) (if (TURN_REPAIRS) twoRecordsAfterReclaim(s) else twoTemporaryRecords(s))
    else s

  // With TURN_REPAIRS: run 2 holds the gate and has counted the slots. Run 3 had confirmed the old gate it judged stale
  // and its move then took run 2's live gate, which it removed. Run 1 has a candidate ready to take the free gate path.
  pure def reclaimedLiveGate(s: State): State =
    candidate(proc(proc(proc(s, 1, { ...IDLE, incarnation: 1, phase: "candidate" }),
      2, { ...IDLE, incarnation: 1, phase: "slot" }), 3, { ...IDLE, incarnation: 1, phase: "ready" }), 1, "owned")

  // Run 1 has then taken the free gate path, counted the slots, and both runs have written their temporary records.
  pure def twoRecordsAfterReclaim(s: State): State =
    val p = reclaimedLiveGate(s)
    proc(proc(gateAt(candidate(p, 1, "none"), true, 1).with("temps", Set(1, 2)),
      1, { ...IDLE, incarnation: 1, phase: "temp" }), 2, { ...IDLE, incarnation: 1, phase: "temp" })

  // Run 2 holds the gate and has counted the slots. Run 3 had seen the old gate as stale and moved the
  // live gate aside. Run 1 has a candidate ready to take the free gate path.
  pure def displacedLiveGate(s: State): State =
    candidate(displacedGate(
      proc(proc(proc(s, 1, { ...IDLE, incarnation: 1, phase: "candidate" }),
        2, { ...IDLE, incarnation: 1, phase: "slot" }), 3, { ...IDLE, incarnation: 1, phase: "displaced" }),
      3, 2), 1, "owned")

  // Run 1 has then taken the gate run 3 moved aside from run 2, counted the slots, and both runs
  // have written their temporary records.
  pure def twoTemporaryRecords(s: State): State =
    val p = displacedLiveGate(s)
    proc(proc(gateAt(candidate(p, 1, "none"), true, 1).with("temps", Set(1, 2)),
      1, { ...IDLE, incarnation: 1, phase: "temp" }), 2, { ...IDLE, incarnation: 1, phase: "temp" })

  pure def beginPublish(s: State, p: int): State =
    proc(gateAt(s.with("temps", Set(p)), true, p), p, { ...IDLE, incarnation: 1, phase: "temp" })

  action init = {
    nondet limit = Set(1, 2).oneOf()
    // Setups 13 and 15 through 17 are the last reachable prefix of the stale-gate race, weighted up because
    // two writes from the violation it is the hardest one for sampling to reach.
    nondet pick = 0.to(if (EXPLICIT_GATE) 17 else 6).oneOf()
    val setup = if (pick > 13) 13 else pick
    val seed = if (setup == 1) "dead" else if (setup == 2) "preboot" else if (setup == 3) "reused"
      else if (setup == 4) "malformed" else "none"
    val dir = if (setup == 5) "readonly" else if (setup == 6) "unreadable" else "normal"
    val s = initial(if (setup >= 7) 1 else limit, seed, dir, EXPLICIT_GATE and setup == 7)
    st' = if (pick == 14) priorityPrefix(s) else racePrefix(s, setup)
  }

  // Use one stable machine policy across all participants in this profile.
  action initMachine = {
    nondet projectLimit = Set(0, 1, 2).oneOf()
    nondet machineLimit = Set(0, 1, 2).oneOf()
    nondet dir = Set("normal", "readonly", "unreadable").oneOf()
    st' = initial(effectiveLimit(projectLimit, machineLimit), "none", dir, false).with("machineLimit", machineLimit)
  }

  action requestWith(p: int, parent: int, ordered: bool, merge: bool): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "idle" or (x.phase == "dead" and x.incarnation == 1),
      // A test command can pass on its holder's PID. Foreign and unreadable values use 0.
      parent != p,
      val fresh = st.with("rmRemovedWaiters", st.rmRemovedWaiters.exclude(Set(p)))
        .with("freed", st.freed.exclude(Set(p)))
        .with("progress", st.progress.filter(e => e._1 != p))
      st' = proc(fresh, p, { ...IDLE, phase: "check-parent", parent: parent, incarnation: x.incarnation + 1,
        ordered: ordered, merge: merge })
    }
  }
  action request(p: int, parent: int): bool = requestWith(p, parent, ORDER_REQUESTS, false)
  action requestMerge(p: int): bool = requestWith(p, 0, ORDER_REQUESTS, true)
  action requestLegacy(p: int): bool = requestWith(p, 0, false, false) // PIP-039/S11
  action reusePid(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "dead",
      st' = proc(st, p, { ...IDLE, incarnation: x.incarnation + 1, phase: "unrelated" })
    }
  }

  // PIP-009/S25: a failed look at a missing directory can recreate it before admission. That uses the
  // run's one restore for this gate attempt (PIP-009/R3), so a second removal in the attempt falls back.
  // In the machine profile, access can also be restored while a run waits (PIP-054/R2).
  action restoreFolder(p: int): bool = {
    val x = st.procs.get(p)
    all {
      startReady(x),
      st.dir == "absent" or (st.machineLimit > 0 and Set("readonly", "unreadable").contains(st.dir)),
      val restored = progressForWaiters(st.with("dir", "normal"), "waiter-after-restore")
      st' = if (st.dir == "absent") proc(restored, p, x.with("restored", true)) else restored
    }
  }

  // PIP-009/S18, PIP-009/S22, PIP-009/S25: reap by PID liveness, boot age, and readability.
  // A reused PID still looks alive and the current-boot record can block until a person unlinks it.
  pure def canReap(s: State, p: int, target: int): bool =
    (if (EXPLICIT_GATE) s.procs.get(p).phase == "critical" else startReady(s.procs.get(p))) and
    s.dir == "normal" and present(s, target) and not(live(s, target))

  action reapAcquisition(p: int, target: int): bool = all {
    canReap(st, p, target), st.procs.get(p).ordered, st.acquisitions.get(target) != 0,
    st' = acquisition(st, target, 0)
  }

  action reap(p: int, target: int): bool = {
    val r = st.records.get(target)
    val cause = if (r.form == "old") "reaped-preboot" else if (r.form == "bad") "reaped-malformed" else "reaped-dead"
    all {
      canReap(st, p, target),
      not(st.procs.get(p).ordered) or st.acquisitions.get(target) == 0,
      val reaped = say(record(st, target, EMPTY), cause)
      st' = if (cause == "reaped-dead") progressForWaiters(reaped, "waiter-after-reap") else reaped
    }
  }

  // PIP-009/S14, PIP-009/S19, PIP-009/S20: once waiting, the process must poll before trying again.
  action waitForTurn(p: int): bool = {
    val x = st.procs.get(p)
    all {
      startReady(x), st.dir == "normal" or st.dir == "readonly",
      not(EXPLICIT_GATE) or x.degraded or st.dir == "readonly" or x.phase == "poll",
      not(canTake(st, p)),
      st' = proc(st, p, x.with("phase", "waiting").with("waited", true))
    }
  }
  action poll(p: int): bool = {
    val x = st.procs.get(p)
    all { x.phase == "waiting", st' = proc(st, p, x.with("phase", "poll")) }
  }

  // PIP-009/S27: nested admission uses a live parent record without taking a slot.
  action nest(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "check-parent", x.parent != 0, live(st, x.parent),
      st' = proc(st, p, x.with("phase", "admitted").with("turn", x.parent))
    }
  }

  action ignoreParentAt(p: int, sameTime: bool): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "check-parent", not(live(st, x.parent)),
      not(sameTime) or (BOUND_MERGE_PRIORITY and x.ordered and st.lastRequestedAt != 0),
      st' = queueAt(proc(st, p, x.with("parent", 0).with("phase", "ready")), p, sameTime)
    }
  }
  action ignoreParent(p: int): bool = ignoreParentAt(p, false)
  action loseRequest(p: int): bool = all {
    verified(st, p), st.procs.get(p).phase == "waiting",
    st' = st.with("requests", st.requests.set(p, NO_REQUEST))
  }
  action repairRequest(p: int): bool = all {
    st.procs.get(p).ordered, startReady(st.procs.get(p)), not(verified(st, p)),
    st' = queue(st, p)
  }
  action forgeMerge(p: int): bool = all {
    st.procs.get(p).phase == "waiting", verified(st, p), not(st.requests.get(p).merge),
    st' = st.with("requests", st.requests.set(p, st.requests.get(p).with("merge", true)))
  }

  // PIP-039/S21, INV-016: any local process can write a mark naming a waiting request's current ID.
  action forgePassed(p: int): bool = all {
    st.requests.get(p).order != 0,
    st' = publishMarks(st, Set((p, st.requests.get(p))))
  }

  action take(p: int): bool = {
    val x = st.procs.get(p)
    all {
      not(EXPLICIT_GATE), startReady(x), st.dir == "normal", canTake(st, p),
      x.parent == 0 or not(live(st, x.parent)),
      not(present(st, p)),
      st' = takeRecord(st, p, "admitted")
    }
  }

  // PIP-009/S28: a writable folder is preferred. If reads work, still wait for spare capacity.
  action withoutTurn(p: int): bool = {
    val x = st.procs.get(p)
    all {
      startReady(x),
      st.machineLimit == 0,
      not(x.replacing),
      st.dir == "absent" and x.degraded or st.dir == "unreadable" or
        ((st.dir == "readonly" or x.degraded) and holdersFor(st, p) < configuredLimit(st, p)),
      x.parent == 0 or not(live(st, x.parent)),
      st' = proc(dequeue(st, p), p, x.with("phase", "admitted").with("registered", NO_REQUEST))
    }
  }

  action waitForAccess(p: int): bool = {
    val x = st.procs.get(p)
    all {
      startReady(x),
      st.machineLimit > 0,
      Set("readonly", "unreadable").contains(st.dir) or x.degraded,
      x.parent == 0 or not(live(st, x.parent)),
      st' = proc(say(st, "machine-limit-waiting-for-access"), p, x.with("phase", "waiting").with("waited", true))
    }
  }

  pure def launch(s: State, p: int): State = {
    val x = s.procs.get(p)
    val first = x.invocation == "first"
    val updated = proc(s, p, x.with("phase", if (first) "running" else "rerunning"))
    val withStart =
      if (not(first)) say(updated, x.invocation)
      else if (x.turn == 0) say(updated, "fallback-started")
      else if (x.turn != p) say(updated, "nested-started")
      else updated
    if (x.turn == p and x.waited)
      Set("waiter-after-release", "waiter-after-reap", "waiter-after-restore").filter(cause => s.progress.contains((p, cause)))
        .fold(withStart, (acc, cause) => say(acc, cause))
    else withStart
  }

  pure def authorize(s: State, p: int): State = {
    val x = s.procs.get(p)
    val missing = x.turn == p and not(ours(s, p))
    if (missing and CHECK_OWNERSHIP and x.ordered) {
      val replacement = x.with("replacing", true).with("turn", 0).with("degraded", false).with("freshTurn", false)
      if (BOUNDED_REPLACEMENT and x.freshTurn) {
        val rejected = replacement.with("rejectedTurns", x.rejectedTurns + 1)
        if (rejected.rejectedTurns == 3)
          say(dequeue(proc(s, p, rejected.with("phase", "done")), p), "test-turn-could-not-run")
        else proc(s, p, rejected.with("phase", "backoff"))
      } else queue(proc(s, p, replacement.with("phase", "ready")), p)
    } else {
      val authorized = proc(s, p, x.with("phase", "authorized"))
      if (missing and not(CHECK_OWNERSHIP)) say(authorized, "started-without-record") else authorized
    }
  }

  pure def backoffMs(rejectedTurns: int): int = 100 * rejectedTurns
  action endBackoff(p: int, elapsedMs: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "backoff", elapsedMs >= backoffMs(x.rejectedTurns),
      st' = queue(proc(st, p, x.with("phase", "ready")), p)
    }
  }

  // A person can still free an authorized turn before spawn (PIP-009/R3).
  action spawnChecked(p: int): bool = all { st.procs.get(p).phase == "authorized", st' = launch(st, p) }

  pure def prepare(s: State, p: int, invocation: str): State = {
    val previous = s.procs.get(p)
    val x = if (previous.invocation == invocation) previous
      else previous.with("invocation", invocation).with("rejectedTurns", 0).with("freshTurn", false)
    if (needsLoadWait(s, p) and not(x.merge))
      proc(s, p, x.with("phase", if (invocation == "first") "load" else if (invocation == "reran") "rerun-load" else "retry-load"))
    else authorize(proc(s, p, x), p)
  }
  action prepareStart(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "admitted",
      st' = prepare(st, p, x.invocation)
    }
  }

  // PIP-032/R6, WSP-006/R5, PIP-034/R2: retries/reruns keep the first admission; the model
  // chooses one eligible continuation, including a timeout retry after child shutdown.
  action prepareRerun(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "running", x.turn != 0,
      st' = prepare(st, p, "reran")
    }
  }

  // PIP-034/R2: for eligible commands, a verified timeout can retry even after admission without a turn.
  action prepareRetry(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "running",
      st' = prepare(st, p, "timeout-retry")
    }
  }

  // PIP-009/S31, PIP-009/S32: highLoad abstracts a configured, available sample above threshold.
  // The deadline is independent of test execution; only a start or retry action runs the command.
  action setLoad(high: bool): bool = all {
    WAIT_FOR_LOAD, st.highLoad != high, st' = st.with("highLoad", high)
  }
  // False covers a deadline, a ps error, a nonzero exit, or truncated output.
  action processInspection(available: bool): bool = all {
    ORDER_REQUESTS, st.processInspectionAvailable != available, st' = st.with("processInspectionAvailable", available)
  }
  action authorizeAfterLoad(p: int, capped: bool): bool = {
    val x = st.procs.get(p)
    all {
      waitingForLoad(x), capped or not(st.highLoad),
      st' = authorize(st, p)
    }
  }
  action stopLoadWait(p: int): bool = {
    val x = st.procs.get(p)
    all {
      waitingForLoad(x),
      st' = proc(say(st, "interrupted-load-wait"), p, x.with("phase", "finished"))
    }
  }

  // PIP-009/S17, PIP-009/S24: stop the command (including its descendants) before release.
  action finish(p: int): bool = {
    val x = st.procs.get(p)
    all {
      active(x),
      // A test command waits for its nested invocation to finish.
      not(PIDS.exists(q => q != p and alive(st.procs.get(q)) and st.procs.get(q).turn == p
        and st.procs.get(q).phase != "done")),
      st' = proc(st, p, x.with("phase", "finished"))
    }
  }
  action releaseRecord(p: int): bool = {
    val x = st.procs.get(p)
    val mayRelease = x.turn == p and (not(CHECK_OWNERSHIP) or not(x.ordered) or ours(st, p))
    val updated = if (mayRelease) record(st, p, EMPTY) else st
    val phase = if (mayRelease and x.ordered) "release-acquisition" else "done"
    all {
      x.phase == "finished",
      st' = proc(if (x.turn == p) progressForWaiters(updated, "waiter-after-release") else updated, p, x.with("phase", phase))
    }
  }
  action releaseAcquisition(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "release-acquisition",
      val updated = if (not(present(st, p)) and st.acquisitions.get(p) == x.acquisition)
        acquisition(st, p, 0) else st
      st' = proc(updated, p, x.with("phase", "done"))
    }
  }
  action stopWaiter(p: int): bool = {
    val x = st.procs.get(p)
    all {
      Set("waiting", "poll", "gate-wait", "backoff").contains(x.phase),
      st' = proc(dequeue(st, p), p, x.with("phase", "done").with("registered", NO_REQUEST))
    }
  }
  // SIGKILL leaves durable records alone. An orphan test child is outside the live holder bound.
  action crash(p: int): bool = {
    val x = st.procs.get(p)
    all {
      alive(x), x.phase != "done", x.phase != "unrelated",
      st' = proc(st, p, x.with("phase", "dead"))
    }
  }

  // PIP-009/R3, PIP-009/S24: a test command may start a process in a session of its own.
  action detach(p: int): bool = {
    val x = st.procs.get(p)
    all { active(x), not(x.orphan), st' = proc(st, p, x.with("orphan", true)) }
  }
  // The detached process ends by itself, at any time.
  action orphanEnds(p: int): bool = {
    val x = st.procs.get(p)
    all { x.orphan, st' = proc(st, p, x.with("orphan", false)) }
  }
  // PIP-009/R3, PIP-009/S24: SIGINT, SIGTERM and SIGHUP stop the test command and every process it
  // started, then the turn is released. Before TURN_REPAIRS the code signalled the command's process group
  // only, so a process that left the group survived while the turn was freed (T5). With TURN_REPAIRS it
  // stops the tree it walked, including such a process, and waits a bounded time until none of it runs;
  // a process that survives SIGKILL past that bound, or reparents before the walk, is outside the model.
  action interrupt(p: int): bool = {
    val x = st.procs.get(p)
    val leftBehind = x.orphan and not(TURN_REPAIRS)
    all {
      active(x),
      not(PIDS.exists(q => q != p and alive(st.procs.get(q)) and st.procs.get(q).turn == p
        and st.procs.get(q).phase != "done")),
      st' = proc(if (leftBehind) say(st, "interrupted-leaving-descendant") else st, p,
        x.with("phase", "finished").with("orphan", leftBehind))
    }
  }

  action beginRemoval = all {
    st.dir == "normal", not(st.removing),
    st' = st.with("removing", true)
  }
  action unlinkRecord(p: int): bool = {
    val r = st.records.get(p)
    val x = st.procs.get(p)
    val held = x.turn == p and (ownActive(st, p) or waitingForLoad(x) or
      Set("admitted", "authorized", "record-published", "published", "checked", "unlock-own").contains(x.phase))
    val updated = record(st, p, EMPTY)
    val freed = if (held) updated.with("freed", st.freed.union(Set(p))) else updated
    all {
      st.dir == "normal", present(st, p),
      st' = if (st.removing and r.duringRemoval and held and x.waited)
        freed.with("rmRemovedWaiters", st.rmRemovedWaiters.union(Set(p))) else freed
    }
  }
  action changeAcquisition(p: int, id: int): bool = all {
    st.procs.get(p).ordered, ours(st, p),
    st' = acquisition(st, p, id)
  }
  // A different valid record for the same PID may appear while the old acquisition file survives.
  action replaceHeldRecord(p: int): bool = all {
    st.procs.get(p).ordered, ours(st, p),
    st' = record(st, p, st.records.get(p).with("incarnation", 0))
  }
  action removalDeletesAcquisition(p: int): bool = all {
    st.removing, st.acquisitions.get(p) != 0,
    st' = acquisition(st, p, 0)
  }
  action removeFolder = all {
    st.removing, not(st.gate), st.temps == Set(),
    PIDS.forall(p => not(present(st, p)) and st.acquisitions.get(p) == 0 and
      st.candidates.get(p) == "none" and st.displaced.get(p) == -1),
    st' = st.with("dir", "absent").with("removing", false)
  }

  // The concrete gate is the directory .turn-gate. A contender makes a private directory,
  // writes its owner, and renames it over the gate path. A nonempty gate excludes the rename.
  pure def candidate(s: State, p: int, phase: str): State =
    s.with("candidates", s.candidates.set(p, phase))
  pure def gateAt(s: State, existsOnDisk: bool, owner: int): State =
    s.with("gate", existsOnDisk).with("gateOwner", owner).with("emptyGateAged", false).with("gateBeforeBoot", false)
  pure def displacedGate(s: State, p: int, owner: int): State =
    s.with("displaced", s.displaced.set(p, owner))

  action makeCandidate(p: int): bool = {
    val x = st.procs.get(p)
    all {
      startReady(x), not(x.degraded), st.dir == "normal",
      x.phase == "ready" or holdersFor(st, p) < configuredLimit(st, p),
      st.candidates.get(p) == "none",
      st' = proc(candidate(st, p, "empty"), p, x.with("phase", "candidate"))
    }
  }
  action writeOwner(p: int): bool = all {
    st.procs.get(p).phase == "candidate", st.candidates.get(p) == "empty",
    st' = candidate(st, p, "owned")
  }
  action acquireGate(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "candidate", st.candidates.get(p) == "owned", st.gateOwner == 0,
      st' = proc(gateAt(candidate(st, p, "none"), true, p), p, x.with("phase", "critical"))
    }
  }
  action collide(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "candidate", st.candidates.get(p) == "owned", st.gateOwner != 0,
      st' = proc(candidate(st, p, "empty"), p, x.with("phase", "collision"))
    }
  }
  // With TURN_REPAIRS a gate left before the machine started is stale, whichever process its owner number names (T4).
  pure def gateStale(s: State): bool =
    (TURN_REPAIRS and s.gateBeforeBoot) or
      (if (s.gateOwner == 0) s.emptyGateAged else not(alive(s.procs.get(s.gateOwner))))
  action checkGate(p: int): bool = {
    val x = st.procs.get(p)
    val stale = gateStale(st)
    all {
      x.phase == "collision",
      st' = proc(candidate(st, p, "none"), p, x.with("phase", if (stale) "stale-gate" else "gate-wait")
        .with("judged", if (stale and TURN_REPAIRS) st.gateOwner else -1))
    }
  }
  // TURN_REPAIRS (T2): the reclaimer moves the gate only while the gate it judged stale is still in place. The check and
  // the move are two steps, so a live gate can still take its place in between; its holder then finds at checkGateToken
  // that it no longer holds the gate and gives back what it took. The moved gate is removed, never moved back.
  action confirmStaleGate(p: int): bool = {
    val x = st.procs.get(p)
    all {
      TURN_REPAIRS, x.phase == "stale-gate",
      val same = st.gate and st.gateOwner == x.judged
      st' = proc(st, p, if (same) x.with("phase", "reclaim") else x.with("phase", "gate-wait").with("judged", -1))
    }
  }
  action reclaimGate(p: int): bool = {
    val x = st.procs.get(p)
    all {
      TURN_REPAIRS, x.phase == "reclaim",
      val after = if (not(st.gate)) "gate-wait" else if (x.waited) "poll" else "ready"
      st' = proc(if (st.gate) gateAt(st, false, 0) else st, p, x.with("phase", after).with("judged", -1))
    }
  }
  action gatePoll(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "gate-wait",
      st' = proc(st, p, x.with("phase", if (x.waited) "poll" else "ready"))
    }
  }
  action displaceGate(p: int): bool = {
    val x = st.procs.get(p)
    all {
      not(TURN_REPAIRS), x.phase == "stale-gate", st.displaced.get(p) == -1,
      val moved = if (st.gate) displacedGate(gateAt(st, false, 0), p, st.gateOwner) else st
      st' = proc(moved, p, x.with("phase", if (st.gate) "displaced" else "gate-wait"))
    }
  }
  action resolveDisplacedGate(p: int): bool = {
    val x = st.procs.get(p)
    val owner = st.displaced.get(p)
    all {
      x.phase == "displaced", owner >= 0,
      val liveOwner = if (owner == 0) false else alive(st.procs.get(owner))
      val updated =
        if (liveOwner and st.gateOwner != 0) st
        else if (liveOwner) gateAt(displacedGate(st, p, -1), true, owner)
        else displacedGate(st, p, -1)
      st' = proc(updated, p, x.with("phase", "gate-wait"))
    }
  }
  action ageEmptyGate = all {
    st.gate, st.gateOwner == 0, not(st.emptyGateAged),
    st' = st.with("emptyGateAged", true)
  }
  action cleanCandidate(p: int): bool = {
    val c = st.candidates.get(p)
    all {
      not(alive(st.procs.get(p))), c != "none",
      st' = candidate(st, p, if (c == "owned") "empty" else "none")
    }
  }
  action cleanDisplaced(p: int): bool = all {
    st.displaced.get(p) >= 0, st.procs.get(p).phase != "displaced",
    st' = displacedGate(st, p, -1)
  }

  pure def inGate(x: Proc): bool =
    Set("critical", "slot", "temp", "record-published", "published", "checked", "full").contains(x.phase)
  action countSlots(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "critical", st.dir == "normal",
      PIDS.forall(q => not(present(st, q)) or live(st, q)),
      val cleaned = if (BOUND_MERGE_PRIORITY and x.ordered) cleanStaleMarks(st) else st
      val read = if (BOUND_MERGE_PRIORITY and x.ordered and cleaned.processInspectionAvailable)
        reapDeadRequests(cleaned) else cleaned
      val admitted = canTake(read, p)
      val predecessor = PIDS.exists(q => q != p and eligible(read, q) and ahead(read, q, p))
      val passing = if (admitted) passedBy(read, p) else Set()
      val requiredMarks = if (BOUND_MERGE_PRIORITY and admitted) marksRequiredBy(read, p) else Set()
      val result = proc(read, p, x.with("phase", if (admitted) "slot" else "full")
        .with("passing", passing).with("requiredMarks", requiredMarks))
      val checked0 = if (x.ordered and admitted and (predecessor or not(eligible(read, p))))
        say(result, "admitted-out-of-order") else result
      val checked = if (BOUND_MERGE_PRIORITY) checked0 else recordPasses(checked0, passing)
      st' = if (x.ordered and not(st.processInspectionAvailable) and inspectionNeeded(st, p) and
        holdersFor(st, p) < configuredLimit(st, p))
        say(checked, if (admitted) "admitted-without-inspection" else "waited-for-process-inspection")
      else if (x.ordered and not(admitted) and eligible(st, p) and liveCount(st) == 0 and
        PIDS.exists(q => q != p and eligible(st, q) and st.requests.get(q).merge and not(x.merge) and earlierRequest(st, p, q)))
        say(checked, "earlier-stage-yielded") else checked
    }
  }
  action writeTemporaryRecord(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "slot", st.dir == "normal",
      st' = proc(st.with("temps", st.temps.union(Set(p))), p, x.with("phase", "temp"))
    }
  }
  action publishRecord(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "temp", st.temps.contains(p), st.dir == "normal",
      val phase = if (x.ordered) "record-published" else "published"
      val base = st.with("temps", st.temps.exclude(Set(p)))
      st' = publishTurn(if (TURN_REPAIRS) base else noteTurnAdmission(base, p), p, phase)
    }
  }
  pure def noteTurnAdmission(s: State, p: int): State = {
    val x = s.procs.get(p)
    val admitted = if (not(x.merge) and marked(s, p) and
      PIDS.exists(q => q != p and verified(s, q) and s.requests.get(q).merge and earlierRequest(s, p, q)))
      say(s, "passed-run-before-later-merge") else s
    if (x.merge and s.seen.contains("earlier-stage-yielded") and
      PIDS.exists(q => q != p and verified(s, q) and not(s.requests.get(q).merge) and earlierRequest(s, q, p)))
      say(admitted, "later-merge-took-turn") else admitted
  }
  action publishAcquisition(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "record-published",
      val published = if (st.dir == "normal") acquisition(st, p, x.acquisition) else st
      st' = proc(published, p, x.with("phase", "published"))
    }
  }
  // TURN_REPAIRS (T2): after publishing, the holder looks for its own token in the gate. Still there: the request leaves
  // the queue and the turn is kept. Gone (a reclaimer or a person moved the gate): it gives back the turn it can prove it
  // owns, keeps its request and waits again. The two removals are one step here.
  action checkGateToken(p: int): bool = {
    val x = st.procs.get(p)
    all {
      TURN_REPAIRS, x.phase == "published",
      st' = if (st.gateOwner == p) {
        val marked = if (BOUND_MERGE_PRIORITY) recordPasses(publishMarks(st, x.requiredMarks), x.passing) else st
        val kept = dequeue(noteTurnAdmission(marked, p), p)
        proc(kept, p, kept.procs.get(p).with("phase", "checked").with("replacing", false)
          .with("freshTurn", BOUNDED_REPLACEMENT and x.ordered).with("passing", Set()).with("requiredMarks", Set()))
      } else {
        val given = if (ours(st, p)) acquisition(record(st, p, EMPTY), p, 0) else st
        proc(given, p, x.with("phase", "waiting").with("waited", true).with("turn", 0).with("restored", false)
          .with("passing", Set()).with("requiredMarks", Set()))
      }
    }
  }
  // PIP-039/S23: only the prefix before the failed mark can remain. Rank the
  // candidates by the request order captured when the merge checked admission.
  action failPassedMark(p: int, failedPid: int, releaseFailure: str): bool = {
    val x = st.procs.get(p)
    val required = x.requiredMarks
    all {
      BOUND_MERGE_PRIORITY, x.phase == "published", st.gateOwner == p,
      required.exists(entry => entry._1 == failedPid),
      releaseFailure == "none" or ours(st, p),
      val prefix = required.filter(entry => required.exists(failed =>
        failed._1 == failedPid and earlier(entry._1, entry._2, failed._1, failed._2)))
      val published = say(publishMarks(st, prefix), "mark-access-wait")
      val withoutRecord = if (ours(st, p) and releaseFailure != "record") record(published, p, EMPTY) else published
      val deferred = x.with("turn", 0).with("passing", Set()).with("requiredMarks", Set())
      st' = if (releaseFailure == "none") {
        val released = if (ours(st, p)) acquisition(withoutRecord, p, 0) else withoutRecord
        proc(released, p, deferred.with("phase", "full"))
      } else proc(gateAt(withoutRecord, false, 0), p, deferred.with("phase", "mark-release").with("waited", true))
    }
  }
  // Each poll retries the release. The provisional files may disappear or be
  // replaced between polls. Only files still belonging to this attempt can be released.
  action retryMarkRelease(p: int, succeeds: bool): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "mark-release",
      val withoutRecord = if (ours(st, p)) record(st, p, EMPTY) else st
      val released = if (not(present(withoutRecord, p)) and st.acquisitions.get(p) == x.acquisition)
        acquisition(withoutRecord, p, 0) else withoutRecord
      st' = if (succeeds) proc(released, p, x.with("phase", "poll")) else st
    }
  }
  action unlockOwner(p: int): bool = {
    val x = st.procs.get(p)
    val kept = if (TURN_REPAIRS) "checked" else "published"
    all {
      x.phase == kept or x.phase == "full",
      val updated = if (st.gateOwner == p) gateAt(st, true, 0) else st
      st' = proc(updated, p, x.with("phase", if (x.phase == kept) "unlock-own" else "unlock-full")
        .with("removesGate", st.gateOwner == p))
    }
  }
  action unlockFolder(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "unlock-own" or x.phase == "unlock-full",
      val updated = if (x.removesGate and st.gateOwner == 0) gateAt(st, false, 0) else st
      val unlocked = x.with("removesGate", false).with("restored", false)
      st' = proc(updated, p, if (x.phase == "unlock-own") unlocked.with("phase", "admitted")
        else unlocked.with("phase", "waiting").with("waited", true))
    }
  }
  // PIP-009/R3, S25: a run that finds the folder gone makes it again once before deciding anything. Before TURN_REPAIRS
  // an ENOENT during record publication reached the turnless fallback first (T3). A temporary record removed while the
  // folder is still there is not a folder found gone, and still falls back.
  action acquisitionError(p: int): bool = {
    val x = st.procs.get(p)
    val gone = st.dir == "absent"
    all {
      (Set("critical", "slot", "temp").contains(x.phase) and gone) or
        (x.phase == "temp" and not(st.temps.contains(p))),
      val updated = if (st.gateOwner == p) gateAt(st, false, 0) else st
      st' = if (TURN_REPAIRS and gone and not(x.restored))
        proc(updated.with("dir", "normal"), p, x.with("phase", "ready").with("degraded", false).with("restored", true))
      else {
        val degraded = not(x.replacing)
        val noted = if (degraded and gone and not(x.restored)) say(updated, "fallback-after-removal") else updated
        proc(noted, p, x.with("phase", "ready").with("degraded", degraded).with("restored", false))
      }
    }
  }
  action removalDeletesGateOwner = all {
    st.removing, st.gateOwner != 0,
    st' = gateAt(st, true, 0)
  }
  action removalDeletesGate = all {
    st.removing, st.gate, st.gateOwner == 0,
    st' = gateAt(st, false, 0)
  }
  action removalDeletesCandidate(p: int): bool = {
    val c = st.candidates.get(p)
    all {
      st.removing, c != "none",
      st' = candidate(st, p, if (c == "owned") "empty" else "none")
    }
  }
  action removalDeletesTemp(p: int): bool = all {
    st.removing, st.temps.contains(p),
    st' = st.with("temps", st.temps.exclude(Set(p)))
  }
  action retryCandidate(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "candidate", st.candidates.get(p) == "none",
      st' = proc(st, p, x.with("phase", if (x.waited) "poll" else "ready"))
    }
  }

  action concrete(p: int): bool = any {
    makeCandidate(p), writeOwner(p), acquireGate(p), collide(p), checkGate(p), gatePoll(p),
    displaceGate(p), resolveDisplacedGate(p), confirmStaleGate(p), reclaimGate(p), ageEmptyGate, cleanCandidate(p), cleanDisplaced(p),
    countSlots(p), writeTemporaryRecord(p), publishRecord(p), publishAcquisition(p), checkGateToken(p), unlockOwner(p), unlockFolder(p),
    acquisitionError(p), removalDeletesGateOwner, removalDeletesGate, removalDeletesCandidate(p),
    removalDeletesTemp(p), retryCandidate(p)
  }

  action step = {
    nondet p = PIDS.oneOf()
    nondet q = PIDS.oneOf()
    any {
      request(p, 0), requestMerge(p), requestLegacy(p), all { ownActive(st, q), request(p, q) },
      restoreFolder(p), reapAcquisition(p, q), reap(p, q), waitForTurn(p), poll(p), loseRequest(p), repairRequest(p), forgeMerge(p),
      forgePassed(p), nest(p), ignoreParent(p), ignoreParentAt(p, true), take(p), withoutTurn(p), waitForAccess(p),
      all { EXPLICIT_GATE, concrete(p) },
      failPassedMark(p, q, "none"), failPassedMark(p, q, "record"), failPassedMark(p, q, "acquisition"),
      retryMarkRelease(p, true), retryMarkRelease(p, false),
      prepareStart(p), prepareRerun(p), prepareRetry(p), spawnChecked(p), finish(p), releaseRecord(p), releaseAcquisition(p), stopWaiter(p),
      endBackoff(p, backoffMs(st.procs.get(p).rejectedTurns)),
      processInspection(false), processInspection(true),
      setLoad(true), setLoad(false), authorizeAfterLoad(p, true), authorizeAfterLoad(p, false), stopLoadWait(p),
      detach(p), orphanEnds(p), interrupt(p), crash(p), reusePid(p),
      beginRemoval, unlinkRecord(p), removalDeletesAcquisition(p), replaceHeldRecord(p),
      changeAcquisition(p, 0), changeAcquisition(p, -1), removeFolder, st' = st
    }
  }

  // PIP-009/R3: "removing the file frees the turn", also for a run that already holds it, and
  // "(a person removed it, which frees every turn)". So a run whose record a person removed no
  // longer holds a turn, and another run may take it: that is not a violation. The invariants
  // below count the test commands of runs that still hold their turn, and the records,
  // against the effective limit stored in st.limit.
  val activeTurnRuns = PIDS.filter(p => ownActive(st, p)).size()
  val inv_capacity = PIDS.filter(p => ownActive(st, p) and not(st.freed.contains(p))).size() <= st.limit
  // A holder that has published but not yet seen its gate token (TURN_REPAIRS) may give its record back at that check,
  // so only records that passed it count: two such records can be visible together for that moment, and neither run
  // starts a test command before its check.
  val inv_recordCapacity = PIDS.filter(p => ours(st, p) and
    not(TURN_REPAIRS and Set("record-published", "published").contains(st.procs.get(p).phase))).size() <= st.limit
  // The witness fixes one machine policy for the participating current callers.
  val inv_machineRecordCapacity = st.machineLimit > 0 implies PIDS.filter(p => ours(st, p)).size() <= st.machineLimit
  val inv_machineLimitRequiresTurn = st.machineLimit > 0 implies
    PIDS.forall(p => active(st.procs.get(p)) implies st.procs.get(p).turn != 0)
  val inv_noRecordWithoutFolder = st.dir == "absent" implies PIDS.forall(p => not(present(st, p)))
  val inv_noAcquisitionWithoutFolder = st.dir == "absent" implies PIDS.forall(p => st.acquisitions.get(p) == 0)
  val inv_startHasRecord = not(st.seen.contains("started-without-record"))
  val inv_orderedAdmission = not(st.seen.contains("admitted-out-of-order"))
  val inv_noLeakedRecord = PIDS.forall(p => st.procs.get(p).phase == "done" implies not(ours(st, p)))
  val inv_noOwnRecordWhenWaiting = PIDS.forall(p => {
    val x = st.procs.get(p)
    (x.phase == "waiting" or x.phase == "poll") implies not(ours(st, p))
  })
  val inv_nestedDoesNotPublish = PIDS.forall(p => {
    val x = st.procs.get(p)
    (active(x) and x.turn != 0 and x.turn != p) implies not(ours(st, p))
  })
  val inv_loadWaitUsesOwnTurn = PIDS.forall(p => waitingForLoad(st.procs.get(p)) implies st.procs.get(p).turn == p)
  val inv_interruptStopsDescendants = not(st.seen.contains("interrupted-leaving-descendant"))
  val inv_restoreBeforeFallback = not(st.seen.contains("fallback-after-removal"))
  val inv_prebootGateCanBeReaped = not(st.gateBeforeBoot) or gateStale(st)
  val inv_boundedRejections = PIDS.forall(p => {
    val x = st.procs.get(p)
    x.rejectedTurns <= 3 and
      (x.rejectedTurns == 3 implies (x.phase == "done" and x.turn == 0 and st.requests.get(p) == NO_REQUEST)) and
      (x.phase == "backoff" implies (1.to(2).contains(x.rejectedTurns) and st.requests.get(p) == NO_REQUEST))
  })
  val inv_noAdmissionAfterInspectionTimeout = not(st.seen.contains("admitted-without-inspection"))
  // PIP-039/R3: no merge is admitted ahead of an eligible request that a merge has already passed.
  val inv_mergePassesOnce = not(st.seen.contains("request-passed-twice"))

  // Reachability witnesses are expressed as negated predicates, as in concurrency.qnt.
  // A directed schedule for the progress witnesses. It starts with the same initial states
  // as step, then advances the two participants independently across durable writes.
  action stepProgress = {
    nondet p = Set(1, 2).oneOf()
    any {
      finish(1), releaseRecord(1), releaseAcquisition(1), crash(1), beginRemoval, unlinkRecord(1), removalDeletesAcquisition(1), removeFolder,
      poll(2), restoreFolder(2), makeCandidate(p), writeOwner(p), acquireGate(p), reapAcquisition(2, 1), reap(2, 1),
      countSlots(p), writeTemporaryRecord(p), publishRecord(p), publishAcquisition(p), checkGateToken(p), unlockOwner(p), unlockFolder(p),
      prepareStart(p), spawnChecked(p), st' = st
    }
  }

  // The reap witness needs the holder to die before it finishes, so this profile leaves out
  // the holder's clean end and the person's removal.
  action stepReap = {
    any {
      crash(1), poll(2), makeCandidate(2), writeOwner(2), acquireGate(2), reapAcquisition(2, 1), reap(2, 1),
      countSlots(2), writeTemporaryRecord(2), publishRecord(2), publishAcquisition(2), checkGateToken(2), unlockOwner(2), unlockFolder(2),
      prepareStart(2), spawnChecked(2), st' = st
    }
  }

  action stepLoad = {
    nondet p = PIDS.oneOf()
    any {
      setLoad(true), setLoad(false), prepareStart(p), prepareRetry(p), spawnChecked(p), authorizeAfterLoad(p, true),
      stopLoadWait(p), releaseRecord(p), releaseAcquisition(p),
      st' = st
    }
  }

  // Keep the participants independent, and let the earlier stage make its attempt before the merge.
  action stepPriority = {
    nondet p = Set(2, 3).oneOf()
    any {
      finish(1), releaseRecord(1), releaseAcquisition(1), poll(2), all { st.seen.contains("earlier-stage-yielded"), poll(3) },
      makeCandidate(p), writeOwner(p), acquireGate(p), countSlots(p), writeTemporaryRecord(p), publishRecord(p), publishAcquisition(p), checkGateToken(p),
      unlockOwner(p), unlockFolder(p), st' = st
    }
  }

  // Focus the machine-limit profile on admission and restored access.
  action stepMachine = {
    nondet p = PIDS.oneOf()
    any {
      request(p, 0), ignoreParent(p), waitForAccess(p), poll(p), restoreFolder(p),
      makeCandidate(p), writeOwner(p), acquireGate(p), countSlots(p), writeTemporaryRecord(p),
      publishRecord(p), publishAcquisition(p), checkGateToken(p), unlockOwner(p), unlockFolder(p),
      prepareStart(p), spawnChecked(p), finish(p), releaseRecord(p), releaseAcquisition(p), st' = st
    }
  }

  val w_waiterAfterRelease = not(st.seen.contains("waiter-after-release"))
  val w_waiterAfterReap = not(st.seen.contains("waiter-after-reap"))
  val w_waiterAfterRestore = not(st.seen.contains("waiter-after-restore"))
  val w_loadWaitHoldsTurn = not(PIDS.exists(p => waitingForLoad(st.procs.get(p)) and ours(st, p)))
  val w_interruptedLoadWait = not(st.seen.contains("interrupted-load-wait"))
  val w_laterMergeTakesReleasedTurn = not(st.seen.contains("later-merge-took-turn"))
  // PIP-039/S20: progress for a waiting stage run while merges keep arriving.
  val w_passedRunBeforeLaterMerge = not(st.seen.contains("passed-run-before-later-merge"))
  val w_turnRejectionExhausted = not(st.seen.contains("test-turn-could-not-run"))
  val w_inspectionTimeoutWaits = not(st.seen.contains("waited-for-process-inspection"))
  val w_machineLimitWaits = not(PIDS.exists(p => {
    val x = st.procs.get(p)
    st.machineLimit > 0 and x.phase == "waiting" and
      verified(st, p) and x.registered.limit == st.machineLimit and liveCount(st) == st.machineLimit
  }))
  val w_machineLimitWaitsForAccess = not(st.seen.contains("machine-limit-waiting-for-access"))
  val w_reapPreboot = not(st.seen.contains("reaped-preboot"))
  val w_reapMalformed = not(st.seen.contains("reaped-malformed"))
  val w_reusedPidWaits = not(PIDS.exists(p => live(st, p) and not(ours(st, p))) and
    PIDS.exists(p => st.procs.get(p).phase == "waiting"))
  val w_nestedStarts = not(st.seen.contains("nested-started"))
  val w_fallbackStarts = not(st.seen.contains("fallback-started"))
  val w_rerun = not(st.seen.contains("reran"))
  val w_rmDeletesNewWaiter = not(st.rmRemovedWaiters.exists(p => ownActive(st, p)) and activeTurnRuns > st.limit)
  val w_ownRecordReplaced = not(st.seen.contains("replaced-own-record"))

  // Composite steps for the scripted runs.
  action setup(limit: int, seed: str): bool = st' = initial(limit, seed, "normal", false)
  action arrive(p: int): bool = request(p, 0).then(ignoreParent(p))
  action arriveMerge(p: int): bool = requestMerge(p).then(ignoreParent(p))
  action arriveLegacy(p: int): bool = requestLegacy(p).then(ignoreParent(p))
  // Scripted runs only: a finished process slot starts a new run (merges keep arriving).
  action retire(p: int): bool = all { st.procs.get(p).phase == "done", st' = proc(st, p, st.procs.get(p).with("phase", "idle")) }
  action spawnIfAuthorized(p: int): bool = if (st.procs.get(p).phase == "authorized") spawnChecked(p) else st' = st
  action elapseBackoff(p: int): bool =
    if (st.procs.get(p).phase == "backoff") endBackoff(p, backoffMs(st.procs.get(p).rejectedTurns)) else st' = st
  action start(p: int): bool = prepareStart(p).then(spawnIfAuthorized(p)).then(elapseBackoff(p))
  action rerun(p: int): bool = prepareRerun(p).then(spawnIfAuthorized(p))
  action timeoutRetry(p: int): bool = prepareRetry(p).then(spawnIfAuthorized(p))
  action finishLoadWait(p: int, capped: bool): bool = authorizeAfterLoad(p, capped).then(spawnIfAuthorized(p)).then(elapseBackoff(p))
  action enterGate(p: int): bool = makeCandidate(p).then(writeOwner(p)).then(acquireGate(p))
  action publish(p: int): bool = writeTemporaryRecord(p).then(publishRecord(p))
    .then(if (st.procs.get(p).ordered) publishAcquisition(p) else st' = st)
    .then(if (TURN_REPAIRS) checkGateToken(p) else st' = st)
  action release(p: int): bool = releaseRecord(p)
    .then(if (st.procs.get(p).phase == "release-acquisition") releaseAcquisition(p) else st' = st)
  action unlock(p: int): bool = unlockOwner(p).then(unlockFolder(p))
  action admit(p: int): bool = enterGate(p).then(countSlots(p)).then(publish(p)).then(unlock(p))
  action waitBehindHolder(p: int): bool = arrive(p).then(enterGate(p)).then(countSlots(p)).then(unlock(p))
  action waitLegacy(p: int): bool = arriveLegacy(p).then(enterGate(p)).then(countSlots(p)).then(unlock(p))
  action enterCollision(p: int): bool = makeCandidate(p).then(writeOwner(p)).then(collide(p))
}

module blind { import turnProtocol(EXPLICIT_GATE = false, WAIT_FOR_LOAD = true, ORDER_REQUESTS = false, CHECK_OWNERSHIP = false, BOUNDED_REPLACEMENT = false, TURN_REPAIRS = false, REPLACE_OWN_RECORD = false, BOUND_MERGE_PRIORITY = false).* }
module code_now { import turnProtocol(EXPLICIT_GATE = true, WAIT_FOR_LOAD = true, ORDER_REQUESTS = true, CHECK_OWNERSHIP = true, BOUNDED_REPLACEMENT = true, TURN_REPAIRS = true, REPLACE_OWN_RECORD = true, BOUND_MERGE_PRIORITY = true).* }
module prefix_prop148 { import turnProtocol(EXPLICIT_GATE = true, WAIT_FOR_LOAD = false, ORDER_REQUESTS = false, CHECK_OWNERSHIP = false, BOUNDED_REPLACEMENT = false, TURN_REPAIRS = false, REPLACE_OWN_RECORD = false, BOUND_MERGE_PRIORITY = false).* }
module prefix_prop287 { import turnProtocol(EXPLICIT_GATE = true, WAIT_FOR_LOAD = true, ORDER_REQUESTS = true, CHECK_OWNERSHIP = true, BOUNDED_REPLACEMENT = true, TURN_REPAIRS = true, REPLACE_OWN_RECORD = true, BOUND_MERGE_PRIORITY = false).* }
module prefix_prop230 { import turnProtocol(EXPLICIT_GATE = true, WAIT_FOR_LOAD = true, ORDER_REQUESTS = false, CHECK_OWNERSHIP = false, BOUNDED_REPLACEMENT = false, TURN_REPAIRS = false, REPLACE_OWN_RECORD = false, BOUND_MERGE_PRIORITY = false).* }

module turns {
  import turnProtocol(EXPLICIT_GATE = true, WAIT_FOR_LOAD = true, ORDER_REQUESTS = true, CHECK_OWNERSHIP = true, BOUNDED_REPLACEMENT = true, TURN_REPAIRS = true, REPLACE_OWN_RECORD = true, BOUND_MERGE_PRIORITY = true).*

  // PIP-039/S13: no new request until the backoff has elapsed, and no fourth admission.
  run repeatedRejectionTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(unlinkRecord(1)).then(prepareStart(1))
    .then(all {
      st.procs.get(1).phase == "backoff", st.requests.get(1) == NO_REQUEST,
      backoffMs(st.procs.get(1).rejectedTurns) == 100, st' = st
    })
    .then(endBackoff(1, 100)).then(admit(1)).then(unlinkRecord(1)).then(prepareStart(1))
    .then(all { st.procs.get(1).phase == "backoff", backoffMs(st.procs.get(1).rejectedTurns) == 200, st' = st })
    .then(endBackoff(1, 200)).then(admit(1)).then(unlinkRecord(1)).then(prepareStart(1))
    .then(all { not(w_turnRejectionExhausted), inv_boundedRejections, st.lastRequest == 3, st' = st })

  // PIP-039/S14: a failed inspection preserves the original request and requires a fresh check.
  run inspectionTimeoutTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2)).then(waitBehindHolder(3))
    .then(finish(1)).then(release(1)).then(processInspection(false))
    .then(poll(3)).then(enterGate(3)).then(countSlots(3)).then(unlock(3))
    .then(all {
      not(w_inspectionTimeoutWaits), inv_noAdmissionAfterInspectionTimeout,
      verified(st, 3), st.requests.get(3).order == 3, not(present(st, 3)), st' = st
    })
    .then(processInspection(true)).then(poll(3)).then(enterGate(3)).then(countSlots(3)).then(unlock(3))
    .then(poll(2)).then(admit(2)).then(start(2))
    .then(all { ownActive(st, 2), not(present(st, 3)), st' = st })

  run waiterAfterReleaseTest = setup(1, "none")
    .then(arriveLegacy(1)).then(admit(1)).then(start(1)).then(waitLegacy(2))
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 8), st' = st })
    .then(rerun(1)).then(finish(1)).then(release(1))
    .then(poll(2)).then(admit(2)).then(start(2))
    .then(all { not(w_waiterAfterRelease), inv_capacity, inv_startHasRecord, inv_noLeakedRecord, st' = st })

  run waiterAfterReapTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2))
    .then(crash(1)).then(poll(2)).then(enterGate(2)).then(reapAcquisition(2, 1))
    .then(all { present(st, 1), st.acquisitions.get(1) == 0, st' = st })
    .then(reap(2, 1))
    .then(countSlots(2)).then(publish(2)).then(unlock(2)).then(start(2))
    .then(all { not(w_waiterAfterReap), inv_capacity, not(present(st, 1)), st' = st })

  run waiterAfterRestoreTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2))
    .then(finish(1)).then(beginRemoval).then(unlinkRecord(1)).then(removalDeletesAcquisition(1)).then(removeFolder)
    .then(poll(2)).then(restoreFolder(2)).then(admit(2)).then(start(2))
    .then(all { not(w_waiterAfterRestore), ours(st, 2), inv_capacity, st' = st })

  run staleRecordsAndPidReuseTest = setup(1, "preboot")
    .then(arrive(2)).then(enterGate(2)).then(reap(2, 1))
    .then(countSlots(2)).then(publish(2)).then(unlock(2)).then(start(2))
    .then(crash(2)).then(reusePid(2)).then(waitBehindHolder(3))
    .then(all { not(w_reapPreboot), not(w_reusedPidWaits), not(ours(st, 2)), st' = st })
    .then(unlinkRecord(2)).then(poll(3)).then(admit(3)).then(start(3))
    .then(all { ours(st, 3), inv_capacity, st' = st })

  run nestedRerunTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1))
    .then(setLoad(true))
    .then(request(2, 1)).then(nest(2)).then(start(2)).then(rerun(2)).then(finish(2)).then(release(2))
    .then(all { not(w_nestedStarts), not(w_rerun), ours(st, 1), not(present(st, 2)), st' = st })

  run loadWaitInterruptTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(setLoad(true)).then(start(1)).then(waitBehindHolder(2))
    .then(all { not(w_loadWaitHoldsTurn), not(active(st.procs.get(1))), st' = st })
    .then(stopLoadWait(1)).then(release(1))
    .then(poll(2)).then(admit(2)).then(setLoad(false)).then(start(2))
    .then(all { not(w_interruptedLoadWait), not(w_waiterAfterRelease), inv_noLeakedRecord, st' = st })

  run retryWaitsForLoadAgainTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(setLoad(true)).then(start(1))
    .then(setLoad(false)).then(finishLoadWait(1, false)).then(setLoad(true)).then(timeoutRetry(1))
    .then(all { st.procs.get(1).phase == "retry-load", not(w_loadWaitHoldsTurn), st' = st })
    .then(finishLoadWait(1, true))
    .then(all { st.procs.get(1).phase == "rerunning", st.seen.contains("timeout-retry"), ours(st, 1), st' = st })

  run limitTwoAndStopWaiterTest = setup(2, "none")
    .then(arrive(1)).then(admit(1)).then(start(1))
    .then(arrive(2)).then(admit(2)).then(start(2)).then(waitBehindHolder(3)).then(stopWaiter(3))
    .then(all { ownActive(st, 1), ownActive(st, 2), inv_capacity, not(present(st, 3)), st' = st })

  run newWaiterRecordDeletedTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2)).then(waitBehindHolder(3))
    .then(beginRemoval).then(unlinkRecord(1)).then(finish(1))
    .then(poll(2)).then(admit(2)).then(start(2)).then(unlinkRecord(2))
    .then(removalDeletesAcquisition(1)).then(removalDeletesAcquisition(2)).then(removeFolder)
    .then(poll(3)).then(restoreFolder(3)).then(admit(3)).then(start(3))
    .then(all { not(w_rmDeletesNewWaiter), inv_capacity, activeTurnRuns == 2, ours(st, 3), st' = st })

  run interruptWithoutDescendantTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(detach(1)).then(orphanEnds(1))
    .then(interrupt(1)).then(release(1))
    .then(all { inv_interruptStopsDescendants, not(present(st, 1)), st' = st })

  run malformedRecordReapedTest = setup(1, "malformed")
    .then(arrive(2)).then(enterGate(2)).then(reap(2, 1))
    .then(countSlots(2)).then(publish(2)).then(unlock(2)).then(start(2))
    .then(all { not(w_reapMalformed), ours(st, 2), not(present(st, 1)), inv_capacity, st' = st })

  // PIP-009/R5: standalone runs can have different checkout limits even in the same repository.
  // A standalone run with limit 2 takes a turn alongside a holder whose own limit was 1.
  run mixedCheckoutLimitsTest = (st' = initial(1, "none", "normal", false)
    .with("overrides", PIDS.mapBy(p => if (p == 2) 2 else 0)))
    .then(arrive(1)).then(admit(1)).then(start(1))
    .then(arrive(2)).then(admit(2)).then(start(2))
    .then(all { not(inv_capacity), activeTurnRuns == 2, ours(st, 1), ours(st, 2), st' = st })

  // PIP-046/S5: both stage callers supply the base limit of 1, even if a ticket edit says 2.
  run stagesShareBaseLimitTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2))
    .then(all { st.procs.get(2).phase == "waiting", ownActive(st, 1), not(present(st, 2)), st' = st })
    .then(finish(1)).then(release(1)).then(poll(2)).then(admit(2)).then(start(2))
    .then(all { ownActive(st, 2), not(present(st, 1)), inv_capacity, st' = st })

  run missingRecordAtStartTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(beginRemoval)
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 10), st' = st })
    .then(unlinkRecord(1))
    .then(all { st.acquisitions.get(1) == 1, liveCount(st) == 0, st' = st })
    .then(removalDeletesAcquisition(1)).then(removeFolder)
    .then(start(1)).then(all { inv_startHasRecord, verified(st, 1), st.procs.get(1).replacing, st' = st })
    .then(restoreFolder(1)).then(admit(1)).then(start(1))
    .then(all { ownActive(st, 1), ours(st, 1), st.procs.get(1).acquisition == 2, st' = st })

  // PIP-039/S12: the legacy waiter sees the current holder on each poll.
  run pinnedWaitsForCurrentHolderTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(waitLegacy(2))
    .then(poll(2)).then(waitForTurn(2))
    .then(all {
      ownActive(st, 1), live(st, 1), st.acquisitions.get(1) == 1,
      st.procs.get(2).phase == "waiting", st' = st
    })
    .then(finish(1)).then(release(1))
    .then(all { not(present(st, 1)), st.acquisitions.get(1) == 0, st' = st })
    .then(poll(2)).then(admit(2)).then(start(2))
    .then(all { ownActive(st, 2), ours(st, 2), st.acquisitions.get(2) == 0, st' = st })

  run crashBeforePublishingAcquisitionTest = setup(1, "none")
    .then(arrive(1)).then(enterGate(1)).then(countSlots(1)).then(writeTemporaryRecord(1)).then(publishRecord(1))
    .then(all { liveCount(st) == 1, not(ours(st, 1)), st.acquisitions.get(1) == 0, st' = st })
    .then(crash(1))
    .then(arriveLegacy(2)).then(enterCollision(2)).then(checkGate(2))
    .then(confirmStaleGate(2)).then(reclaimGate(2))
    .then(enterGate(2)).then(reap(2, 1)).then(countSlots(2)).then(publish(2)).then(unlock(2)).then(start(2))
    .then(all { ownActive(st, 2), not(present(st, 1)), st.acquisitions.get(1) == 0, st' = st })

  run crashAfterReleasingRecordTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2))
    .then(finish(1)).then(releaseRecord(1)).then(crash(1))
    .then(all { not(present(st, 1)), st.acquisitions.get(1) == 1, liveCount(st) == 0, st' = st })
    .then(poll(2)).then(admit(2)).then(start(2))
    .then(all { ownActive(st, 2), ours(st, 2), st.acquisitions.get(1) == 1, st' = st })

  // PIP-039/S7: the record stays and counts while the run waits, even when the record and ID no longer match; the run's own
  // replacement turn then replaces it (PIP-039/R1, PROP-285).
  action lostOwnership(replace: bool, id: int): bool = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(setLoad(true)).then(start(1))
    .then(if (replace) replaceHeldRecord(1) else changeAcquisition(1, id))
    .then(setLoad(false)).then(finishLoadWait(1, false))
    .then(all { live(st, 1), not(ours(st, 1)), verified(st, 1), st.procs.get(1).replacing, liveCount(st) == 1, canTake(st, 1), st' = st })
    .then(admit(1)).then(start(1))
    .then(all { ownActive(st, 1), ours(st, 1), st.acquisitions.get(1) == 2, not(w_ownRecordReplaced), st' = st })

  run missingAcquisitionCannotAuthorizeTest = lostOwnership(false, 0)
  run changedAcquisitionCannotAuthorizeTest = lostOwnership(false, -1)
  run abandonedAcquisitionCannotAuthorizeTest = lostOwnership(true, 0)

  run laterMergeTakesReleasedTurnTest = setup(1, "none")
    .then(arriveLegacy(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2))
    .then(arriveMerge(3)).then(enterGate(3)).then(countSlots(3)).then(unlock(3))
    .then(all { st == priorityPrefix(initial(1, "none", "normal", false)), st' = st })
    .then(finish(1)).then(release(1))
    .then(poll(2)).then(enterGate(2)).then(countSlots(2)).then(unlock(2))
    .then(all { liveCount(st) == 0, verified(st, 2), verified(st, 3), st' = st })
    .then(poll(3)).then(admit(3)).then(start(3))
    .then(all { not(w_laterMergeTakesReleasedTurn), inv_orderedAdmission, st' = st })

  action samePriorityFirstCome(merge: bool): bool = setup(1, "none")
    .then(arriveLegacy(1)).then(admit(1)).then(start(1))
    .then(requestWith(3, 0, true, merge)).then(ignoreParent(3)).then(enterGate(3)).then(countSlots(3)).then(unlock(3))
    .then(requestWith(2, 0, true, merge)).then(ignoreParent(2)).then(enterGate(2)).then(countSlots(2)).then(unlock(2))
    .then(finish(1)).then(release(1))
    .then(poll(2)).then(enterGate(2)).then(countSlots(2)).then(unlock(2))
    .then(all { liveCount(st) == 0, st.procs.get(2).phase == "waiting", st' = st })
    .then(poll(3)).then(admit(3)).then(start(3)).then(finish(3)).then(release(3))
    .then(poll(2)).then(admit(2)).then(start(2))
    .then(all { ownActive(st, 2), inv_orderedAdmission, st' = st })

  run stageRequestsFirstComeTest = samePriorityFirstCome(false)
  run mergeRequestsFirstComeTest = samePriorityFirstCome(true)

  // PIP-039/S20, R3: merge 3 passes stage 2 once; the next merge, from the recycled slot 1, asks while 3 runs and
  // waits behind the passed stage even when it polls first. Without the bound the stage is passed again.
  run passedStageBeforeNextMergeTest = setup(1, "none")
    .then(arriveMerge(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2))
    .then(arriveMerge(3)).then(enterGate(3)).then(countSlots(3)).then(unlock(3))
    .then(finish(1)).then(release(1)).then(poll(3)).then(admit(3)).then(start(3))
    .then(all { st.passed.contains(st.requests.get(2).order), verified(st, 2), st' = st })
    .then(retire(1)).then(arriveMerge(1)).then(enterGate(1)).then(countSlots(1)).then(unlock(1))
    .then(finish(3)).then(release(3))
    .then(poll(1)).then(enterGate(1)).then(countSlots(1)).then(unlock(1))
    .then(all { st.procs.get(1).phase == "waiting", liveCount(st) == 0, st' = st })
    .then(poll(2)).then(admit(2)).then(start(2))
    .then(all { ownActive(st, 2), not(w_passedRunBeforeLaterMerge), inv_orderedAdmission, inv_mergePassesOnce, st' = st })
    .then(finish(2)).then(release(2)).then(poll(1)).then(admit(1)).then(start(1))
    .then(all { ownActive(st, 1), inv_orderedAdmission, st' = st })

  // PIP-039/S21: a request asked again starts unmarked and the merge asks after it, so a counted stale mark would put the
  // stage first; a forged mark naming the new request reorders only.
  action renewedRequest(forge: bool): bool = setup(1, "none")
    .then(arriveMerge(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2))
    .then(arriveMerge(3)).then(enterGate(3)).then(countSlots(3)).then(unlock(3))
    .then(finish(1)).then(release(1)).then(poll(3)).then(admit(3)).then(start(3))
    .then(loseRequest(2)).then(poll(2)).then(repairRequest(2))
    .then(all { not(marked(st, 2)), verified(st, 2), st.passed.size() == 1, st' = st })
    .then(retire(1)).then(arriveMerge(1)).then(enterGate(1)).then(countSlots(1)).then(unlock(1))
    .then(if (forge) forgePassed(2) else st' = st)
    .then(finish(3)).then(release(3)).then(poll(1))
    .then(if (forge) enterGate(1).then(countSlots(1)).then(unlock(1)) else enterGate(2).then(countSlots(2)).then(unlock(2)))
    .then(all { st.procs.get(if (forge) 1 else 2).phase == "waiting", st' = st })
    .then(if (forge) admit(2).then(start(2)).then(all { ownActive(st, 2), inv_orderedAdmission, inv_startHasRecord, st' = st })
          else admit(1).then(start(1)).then(all { ownActive(st, 1), inv_orderedAdmission, st' = st }))
  run renewedRequestRanksBehindMergeTest = renewedRequest(false)
  // The forged mark ranks the stage with the merges by its own request time: ahead of a merge that asks after it.
  run forgedMarkOnlyReordersTest = renewedRequest(true)

  run staleMarkCleanupPreservesReplacementTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2))
    .then(forgePassed(2)).then(loseRequest(2))
    .then({
      val staleMark = st.marks.get(2)
      val renewed = queue(st, 2).with("marks", st.marks)
      val remarked = publishMarks(renewed, Set((2, renewed.requests.get(2))))
      all {
        removeStaleMark(st, 2, NO_REQUEST, staleMark).marks.get(2) == 0,
        removeStaleMark(renewed, 2, NO_REQUEST, staleMark) == renewed,
        removeStaleMark(remarked, 2, NO_REQUEST, staleMark) == remarked,
        st' = st
      }
    })

  // PIP-039/S23: the first mark survives a failed second publication, but the merge has not passed either stage.
  run secondMarkFailureDefersMergeTest = setup(1, "none")
    .then(arrive(1)).then(arrive(2)).then(arriveMerge(3))
    .then(enterGate(3)).then(countSlots(3)).then(writeTemporaryRecord(3)).then(publishRecord(3)).then(publishAcquisition(3))
    .then(failPassedMark(3, 2, "none")).then(unlock(3))
    .then(all {
      marked(st, 1), not(marked(st, 2)), st.passed.size() == 0, st.seen.contains("mark-access-wait"),
      not(present(st, 3)), st.acquisitions.get(3) == 0, st.procs.get(3).phase == "waiting",
      verified(st, 3), st.requests.get(3).order == 3, st.requests.get(3).requestedAt == 3, st' = st
    })
    .then(poll(3)).then(enterGate(3)).then(countSlots(3)).then(unlock(3))
    .then(all { st.procs.get(3).phase == "waiting", st' = st })
    .then(admit(1)).then(start(1)).then(finish(1)).then(release(1))
    .then(poll(3)).then(admit(3)).then(start(3))
    .then(all { marked(st, 2), ownActive(st, 3), inv_mergePassesOnce, st' = st })

  run firstMarkFailureLeavesLaterRequestUnmarkedTest = setup(1, "none")
    .then(arrive(2)).then(arrive(1)).then(arriveMerge(3))
    .then(enterGate(3)).then(countSlots(3)).then(writeTemporaryRecord(3)).then(publishRecord(3)).then(publishAcquisition(3))
    .then(failPassedMark(3, 2, "none")).then(unlock(3))
    .then(all { not(marked(st, 2)), not(marked(st, 1)), st.passed.size() == 0, st' = st })

  action markFailureReleaseRetry(releaseFailure: str): bool = setup(1, "none")
    .then(arrive(1)).then(arriveMerge(2))
    .then(enterGate(2)).then(countSlots(2)).then(writeTemporaryRecord(2)).then(publishRecord(2)).then(publishAcquisition(2))
    .then(failPassedMark(2, 1, releaseFailure)).then(retryMarkRelease(2, false))
    .then(all {
      st.seen.contains("mark-access-wait"), verified(st, 2), st.requests.get(2).order == 2,
      st.acquisitions.get(2) == 2, present(st, 2) == (releaseFailure == "record"),
      not(active(st.procs.get(2))), st.procs.get(2).phase == "mark-release", st.passed.size() == 0, st' = st
    })
    .then(retryMarkRelease(2, true))
    .then(all { not(present(st, 2)), st.acquisitions.get(2) == 0, st' = st })
    .then(admit(2)).then(start(2))
    .then(all { marked(st, 1), ownActive(st, 2), inv_mergePassesOnce, st' = st })

  run retriesProvisionalRecordReleaseTest = markFailureReleaseRetry("record")
  run retriesProvisionalAcquisitionReleaseTest = markFailureReleaseRetry("acquisition")

  action tiedStageRequests = setup(1, "none")
    .then(arrive(3)).then(request(1, 0)).then(ignoreParentAt(1, true))

  // PIP-039/S24: the lower PID arrived second, in the same clock tick.
  run tiedStagesUseLowerPidTest = tiedStageRequests
    .then(enterGate(3)).then(countSlots(3)).then(unlock(3))
    .then(admit(1)).then(start(1))
    .then(all { ownActive(st, 1), st.procs.get(3).phase == "waiting", st' = st })

  run mergeMarksOnlyLowerPidAtSameTimeTest = tiedStageRequests
    .then(requestMerge(2)).then(ignoreParentAt(2, true)).then(admit(2)).then(start(2))
    .then(all { ownActive(st, 2), marked(st, 1), not(marked(st, 3)), inv_mergePassesOnce, st' = st })

  // PIP-039/S25: a timed-out inspection leaves the matching pair for a later conclusive check.
  run deadMarkedWaiterReapedAfterInspectionTest = setup(1, "none")
    .then(arrive(1)).then(arriveMerge(2)).then(admit(2)).then(start(2)).then(crash(1))
    .then(arriveMerge(3)).then(finish(2)).then(release(2)).then(processInspection(false))
    .then(enterGate(3)).then(countSlots(3)).then(unlock(3))
    .then(all { marked(st, 1), st.requests.get(1).order != 0, st.procs.get(3).phase == "waiting", st' = st })
    .then(processInspection(true)).then(poll(3)).then(admit(3)).then(start(3))
    .then(all { st.requests.get(1) == NO_REQUEST, st.marks.get(1) == 0, ownActive(st, 3), st' = st })

  run presentPidWithoutRegistrationKeepsMarkedRequestTest = setup(1, "none")
    .then(arrive(1)).then(arriveMerge(2)).then(admit(2)).then(start(2)).then(crash(1)).then(reusePid(1))
    .then(arriveMerge(3)).then(finish(2)).then(release(2)).then(admit(3)).then(start(3))
    .then(all { marked(st, 1), not(verified(st, 1)), ownActive(st, 3), inv_mergePassesOnce, st' = st })

  // PIP-039/S26: a later merge waits behind both marked stage requests, even
  // though the first merge's inspection was incomplete when it marked them.
  run incompleteInspectionMarksEarlierStageRequestsTest = setup(1, "none")
    .then(arrive(1)).then(arrive(2)).then(arriveMerge(3)).then(processInspection(false))
    .then(admit(3)).then(start(3))
    .then(all { marked(st, 1), marked(st, 2), st.passed.size() == 2, inv_mergePassesOnce, st' = st })
    .then(finish(3)).then(release(3)).then(retire(3)).then(arriveMerge(3)).then(processInspection(true))
    .then(enterGate(3)).then(countSlots(3)).then(unlock(3))
    .then(all { st.procs.get(3).phase == "waiting", liveCount(st) == 0, inv_mergePassesOnce, st' = st })

  run incompleteInspectionMarksUnverifiedCandidatesTest = setup(1, "none")
    .then(arrive(1)).then(arrive(2)).then(crash(2)).then(reusePid(2))
    .then(arriveMerge(3)).then(processInspection(false)).then(admit(3)).then(start(3))
    .then(all { marked(st, 1), marked(st, 2), not(verified(st, 2)), st.passed.size() == 1, st' = st })

  run deadRequestLosesPlaceTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1))
    .then(arriveMerge(2)).then(enterGate(2)).then(countSlots(2)).then(unlock(2))
    .then(waitBehindHolder(3)).then(crash(2)).then(reusePid(2))
    .then(all { st.requests.get(2).order != 0, not(verified(st, 2)), st' = st })
    .then(finish(1)).then(release(1)).then(poll(3)).then(admit(3)).then(start(3))
    .then(all { ownActive(st, 3), inv_orderedAdmission, st' = st })

  action lostContinuation(retry: bool): bool = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2)).then(setLoad(true))
    .then(if (retry) timeoutRetry(1) else rerun(1))
    .then(unlinkRecord(1)).then(poll(2)).then(admit(2)).then(setLoad(false)).then(start(2))
    .then(finishLoadWait(1, false))
    .then(all { inv_startHasRecord, not(active(st.procs.get(1))), st.procs.get(1).replacing, verified(st, 1), st' = st })
    .then(finish(2)).then(release(2)).then(admit(1)).then(start(1))
    .then(all { st.procs.get(1).phase == "rerunning", st.procs.get(1).acquisition == 3, ours(st, 1), st' = st })

  run retryReacquiresAfterLoadTest = lostContinuation(true)
  run rerunReacquiresAfterLoadTest = lostContinuation(false)

  // WSP-011/R2, WSP-011/R8, WSP-011/S23: these merge phases execute under the merge lock
  // (concurrency.qnt); a rerun with a replacement turn does not repeat the pre-lock load wait.
  run mergeRerunReacquiresWithoutLoadWaitTest = setup(1, "none")
    .then(arriveMerge(1)).then(admit(1)).then(start(1)).then(setLoad(true)).then(unlinkRecord(1))
    .then(rerun(1))
    .then(all { verified(st, 1), st.procs.get(1).replacing, st' = st })
    .then(admit(1)).then(start(1))
    .then(all { st.highLoad, st.procs.get(1).phase == "rerunning", st.procs.get(1).acquisition == 2, st' = st })

  run removedAfterAuthorizationTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(prepareStart(1))
    .then(unlinkRecord(1)).then(arrive(2)).then(admit(2)).then(start(2)).then(spawnChecked(1))
    .then(all { inv_startHasRecord, activeTurnRuns == 2, inv_capacity, st' = st })

  // PIP-009/R3, S14, S20 (T2 prevented): the reclaimer still moves run 2's live gate, but run 2 finds its token gone after
  // publishing and gives its turn back, so only run 1 keeps a record and starts.
  run reclaimedLiveGateTest = (st' = initial(1, "none", "normal", true))
    .then(arriveLegacy(2)).then(enterCollision(2)).then(checkGate(2))
    .then(arriveLegacy(3)).then(enterCollision(3)).then(checkGate(3))
    .then(confirmStaleGate(3))
    .then(confirmStaleGate(2)).then(reclaimGate(2))
    .then(enterGate(2)).then(countSlots(2)).then(reclaimGate(3))
    .then(arriveLegacy(1)).then(makeCandidate(1)).then(writeOwner(1))
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 12), st' = st })
    .then(acquireGate(1)).then(countSlots(1))
    .then(writeTemporaryRecord(1)).then(writeTemporaryRecord(2))
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 13), st' = st })
    .then(publishRecord(1)).then(publishRecord(2))
    .then(all { liveCount(st) == 2, inv_recordCapacity, st' = st })
    .then(checkGateToken(1)).then(checkGateToken(2))
    .then(all { st.procs.get(2).phase == "waiting", not(present(st, 2)), inv_recordCapacity, st' = st })
    .then(unlock(1)).then(start(1))
    .then(all { inv_capacity, inv_recordCapacity, activeTurnRuns == 1, st' = st })
    .then(finish(1)).then(release(1)).then(poll(2)).then(admit(2)).then(start(2))
    .then(all { ownActive(st, 2), inv_capacity, st' = st })

  // A removal deletes the gate while run 1 counts, and run 2 takes the gate path. Run 1 finds its token gone after
  // publishing and gives its turn back, so one record and one test command remain.
  run removedGateGivesTurnBackTest = setup(1, "none")
    .then(arriveLegacy(1)).then(enterGate(1)).then(countSlots(1))
    .then(beginRemoval).then(removalDeletesGateOwner).then(removalDeletesGate)
    .then(arriveLegacy(2)).then(makeCandidate(2)).then(writeOwner(2))
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 11), st' = st })
    .then(acquireGate(2)).then(countSlots(2))
    .then(publish(1))
    .then(all { st.procs.get(1).phase == "waiting", not(present(st, 1)), st' = st })
    .then(publish(2)).then(unlock(2)).then(start(2))
    .then(all { inv_recordCapacity, inv_capacity, activeTurnRuns == 1, st' = st })

  // PIP-009/S18, S25, R4 (T4 prevented): a gate left before boot is stale even though its owner number names a live process.
  run staleGateWithReusedPidTest = (st' = initial(1, "preboot", "normal", true))
    .then(arrive(2)).then(enterCollision(2)).then(checkGate(2))
    .then(all { inv_prebootGateCanBeReaped, st.procs.get(2).phase == "stale-gate", st' = st })
    .then(confirmStaleGate(2)).then(reclaimGate(2))
    .then(enterGate(2)).then(reap(2, 1))
    .then(countSlots(2)).then(publish(2)).then(unlock(2)).then(start(2))
    .then(all { ours(st, 2), not(present(st, 1)), st.procs.get(1).phase == "unrelated", st' = st })

  // PIP-009/R3, S25 (T3 prevented): the folder removed between the temporary record and its rename is made again once,
  // and the run takes its turn there instead of falling back.
  run removalDuringPublishRestoresTest = setup(1, "none")
    .then(arriveLegacy(1)).then(enterGate(1)).then(countSlots(1)).then(writeTemporaryRecord(1))
    .then(beginRemoval)
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 9), st' = st })
    .then(removalDeletesTemp(1)).then(removalDeletesGateOwner).then(removalDeletesGate).then(removeFolder)
    .then(acquisitionError(1))
    .then(all { st.dir == "normal", not(st.procs.get(1).degraded), st.procs.get(1).restored, inv_restoreBeforeFallback, st' = st })
    .then(admit(1)).then(start(1))
    .then(all { ours(st, 1), ownActive(st, 1), inv_restoreBeforeFallback, w_fallbackStarts, st' = st })

  // PIP-009/R3, S24 (T5 prevented): the interrupt stops the detached descendant before the turn is given back.
  run interruptStopsDescendantTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(detach(1)).then(waitBehindHolder(2))
    .then(interrupt(1))
    .then(all { inv_interruptStopsDescendants, not(st.procs.get(1).orphan), st' = st })
    .then(release(1)).then(poll(2)).then(admit(2)).then(start(2))
    .then(all { ours(st, 2), inv_capacity, st' = st })

  // PIP-039/S17: the run that lost ownership of its still-valid record does not count or wait on it; the waiting stage
  // check still counts it and waits. The run's replacement turn replaces the record, and the check follows it.
  run ownRecordReplacedTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(setLoad(true)).then(start(1)).then(waitBehindHolder(2))
    .then(changeAcquisition(1, -1))
    .then(setLoad(false)).then(finishLoadWait(1, false))
    .then(all { live(st, 1), not(ours(st, 1)), verified(st, 1), st.procs.get(1).replacing, canTake(st, 1), not(canTake(st, 2)), st' = st })
    .then(poll(2)).then(waitForTurn(2))
    .then(all { st.procs.get(2).phase == "waiting", present(st, 1), st.acquisitions.get(1) == -1, st' = st })
    .then(admit(1)).then(start(1))
    .then(all { ownActive(st, 1), ours(st, 1), st.acquisitions.get(1) == 3, not(w_ownRecordReplaced), st' = st })
    .then(finish(1)).then(release(1)).then(poll(2)).then(admit(2)).then(start(2))
    .then(all { ownActive(st, 2), not(present(st, 1)), st.acquisitions.get(1) == 0, inv_capacity, st' = st })

  // PIP-039/S17: a valid record left under the run's own pid by an earlier process with that pid does not make it wait.
  run leftOwnPidRecordTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(crash(1)).then(arrive(1))
    .then(all { live(st, 1), not(ours(st, 1)), canTake(st, 1), st' = st })
    .then(admit(1)).then(start(1))
    .then(all { ownActive(st, 1), ours(st, 1), not(w_ownRecordReplaced), st' = st })
}

// T2 to T5 as the code had them before BUG-014, and the self-wait before PROP-285.
module turns_before_bug014 {
  import turnProtocol(EXPLICIT_GATE = true, WAIT_FOR_LOAD = true, ORDER_REQUESTS = true, CHECK_OWNERSHIP = true, BOUNDED_REPLACEMENT = true, TURN_REPAIRS = false, REPLACE_OWN_RECORD = false, BOUND_MERGE_PRIORITY = false).*

  run directoryRemovedBetweenWriteAndRenameTest = setup(1, "none")
    .then(arriveLegacy(1)).then(enterGate(1)).then(countSlots(1)).then(writeTemporaryRecord(1))
    .then(beginRemoval)
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 9), st' = st })
    .then(removalDeletesTemp(1)).then(removalDeletesGateOwner).then(removalDeletesGate).then(removeFolder)
    .then(acquisitionError(1)).then(withoutTurn(1)).then(start(1))
    .then(all { not(w_fallbackStarts), not(inv_restoreBeforeFallback), st.dir == "absent", st' = st })

  run displacedLiveGatePrefixTest = (st' = initial(1, "none", "normal", true))
    .then(arriveLegacy(2)).then(arriveLegacy(3))
    .then(makeCandidate(2)).then(writeOwner(2)).then(collide(2)).then(checkGate(2))
    .then(makeCandidate(3)).then(writeOwner(3)).then(collide(3)).then(checkGate(3))
    .then(displaceGate(2)).then(resolveDisplacedGate(2)).then(gatePoll(2))
    .then(enterGate(2)).then(countSlots(2)).then(displaceGate(3))
    .then(arriveLegacy(1)).then(makeCandidate(1)).then(writeOwner(1))
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 12), st' = st })
    .then(acquireGate(1)).then(countSlots(1))
    .then(all { PIDS.filter(p => inGate(st.procs.get(p))).size() > 1, st' = st })
    .then(writeTemporaryRecord(1)).then(writeTemporaryRecord(2))
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 13), st' = st })
    .then(publishRecord(1)).then(publishRecord(2)).then(unlock(1)).then(start(1))
    .then(unlock(2)).then(start(2))
    .then(all { not(inv_capacity), not(inv_recordCapacity), st' = st })

  run reclaimerDisplacesLiveGateTest = (st' = initial(1, "none", "normal", true))
    .then(arriveLegacy(2)).then(makeCandidate(2)).then(writeOwner(2)).then(collide(2)).then(checkGate(2))
    .then(arriveLegacy(3)).then(makeCandidate(3)).then(writeOwner(3)).then(collide(3)).then(checkGate(3))
    .then(displaceGate(2)).then(resolveDisplacedGate(2)).then(gatePoll(2))
    .then(enterGate(2)).then(countSlots(2)).then(displaceGate(3))
    .then(arriveLegacy(1)).then(enterGate(1)).then(countSlots(1)).then(resolveDisplacedGate(3))
    .then(all { PIDS.filter(p => inGate(st.procs.get(p))).size() > 1, st' = st })
    .then(publish(1)).then(unlock(1)).then(start(1))
    .then(publish(2)).then(unlock(2)).then(start(2))
    .then(all { not(inv_capacity), not(inv_recordCapacity), st' = st })

  run staleGateWithReusedPidTest = (st' = initial(1, "preboot", "normal", true))
    .then(arrive(2)).then(enterCollision(2)).then(checkGate(2))
    .then(all { not(inv_prebootGateCanBeReaped), st.procs.get(2).phase == "gate-wait", st' = st })
    .then(beginRemoval).then(removalDeletesGateOwner).then(removalDeletesGate)
    .then(gatePoll(2)).then(enterGate(2)).then(reap(2, 1))
    .then(countSlots(2)).then(publish(2)).then(unlock(2)).then(start(2))
    .then(all { ours(st, 2), st' = st })

  // PIP-009/R3, PIP-009/S24: the interrupt stops the command and every process it started. The model
  // releases the turn while the detached descendant is alive, as the code did before BUG-014 (T5).
  run interruptLeavesDescendantTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(detach(1)).then(waitBehindHolder(2))
    .then(interrupt(1)).then(release(1))
    .then(all { not(inv_interruptStopsDescendants), st.procs.get(1).orphan, st' = st })
    .then(poll(2)).then(admit(2)).then(start(2))
    .then(all { ours(st, 2), st.procs.get(1).orphan, st' = st })
    .then(orphanEnds(1))

  run removedGatePrefixTest = setup(1, "none")
    .then(arriveLegacy(1)).then(enterGate(1)).then(countSlots(1))
    .then(beginRemoval).then(removalDeletesGateOwner).then(removalDeletesGate)
    .then(arriveLegacy(2)).then(makeCandidate(2)).then(writeOwner(2))
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 11), st' = st })
    .then(acquireGate(2)).then(countSlots(2))
    .then(publish(1)).then(unlock(1)).then(start(1))
    .then(publish(2)).then(unlock(2)).then(start(2))
    .then(all { not(inv_recordCapacity), st' = st })

  // Before PROP-285 a run whose own record stayed valid after its acquisition file changed counted that record and
  // waited on itself until a person removed it.
  run selfWaitTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(setLoad(true)).then(start(1))
    .then(changeAcquisition(1, -1)).then(setLoad(false)).then(finishLoadWait(1, false))
    .then(enterGate(1)).then(countSlots(1)).then(unlock(1))
    .then(all { st.procs.get(1).phase == "waiting", live(st, 1), not(ours(st, 1)), liveCount(st) == 1, not(canTake(st, 1)), st' = st })
}

module turns_before_prop230 {
  import turnProtocol(EXPLICIT_GATE = true, WAIT_FOR_LOAD = true, ORDER_REQUESTS = false, CHECK_OWNERSHIP = false, BOUNDED_REPLACEMENT = false, TURN_REPAIRS = false, REPLACE_OWN_RECORD = false, BOUND_MERGE_PRIORITY = false).*
  run missingRecordCouldAuthorizeStartTest = (st' = racePrefix(initial(1, "none", "normal", false), 10))
    .then(unlinkRecord(1)).then(removeFolder).then(prepareStart(1)).then(spawnChecked(1))
    .then(all { not(inv_startHasRecord), st' = st })
}

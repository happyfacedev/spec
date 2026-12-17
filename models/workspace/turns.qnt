// Repository-wide test-run turns, from PIP-009/R3, PIP-009/R4, PIP-009/R5 and INV-016.
// Each action changes at most one durable file or directory. The admission mechanism is atomic
// at the level promised by the prose. Starting the test command is a separate action.
module turnProtocol {
  const EXPLICIT_GATE: bool
  const WAIT_FOR_LOAD: bool // PIP-009/R6: a load wait belongs to the turn holder, before each invocation
  pure val PIDS = Set(1, 2, 3)
  pure val EMPTY: Record = { incarnation: 0, form: "absent", duringRemoval: false }
  pure val IDLE: Proc = { incarnation: 0, phase: "idle", parent: 0, turn: 0, waited: false, degraded: false, removesGate: false, orphan: false }

  type Record = { incarnation: int, form: str, duringRemoval: bool }
  // turn is the pid whose record the run uses, or zero for an untracked run.
  // orphan: the test command started a process in a session of its own (it leaves the command's process group).
  type Proc = { incarnation: int, phase: str, parent: int, turn: int, waited: bool, degraded: bool, removesGate: bool, orphan: bool }
  type State = {
    limit: int,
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
    procs: int -> Proc,
    rmRemovedWaiters: Set[int],
    freed: Set[int],
    progress: Set[(int, str)],
    highLoad: bool,
    seen: Set[str]
  }
  var st: State

  pure def say(s: State, e: str): State = s.with("seen", s.seen.union(Set(e)))
  pure def proc(s: State, p: int, x: Proc): State = s.with("procs", s.procs.set(p, x))
  pure def record(s: State, p: int, r: Record): State = s.with("records", s.records.set(p, r))
  pure def alive(x: Proc): bool = x.phase != "idle" and x.phase != "dead"
  pure def active(x: Proc): bool = x.phase == "running" or x.phase == "rerunning"
  pure def waitingForLoad(x: Proc): bool = Set("load", "rerun-load", "retry-load").contains(x.phase)
  pure def needsLoadWait(s: State, p: int): bool = WAIT_FOR_LOAD and s.highLoad and s.procs.get(p).turn == p
  pure def present(s: State, p: int): bool = s.records.get(p).form != "absent"
  pure def live(s: State, p: int): bool =
    if (PIDS.contains(p)) s.records.get(p).form == "valid" and alive(s.procs.get(p)) else false
  pure def ours(s: State, p: int): bool =
    live(s, p) and s.records.get(p).incarnation == s.procs.get(p).incarnation
  pure def ownActive(s: State, p: int): bool = active(s.procs.get(p)) and s.procs.get(p).turn == p
  pure def configuredLimit(s: State, p: int): int =
    if (s.overrides.get(p) == 0) s.limit else s.overrides.get(p)
  pure def liveCount(s: State): int = PIDS.filter(p => live(s, p)).size()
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
      else { incarnation: 1,
        form: if (seed == "preboot") "old" else if (seed == "malformed") "bad" else "valid",
        duringRemoval: false }
    {
      limit: limit, overrides: PIDS.mapBy(_ => 0), dir: dir, removing: false, rmRemovedWaiters: Set(), freed: Set(), progress: Set(),
      highLoad: false, seen: Set(),
      gate: oldGate, gateOwner: if (oldGate) 1 else 0, gateBeforeBoot: oldGate, emptyGateAged: false,
      candidates: PIDS.mapBy(_ => "none"), displaced: PIDS.mapBy(_ => -1), temps: Set(),
      records: PIDS.mapBy(p => if (p == 1) r else EMPTY),
      procs: PIDS.mapBy(p => if (p == 1) x else IDLE)
    }
  }

  // The concrete explorer also starts at reachable prefixes of the scripted races, so
  // sampling spends its time on the contested operations instead of idle launch sequences.
  pure def holderAndWaiter(s: State): State =
    proc(proc(record(s, 1, { ...EMPTY, incarnation: 1, form: "valid" }), 1,
      { ...IDLE, incarnation: 1, phase: "running", turn: 1 }), 2,
      { ...IDLE, incarnation: 1, phase: "waiting", waited: true })

  pure def racePrefix(s: State, setup: int): State =
    if (setup == 8) holderAndWaiter(s)
    else if (setup == 9) beginPublish(s, 1).with("removing", true)
    else if (setup == 10) proc(record(s.with("removing", true), 1,
      { ...EMPTY, incarnation: 1, form: "valid" }), 1, { ...IDLE, incarnation: 1, phase: "admitted", turn: 1 })
    else if (setup == 11) candidate(proc(proc(s, 1, { ...IDLE, incarnation: 1, phase: "slot" }), 2,
      { ...IDLE, incarnation: 1, phase: "candidate" }), 2, "owned").with("removing", true)
    else if (setup == 12) displacedLiveGate(s)
    else if (setup == 13) twoTemporaryRecords(s)
    else s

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
    // Setups 13 and above are the last reachable prefix of the stale-gate race, weighted up because
    // two writes from the violation it is the hardest one for sampling to reach.
    nondet pick = 0.to(if (EXPLICIT_GATE) 17 else 6).oneOf()
    val setup = if (pick > 13) 13 else pick
    val seed = if (setup == 1) "dead" else if (setup == 2) "preboot" else if (setup == 3) "reused"
      else if (setup == 4) "malformed" else "none"
    val dir = if (setup == 5) "readonly" else if (setup == 6) "unreadable" else "normal"
    val s = initial(if (setup >= 7) 1 else limit, seed, dir, EXPLICIT_GATE and setup == 7)
    st' = racePrefix(s, setup)
  }

  action request(p: int, parent: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "idle" or (x.phase == "dead" and x.incarnation == 1),
      // A test command can pass on its holder's PID. Foreign and unreadable values use 0.
      parent != p,
      val fresh = st.with("rmRemovedWaiters", st.rmRemovedWaiters.exclude(Set(p)))
        .with("freed", st.freed.exclude(Set(p)))
        .with("progress", st.progress.filter(e => e._1 != p))
      st' = proc(fresh, p, { ...IDLE, phase: "check-parent", parent: parent, incarnation: x.incarnation + 1 })
    }
  }

  // PIP-009/S25: every failed look at a missing directory can recreate it before admission.
  action restoreFolder(p: int): bool = all {
    startReady(st.procs.get(p)), st.dir == "absent",
    st' = progressForWaiters(st.with("dir", "normal"), "waiter-after-restore")
  }

  // PIP-009/S18, PIP-009/S22, PIP-009/S25: reap by PID liveness, boot age, and readability.
  // A reused PID still looks alive and the current-boot record can block until a person unlinks it.
  action reap(p: int, target: int): bool = {
    val r = st.records.get(target)
    val cause = if (r.form == "old") "reaped-preboot" else if (r.form == "bad") "reaped-malformed" else "reaped-dead"
    all {
      if (EXPLICIT_GATE) st.procs.get(p).phase == "critical" else startReady(st.procs.get(p)),
      st.dir == "normal",
      present(st, target), not(live(st, target)),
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
      liveCount(st) >= configuredLimit(st, p),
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

  action ignoreParent(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "check-parent", not(live(st, x.parent)),
      st' = proc(st, p, x.with("parent", 0).with("phase", "ready"))
    }
  }

  action take(p: int): bool = {
    val x = st.procs.get(p)
    all {
      not(EXPLICIT_GATE), startReady(x), st.dir == "normal", liveCount(st) < configuredLimit(st, p),
      x.parent == 0 or not(live(st, x.parent)),
      not(present(st, p)),
      st' = proc(record(st, p, { incarnation: x.incarnation, form: "valid", duringRemoval: st.removing }),
        p, x.with("phase", "admitted").with("turn", p))
    }
  }

  // PIP-009/S28: a writable folder is preferred. If reads work, still wait for spare capacity.
  action withoutTurn(p: int): bool = {
    val x = st.procs.get(p)
    all {
      startReady(x),
      st.dir == "absent" and x.degraded or st.dir == "unreadable" or
        ((st.dir == "readonly" or x.degraded) and liveCount(st) < configuredLimit(st, p)),
      x.parent == 0 or not(live(st, x.parent)),
      val fallback = if (x.degraded) say(st, "fallback-after-removal") else st
      st' = proc(fallback, p, x.with("phase", "admitted"))
    }
  }

  pure def launch(s: State, p: int): State = {
    val x = s.procs.get(p)
    val updated = proc(s, p, x.with("phase", "running"))
    val missing =
      if (x.turn == 0) false
      else if (x.turn == p) not(ours(s, p))
      else not(live(s, x.turn))
    val withStart =
      if (missing) say(updated, "started-without-record")
      else if (x.turn == 0) say(updated, "fallback-started")
      else if (x.turn != p) say(updated, "nested-started")
      else updated
    if (x.turn == p and x.waited)
      Set("waiter-after-release", "waiter-after-reap", "waiter-after-restore").filter(cause => s.progress.contains((p, cause)))
        .fold(withStart, (acc, cause) => say(acc, cause))
    else withStart
  }

  action start(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "admitted",
      st' = if (needsLoadWait(st, p)) proc(st, p, x.with("phase", "load")) else launch(st, p)
    }
  }

  pure def launchAgain(s: State, p: int, event: str): State =
    say(proc(s, p, s.procs.get(p).with("phase", "rerunning")), event)

  // PIP-032/R6, WSP-006/R5, PIP-034/R2: retries/reruns keep the first admission; the model
  // chooses one eligible continuation, including a timeout retry after child shutdown.
  action rerun(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "running", x.turn != 0,
      st' = if (needsLoadWait(st, p)) proc(st, p, x.with("phase", "rerun-load")) else launchAgain(st, p, "reran")
    }
  }

  // PIP-034/R2: for eligible commands, a verified timeout can retry even after admission without a turn.
  action timeoutRetry(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "running",
      st' = if (needsLoadWait(st, p)) proc(st, p, x.with("phase", "retry-load")) else launchAgain(st, p, "timeout-retry")
    }
  }

  // PIP-009/S31, PIP-009/S32: highLoad abstracts a configured, available sample above threshold.
  // The deadline is independent of test execution; only a start or retry action runs the command.
  action setLoad(high: bool): bool = all {
    WAIT_FOR_LOAD, st.highLoad != high, st' = st.with("highLoad", high)
  }
  action finishLoadWait(p: int, capped: bool): bool = {
    val x = st.procs.get(p)
    all {
      waitingForLoad(x), capped or not(st.highLoad),
      st' = if (x.phase == "load") launch(st, p)
        else launchAgain(st, p, if (x.phase == "retry-load") "timeout-retry" else "reran")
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
  action release(p: int): bool = {
    val x = st.procs.get(p)
    val updated = if (x.turn == p) record(st, p, EMPTY) else st
    all {
      x.phase == "finished",
      st' = proc(if (x.turn == p) progressForWaiters(updated, "waiter-after-release") else updated, p, x.with("phase", "done"))
    }
  }
  action stopWaiter(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "waiting" or x.phase == "poll" or x.phase == "gate-wait",
      st' = proc(st, p, x.with("phase", "done"))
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
  // started, then the turn is released. The code signals the command's process group only, so a
  // process that left the group survives while the turn is freed (T5).
  action interrupt(p: int): bool = {
    val x = st.procs.get(p)
    all {
      active(x),
      not(PIDS.exists(q => q != p and alive(st.procs.get(q)) and st.procs.get(q).turn == p
        and st.procs.get(q).phase != "done")),
      st' = proc(if (x.orphan) say(st, "interrupted-leaving-descendant") else st, p, x.with("phase", "finished"))
    }
  }

  action beginRemoval = all {
    st.dir == "normal", not(st.removing),
    st' = st.with("removing", true)
  }
  action unlinkRecord(p: int): bool = {
    val r = st.records.get(p)
    val x = st.procs.get(p)
    val held = x.turn == p and (ownActive(st, p) or waitingForLoad(x) or Set("admitted", "published", "unlock-own").contains(x.phase))
    val updated = record(st, p, EMPTY)
    val freed = if (held) updated.with("freed", st.freed.union(Set(p))) else updated
    all {
      st.dir == "normal", present(st, p),
      st' = if (st.removing and r.duringRemoval and held and x.waited)
        freed.with("rmRemovedWaiters", st.rmRemovedWaiters.union(Set(p))) else freed
    }
  }
  action removeFolder = all {
    st.removing, not(st.gate), st.temps == Set(),
    PIDS.forall(p => not(present(st, p)) and st.candidates.get(p) == "none" and st.displaced.get(p) == -1),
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
      x.phase == "ready" or liveCount(st) < configuredLimit(st, p),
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
  pure def gateStale(s: State): bool =
    if (s.gateOwner == 0) s.emptyGateAged else not(alive(s.procs.get(s.gateOwner)))
  action checkGate(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "collision",
      st' = proc(candidate(st, p, "none"), p, x.with("phase", if (gateStale(st)) "stale-gate" else "gate-wait"))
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
      x.phase == "stale-gate", st.displaced.get(p) == -1,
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
    Set("critical", "slot", "temp", "published", "full").contains(x.phase)
  action countSlots(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "critical", st.dir == "normal",
      PIDS.forall(q => not(present(st, q)) or live(st, q)),
      st' = proc(st, p, x.with("phase", if (liveCount(st) < configuredLimit(st, p)) "slot" else "full"))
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
      val published = record(st.with("temps", st.temps.exclude(Set(p))), p,
        { incarnation: x.incarnation, form: "valid", duringRemoval: st.removing })
      st' = proc(published, p, x.with("turn", p).with("phase", "published"))
    }
  }
  action unlockOwner(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "published" or x.phase == "full",
      val updated = if (st.gateOwner == p) gateAt(st, true, 0) else st
      st' = proc(updated, p, x.with("phase", if (x.phase == "published") "unlock-own" else "unlock-full")
        .with("removesGate", st.gateOwner == p))
    }
  }
  action unlockFolder(p: int): bool = {
    val x = st.procs.get(p)
    all {
      x.phase == "unlock-own" or x.phase == "unlock-full",
      val updated = if (x.removesGate and st.gateOwner == 0) gateAt(st, false, 0) else st
      val unlocked = x.with("removesGate", false)
      st' = proc(updated, p, if (x.phase == "unlock-own") unlocked.with("phase", "admitted")
        else unlocked.with("phase", "waiting").with("waited", true))
    }
  }
  action acquisitionError(p: int): bool = {
    val x = st.procs.get(p)
    all {
      (Set("critical", "slot", "temp").contains(x.phase) and st.dir == "absent") or
        (x.phase == "temp" and not(st.temps.contains(p))),
      val updated = if (st.gateOwner == p) gateAt(st, false, 0) else st
      st' = proc(updated, p, x.with("phase", "ready").with("degraded", true))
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
    displaceGate(p), resolveDisplacedGate(p), ageEmptyGate, cleanCandidate(p), cleanDisplaced(p),
    countSlots(p), writeTemporaryRecord(p), publishRecord(p), unlockOwner(p), unlockFolder(p),
    acquisitionError(p), removalDeletesGateOwner, removalDeletesGate, removalDeletesCandidate(p),
    removalDeletesTemp(p), retryCandidate(p)
  }

  action step = {
    nondet p = PIDS.oneOf()
    nondet q = PIDS.oneOf()
    any {
      request(p, 0), all { ownActive(st, q), request(p, q) }, restoreFolder(p), reap(p, q), waitForTurn(p), poll(p),
      nest(p), ignoreParent(p), take(p), withoutTurn(p),
      all { EXPLICIT_GATE, concrete(p) },
      start(p), rerun(p), timeoutRetry(p), finish(p), release(p), stopWaiter(p),
      setLoad(true), setLoad(false), finishLoadWait(p, true), finishLoadWait(p, false), stopLoadWait(p),
      detach(p), orphanEnds(p), interrupt(p), crash(p), beginRemoval, unlinkRecord(p), removeFolder, st' = st
    }
  }

  // PIP-009/R3: "removing the file frees the turn", also for a run that already holds it, and
  // "(a person removed it, which frees every turn)". So a run whose record a person removed no
  // longer holds a turn, and another run may take it: that is not a violation. The invariants
  // below count the test commands of runs that still hold their turn, and the records.
  val activeTurnRuns = PIDS.filter(p => ownActive(st, p)).size()
  val inv_capacity = PIDS.filter(p => ownActive(st, p) and not(st.freed.contains(p))).size() <= st.limit
  val inv_recordCapacity = PIDS.filter(p => ours(st, p)).size() <= st.limit
  val inv_gateExcludes = PIDS.filter(p => inGate(st.procs.get(p))).size() <= 1
  val inv_noRecordWithoutFolder = st.dir == "absent" implies PIDS.forall(p => not(present(st, p)))
  val inv_startHasRecord = not(st.seen.contains("started-without-record"))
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

  // Reachability witnesses are expressed as negated predicates, as in concurrency.qnt.
  // A directed schedule for the progress witnesses. It starts with the same initial states
  // as step, then advances the two participants independently across durable writes.
  action stepProgress = {
    nondet p = Set(1, 2).oneOf()
    any {
      finish(1), release(1), crash(1), beginRemoval, unlinkRecord(1), removeFolder,
      poll(2), restoreFolder(2), makeCandidate(p), writeOwner(p), acquireGate(p), reap(2, 1),
      countSlots(p), writeTemporaryRecord(p), publishRecord(p), unlockOwner(p), unlockFolder(p),
      start(p), st' = st
    }
  }

  // The reap witness needs the holder to die before it finishes, so this profile leaves out
  // the holder's clean end and the person's removal.
  action stepReap = {
    any {
      crash(1), poll(2), makeCandidate(2), writeOwner(2), acquireGate(2), reap(2, 1),
      countSlots(2), writeTemporaryRecord(2), publishRecord(2), unlockOwner(2), unlockFolder(2),
      start(2), st' = st
    }
  }

  action stepLoad = {
    nondet p = PIDS.oneOf()
    any {
      setLoad(true), setLoad(false), start(p), timeoutRetry(p), finishLoadWait(p, true), stopLoadWait(p), release(p),
      st' = st
    }
  }

  val w_waiterAfterRelease = not(st.seen.contains("waiter-after-release"))
  val w_waiterAfterReap = not(st.seen.contains("waiter-after-reap"))
  val w_waiterAfterRestore = not(st.seen.contains("waiter-after-restore"))
  val w_loadWaitHoldsTurn = not(PIDS.exists(p => waitingForLoad(st.procs.get(p)) and ours(st, p)))
  val w_interruptedLoadWait = not(st.seen.contains("interrupted-load-wait"))
  val w_reapPreboot = not(st.seen.contains("reaped-preboot"))
  val w_reapMalformed = not(st.seen.contains("reaped-malformed"))
  val w_reusedPidWaits = not(PIDS.exists(p => live(st, p) and not(ours(st, p))) and
    PIDS.exists(p => st.procs.get(p).phase == "waiting"))
  val w_nestedStarts = not(st.seen.contains("nested-started"))
  val w_fallbackStarts = not(st.seen.contains("fallback-started"))
  val w_rerun = not(st.seen.contains("reran"))
  val w_rmDeletesNewWaiter = not(st.rmRemovedWaiters.exists(p => ownActive(st, p)) and activeTurnRuns > st.limit)
}

module blind { import turnProtocol(EXPLICIT_GATE = false, WAIT_FOR_LOAD = true).* }
module code_now { import turnProtocol(EXPLICIT_GATE = true, WAIT_FOR_LOAD = true).* }
module prefix_prop148 { import turnProtocol(EXPLICIT_GATE = true, WAIT_FOR_LOAD = false).* }

module turns {
  import turnProtocol(EXPLICIT_GATE = true, WAIT_FOR_LOAD = true).*

  action setup(limit: int, seed: str): bool = st' = initial(limit, seed, "normal", false)
  action arrive(p: int): bool = request(p, 0).then(ignoreParent(p))
  action enterGate(p: int): bool = makeCandidate(p).then(writeOwner(p)).then(acquireGate(p))
  action publish(p: int): bool = writeTemporaryRecord(p).then(publishRecord(p))
  action unlock(p: int): bool = unlockOwner(p).then(unlockFolder(p))
  action admit(p: int): bool = enterGate(p).then(countSlots(p)).then(publish(p)).then(unlock(p))
  action waitBehindHolder(p: int): bool = arrive(p).then(enterGate(p)).then(countSlots(p)).then(unlock(p))

  run waiterAfterReleaseTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2))
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 8), st' = st })
    .then(rerun(1)).then(finish(1)).then(release(1))
    .then(poll(2)).then(admit(2)).then(start(2))
    .then(all { not(w_waiterAfterRelease), inv_capacity, inv_startHasRecord, inv_noLeakedRecord, st' = st })

  run waiterAfterReapTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2))
    .then(crash(1)).then(poll(2)).then(enterGate(2)).then(reap(2, 1))
    .then(countSlots(2)).then(publish(2)).then(unlock(2)).then(start(2))
    .then(all { not(w_waiterAfterReap), inv_capacity, not(present(st, 1)), st' = st })

  run waiterAfterRestoreTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(waitBehindHolder(2))
    .then(finish(1)).then(beginRemoval).then(unlinkRecord(1)).then(removeFolder)
    .then(poll(2)).then(restoreFolder(2)).then(admit(2)).then(start(2))
    .then(all { not(w_waiterAfterRestore), ours(st, 2), inv_capacity, st' = st })

  run staleRecordsAndPidReuseTest = setup(1, "preboot")
    .then(arrive(2)).then(enterGate(2)).then(reap(2, 1))
    .then(countSlots(2)).then(publish(2)).then(unlock(2)).then(start(2))
    .then(crash(2)).then(arrive(2)).then(waitBehindHolder(3))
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
    .then(poll(2)).then(admit(2)).then(start(2)).then(unlinkRecord(2)).then(removeFolder)
    .then(poll(3)).then(restoreFolder(3)).then(admit(3)).then(start(3))
    .then(all { not(w_rmDeletesNewWaiter), inv_capacity, activeTurnRuns == 2, ours(st, 3), st' = st })

  run directoryRemovedBetweenWriteAndRenameTest = setup(1, "none")
    .then(arrive(1)).then(enterGate(1)).then(countSlots(1)).then(writeTemporaryRecord(1))
    .then(beginRemoval)
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 9), st' = st })
    .then(removalDeletesTemp(1)).then(removalDeletesGateOwner).then(removalDeletesGate).then(removeFolder)
    .then(acquisitionError(1)).then(withoutTurn(1)).then(start(1))
    .then(all { not(w_fallbackStarts), not(inv_restoreBeforeFallback), st.dir == "absent", st' = st })

  run displacedLiveGatePrefixTest = (st' = initial(1, "none", "normal", true))
    .then(arrive(2)).then(arrive(3))
    .then(makeCandidate(2)).then(writeOwner(2)).then(collide(2)).then(checkGate(2))
    .then(makeCandidate(3)).then(writeOwner(3)).then(collide(3)).then(checkGate(3))
    .then(displaceGate(2)).then(resolveDisplacedGate(2)).then(gatePoll(2))
    .then(enterGate(2)).then(countSlots(2)).then(displaceGate(3))
    .then(arrive(1)).then(makeCandidate(1)).then(writeOwner(1))
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 12), st' = st })
    .then(acquireGate(1)).then(countSlots(1))
    .then(all { not(inv_gateExcludes), st' = st })
    .then(writeTemporaryRecord(1)).then(writeTemporaryRecord(2))
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 13), st' = st })
    .then(publishRecord(1)).then(publishRecord(2)).then(unlock(1)).then(start(1))
    .then(unlock(2)).then(start(2))
    .then(all { not(inv_capacity), not(inv_recordCapacity), st' = st })

  run reclaimerDisplacesLiveGateTest = (st' = initial(1, "none", "normal", true))
    .then(arrive(2)).then(makeCandidate(2)).then(writeOwner(2)).then(collide(2)).then(checkGate(2))
    .then(arrive(3)).then(makeCandidate(3)).then(writeOwner(3)).then(collide(3)).then(checkGate(3))
    .then(displaceGate(2)).then(resolveDisplacedGate(2)).then(gatePoll(2))
    .then(enterGate(2)).then(countSlots(2)).then(displaceGate(3))
    .then(arrive(1)).then(enterGate(1)).then(countSlots(1)).then(resolveDisplacedGate(3))
    .then(all { not(inv_gateExcludes), st' = st })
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

  action enterCollision(p: int): bool = makeCandidate(p).then(writeOwner(p)).then(collide(p))

  // PIP-009/R3, PIP-009/S24: the interrupt stops the command and every process it started. The model
  // releases the turn while the detached descendant is alive, as the code does (T5).
  run interruptLeavesDescendantTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(detach(1)).then(waitBehindHolder(2))
    .then(interrupt(1)).then(release(1))
    .then(all { not(inv_interruptStopsDescendants), st.procs.get(1).orphan, st' = st })
    .then(poll(2)).then(admit(2)).then(start(2))
    .then(all { ours(st, 2), st.procs.get(1).orphan, st' = st })
    .then(orphanEnds(1))

  run interruptWithoutDescendantTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(start(1)).then(detach(1)).then(orphanEnds(1))
    .then(interrupt(1)).then(release(1))
    .then(all { inv_interruptStopsDescendants, not(present(st, 1)), st' = st })

  run malformedRecordReapedTest = setup(1, "malformed")
    .then(arrive(2)).then(enterGate(2)).then(reap(2, 1))
    .then(countSlots(2)).then(publish(2)).then(unlock(2)).then(start(2))
    .then(all { not(w_reapMalformed), ours(st, 2), not(present(st, 1)), inv_capacity, st' = st })

  // PIP-009/R5: each run reads the limit of its own checkout. A run of a checkout with limit 2 takes
  // the turn next to a holder of a checkout with limit 1. This is the rule as written, not a defect.
  run mixedCheckoutLimitsTest = (st' = initial(1, "none", "normal", false)
    .with("overrides", PIDS.mapBy(p => if (p == 2) 2 else 0)))
    .then(arrive(1)).then(admit(1)).then(start(1))
    .then(arrive(2)).then(admit(2)).then(start(2))
    .then(all { not(inv_capacity), activeTurnRuns == 2, ours(st, 1), ours(st, 2), st' = st })

  run removedGatePrefixTest = setup(1, "none")
    .then(arrive(1)).then(enterGate(1)).then(countSlots(1))
    .then(beginRemoval).then(removalDeletesGateOwner).then(removalDeletesGate)
    .then(arrive(2)).then(makeCandidate(2)).then(writeOwner(2))
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 11), st' = st })
    .then(acquireGate(2)).then(countSlots(2))
    .then(publish(1)).then(unlock(1)).then(start(1))
    .then(publish(2)).then(unlock(2)).then(start(2))
    .then(all { not(inv_recordCapacity), st' = st })

  run missingRecordAtStartTest = setup(1, "none")
    .then(arrive(1)).then(admit(1)).then(beginRemoval)
    .then(all { st == racePrefix(initial(1, "none", "normal", false), 10), st' = st })
    .then(unlinkRecord(1)).then(removeFolder)
    .then(start(1)).then(all { not(inv_startHasRecord), st' = st })
}

// Scripted scenarios for concurrency.qnt: each `run` replays one counterexample or witness step by step.
// `npx quint test models/workspace/scenarios.qnt` runs them all.
module scenarios {
  import concurrency(INFLIGHT_DONE = true, MERGE_EXEMPT = false, LIVE_ORDER = true, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "none", SETUP_PENDING = false, TWO_SETUP_TOKENS = false, REMOVE_GUARD = false, BUSY_REPORT = false, BUSY_ADVANCE = false, MERGE_LOAD = false, SPLIT_GATE = false, RUNNING_HOLDS = false).* from "./concurrency"

  action setConf(c: Set[Set[int]]): bool = st' = { ...st, conf: c, edits: c }
  action setEdits(e: Set[Set[int]]): bool = st' = { ...st, edits: e }
  action setDeps(d: Set[(int, int)]): bool = st' = { ...st, deps: d }
  action sp(p: int, kind: str, t: int, mode: str): bool = all { idle(st, p), st' = spawn(st, p, kind, t, mode) }
  // run process p one step, or stand still when it cannot move
  action go(p: int): bool = any {
    all { runProc(st, p, true, false).en, st' = runProc(st, p, true, false).s2 },
    all { not(runProc(st, p, true, false).en), st' = st },
  }
  action goDirty(p: int): bool = all { runProc(st, p, true, true).en, st' = runProc(st, p, true, true).s2 }
  action drive(p: int, n: int): bool = n.reps(i => go(p))
  action fin(t: int): bool = all { st.tk.get(t).ag == "alive", st' = setTk(st, t, y => { ...y, ag: "fin_done" }) }
  action die(p: int): bool = all { st.pr.get(p).alive, st' = setPr(st, p, y => { ...y, alive: false }) }
  action reapP(p: int): bool = all { not(st.pr.get(p).alive), st' = setPr(st, p, x => { ...PR0, inc: x.inc + 1 }) }
  action tipMoves: bool = st' = { ...st, baseTip: st.baseTip + 1 }

  // run one stage of ticket t by `spec next <t>` (by ID), the subagent finishing, then `spec ticket advance`
  action stage(t: int): bool =
    sp(1, "nx", t, "id").then(drive(1, 14)).then(fin(t)).then(sp(1, "adv", t, "")).then(drive(1, 4))
  action merge(t: int): bool = sp(1, "mrg", t, "").then(drive(1, 12))

  // PIP-027/S20: the older ticket's writer needs the younger ticket to merge, even though they share a committed edit.
  run waveCycleTest = init.then(setConf(Set(Set(1, 2)))).then(stage(2))   // ticket 2: stage 0 (spec-writer) recorded
    .then(stage(1)).then(stage(1)).then(stage(1))                       // ticket 1: all its stages
    .then(stage(2))                                                     // ticket 2: stage 1 (a review)
    .then(all {
      st.tk.get(1).status == "done", st.tk.get(2).status == "open", st.tk.get(2).next == 2,
      planHolders(st, 2) == Set(1), mergeHolders(st, 1) == Set(), not(planNow(st, 2)), not(admitted(st, 2)),
      not(hasCycle(waitMap(st, waitsWave))), not(hasCycle(waitMap(st, waitsDirect))),
      st' = st })
    .then(merge(1))
    .then(all { st.tk.get(1).merged, admitted(st, 2), planNow(st, 2), st' = st })
    .then(stage(2))
    .then(all { st.tk.get(2).status == "done", not(hasCycle(waitMap(st, waitsWave))), st' = st })

  // PIP-027/S20: an older ticket whose review can start now does not hold the younger done ticket's merge, although they share an edit.
  run unfinishedNeverHoldsTest = init.then(setConf(Set(Set(1, 2)))).then(stage(2))
    .then(stage(1)).then(stage(1)).then(stage(1))
    .then(all { st.tk.get(2).status == "open", admitted(st, 2), shareEdits(st, 2, 1), mergeHolders(st, 1) == Set(), st' = st })
    .then(merge(1))
    .then(all { st.tk.get(1).merged, not(st.tk.get(2).merged), st' = st })

  // PIP-027/S6, S21: a shared edit with an older done ticket holds the merge. An admission overlap alone does not.
  run sharedEditTest = init.then(setConf(Set())).then(setEdits(Set(Set(1, 2))))
    .then(stage(2)).then(stage(2)).then(stage(2)).then(stage(1)).then(stage(1)).then(stage(1))
    .then(all { mergeHolders(st, 1) == Set(2), mergeHolders(st, 2) == Set(), st' = st })
    .then(setConf(Set(Set(1, 2)))).then(setEdits(Set()))
    .then(all { mergeHolders(st, 1) == Set(), st' = st })
    .then(merge(1))
    .then(all { st.tk.get(1).merged, not(st.tk.get(2).merged), st' = st })

  // PIP-027/S22: an older done ticket that itself waits, for a dependency or for a still older done ticket, does not hold the merge.
  run waitingDoneTest = init.then(setConf(Set())).then(setEdits(Set(Set(1, 2))))
    .then(stage(3)).then(stage(3)).then(stage(3)).then(stage(2)).then(stage(2)).then(stage(2))
    .then(stage(1)).then(stage(1)).then(stage(1))
    .then(all { mergeHolders(st, 1) == Set(2), st' = st })
    .then(setDeps(Set((2, 3))))
    .then(all { mergeHolders(st, 1) == Set(), dependencyHolders(st, 2) == Set(3), st' = st })
    .then(setDeps(Set())).then(setEdits(Set(Set(1, 2), Set(2, 3))))
    .then(all { mergeHolders(st, 2) == Set(3), mergeHolders(st, 1) == Set(), st' = st })
    .then(merge(1))
    .then(all { st.tk.get(1).merged, not(st.tk.get(2).merged), not(st.tk.get(3).merged), st' = st })

  // PIP-027/S25: the shared code edit and stage admission concern different pairs.
  run transitiveWaitTest = init.then(setConf(Set(Set(1, 2)))).then(setEdits(Set(Set(1, 3))))
    .then(stage(3)).then(stage(2)).then(stage(2)).then(stage(1)).then(stage(1)).then(stage(1))
    .then(setDeps(Set((3, 2))))
    .then(all {
      waitsDirect(st, 3) == Set(2), waitsDirect(st, 2) == Set(1), waitsDirect(st, 1) == Set(),
      not(hasCycle(waitMap(st, waitsDirect))), st' = st,
    })
    .then(merge(1))
    .then(all { st.tk.get(1).merged, waitsDirect(st, 2) == Set(), waitsDirect(st, 3) == Set(2), st' = st })

  // F-C2: ticket 3 is open and nobody starts it, but a `spec next 3` that meets its busy start lock (held by a remove) says "running".
  run runningReportByRemoveTest = init.then(setConf(Set()))
    .then(sp(2, "add", 3, "")).then(drive(2, 4))                          // a worktree for ticket 3
    .then(sp(2, "rm", 3, "")).then(drive(2, 2))                           // the remove holds ticket 3's start lock (WSP-002/R2)
    .then(sp(1, "nx", 3, "id")).then(drive(1, 1))                         // `spec next 3` meets that lock
    .then(all { st.viol.contains("runningNotTruthful"), st.tk.get(3).status == "open", st' = st })

  // F-C3: an add dies after making the worktree and before writing any marker; the next add answers "already at".
  run halfWorktreeTest = init.then(setConf(Set()))
    .then(sp(1, "add", 3, "")).then(drive(1, 2))                          // lock taken, worktree made (pc 3 next)
    .then(all { st.tk.get(3).wt == "made", st' = st }).then(die(1)).then(reapP(1))
    .then(sp(1, "add", 3, "")).then(drive(1, 6))
    .then(all { st.tk.get(3).wt == "made", st.pr.get(1).kind == "idle", not(PROCS.exists(p => believesWt(st.pr.get(p), 3))), st' = st })

  // F-C5: a start dies between the running mark and the start record: ticket 2 runs with no evidence of when it started,
  // which holds no start of the conflicting ticket 1 (PIP-027/S8); `--restart` recovers ticket 2.
  run startCrashBeforeRecordTest = init.then(setConf(Set(Set(1, 2))))
    .then(sp(1, "nx", 2, "id")).then(drive(1, 9))                         // up to the running mark
    .then(all { st.tk.get(2).status == "in_progress", not(st.tk.get(2).startRec), st' = st }).then(die(1)).then(reapP(1))
    .then(all { unavailable(st, 2), admitted(st, 1), planNow(st, 1), st' = st })
    .then(sp(1, "rst", 2, "")).then(drive(1, 3))                          // the way out: `spec next 2 --restart`
    .then(all { not(unavailable(st, 2)), st.tk.get(2).ag == "alive", st' = st })

  // PIP-002/R2: conflicting tickets may write at the same time, each in its own worktree. waveCycleTest shows the hold once one is done.
  run parallelWritersTest = init.then(setConf(Set(Set(1, 2)))).then(stage(1)).then(stage(1))
    .then(sp(1, "nx", 2, "id")).then(drive(1, 14))                        // ticket 2 runs its first writer
    .then(all { running(st, 2), writes(st, 2), writes(st, 1), admitted(st, 1), planNow(st, 1), st' = st })
    .then(sp(3, "nx", 1, "id")).then(drive(3, 14))                        // ticket 1 starts a writer beside it
    .then(all { running(st, 1), running(st, 2), writes(st, 1), writes(st, 2), st' = st })

  // F-C4: remove takes the worktree of a running stage that has written nothing yet.
  run removeRunningTest = init.then(setConf(Set()))
    .then(sp(1, "nx", 3, "id")).then(drive(1, 14))                        // ticket 3 started, its subagent runs
    .then(all { st.tk.get(3).ag == "alive", st.tk.get(3).wt == "ready", st' = st })
    .then(sp(2, "rm", 3, "")).then(drive(2, 6))
    .then(all { st.tk.get(3).wt == "none", st.tk.get(3).ag == "alive", running(st, 3), not(st.tk.get(3).dirty), st' = st })

  action goFail(p: int): bool = all { runProc(st, p, false, false).en, st' = runProc(st, p, false, false).s2 }

  // A merge refused by its gate reopens the implementer (WSP-010/R2); after the next implementer stage the ticket lands.
  run mergeReopenedThenLandedTest = init.then(setConf(Set()))
    .then(stage(1)).then(stage(1)).then(stage(1))
    .then(sp(1, "mrg", 1, "")).then(drive(1, 3)).then(goFail(1)).then(drive(1, 3))
    .then(all { st.tk.get(1).status == "open", st.tk.get(1).next == IMPL, st.tk.get(1).reopened, not(st.tk.get(1).merged),
                st.lkMerge.p == 0, saw(st, "merge:reopened"), st' = st })
    .then(stage(1))
    .then(merge(1))
    .then(all { st.tk.get(1).merged, saw(st, "merge:landed-after-reopen"), st.tk.get(1).wt == "none", st' = st })
}

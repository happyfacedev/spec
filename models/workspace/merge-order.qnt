// PIP-027/R1 model variant with the current worktree and lock behaviour.
module merge_order {
  import concurrency(INFLIGHT_DONE = true, MERGE_EXEMPT = false, LIVE_ORDER = true, HOOK = false, PRE_RELOAD = false, SWITCH_BACK = "guarded", SETUP_PENDING = true, TWO_SETUP_TOKENS = true, REMOVE_GUARD = true, BUSY_REPORT = true, BUSY_ADVANCE = true).* from "./concurrency"

  // PIP-027/S20: the older ticket waits between its review and writer while the younger is done.
  action stepRelease = {
    val earlier = setTk(st, 2, t => { ...t, next: IMPL, rec: 2, ord: 1, startRec: true, wt: "ready" })
    val younger = setTk(earlier, 1, t => { ...t, status: "done", next: K, rec: K, ord: 2, startRec: true, wt: "ready" })
    st' = { ...younger, conf: Set(Set(1, 2)), edits: Set(Set(1, 2)), clock: 3 }
  }
}

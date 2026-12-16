#!/bin/sh
# Benchmark: the pre-fix variants must violate the invariant that targets their defect; the fixed ones must hold.
cd "$(dirname "$0")/../.."
v() { # module invariant samples steps profile expected
  n=$(models/workspace/run.sh "$2" "$3" "$4" 1 "$1" "$5" | grep -c '\[violation\]')
  [ "$n" -ge 1 ] && got=VIOLATED || got=holds
  [ "$got" = "$6" ] && ok=ok || ok=UNEXPECTED
  printf "%-16s %-28s %-9s expected %-9s %s\n" "$1" "$2" "$got" "$6" "$ok"
}
# BUG-005 (start wait and merge-order hold)
v blind          inv_noWaitCycleWave        6000 200 stepSafe VIOLATED
v prefix_bug005  inv_noWaitCycleWave        6000 200 stepSafe VIOLATED
v prefix_bug005  inv_everyTicketCanMoveWave 6000 200 stepSafe VIOLATED
v fixed_bug005   inv_noWaitCycleWave        6000 200 stepSafe holds
v fixed_bug005   inv_everyTicketCanMoveWave 6000 200 stepSafe holds
v code_now       inv_noWaitCycleWave        6000 200 stepSafe holds
v fixed_bug005   w_youngerMergedFirst       6000 200 stepSafe VIOLATED    # witness reached: the exemption lets the younger land first
v blind          w_youngerMergedFirst       6000 200 stepSafe holds
# PROP-136 round 15 finding 2 (a request that waited answers "running" without reloading)
v prefix_prop136 inv_noRunningAfterWait     3000 120 step     VIOLATED
v fixed_prop136  inv_noRunningAfterWait     3000 120 step     holds
v blind          inv_noRunningAfterWait     3000 120 step     holds
# BUG-009 (refused start switches the tree back off a branch it did not put there)
v prefix_bug009  inv_noClobber              3000 120 step     VIOLATED
v fixed_bug009   inv_noClobber              3000 120 step     holds
v blind          inv_noClobber              3000 120 step     holds
# C3 (a kill between making a worktree and recording its setup, WSP-001/R7) and C4 (remove takes a running stage's tree, WSP-002/R4)
v prefix_c3c4    inv_noHalfWorktree         2500 120 step     VIOLATED
v code_now       inv_noHalfWorktree         2500 120 step     holds
v prefix_c3c4    inv_runningHasWorktree     2500 120 step     VIOLATED
v code_now       inv_runningHasWorktree     2500 120 step     holds
v code_now       w_pendingRerun             3000 150 step     VIOLATED    # witness reached: a pending worktree is set up again
v code_now       w_removeRefusedRunning     3000 150 step     VIOLATED    # witness reached: remove refused a running stage
# C2 (a start lock held by remove or close is reported "running", CLI-009/S22, PROP-210); an advance holder still reports running (C9), C9 followed in PROP-212
v prefix_prop210 inv_busyNotRunning         2500 120 step     VIOLATED
v blind          inv_busyNotRunning         2500 120 step     VIOLATED
v code_now       inv_busyNotRunning         2500 120 step     holds
v code_now       w_raceReportsBusy          3000 150 step     VIOLATED    # witness reached: a request met a remove or a close and answered busy
# C9 (an advance that has recorded its stage and holds the start lock is reported "running", CLI-009/S22, PROP-212)
v prefix_prop212 inv_runningReportTrue      2500 120 step     VIOLATED
v code_now       inv_runningReportTrue      2500 120 step     holds
v code_now       w_raceReportsBusyAdvance   3000 150 step     VIOLATED    # witness reached: a request met an advance that had recorded its stage and answered busy

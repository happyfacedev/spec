import { quintTimeout, simulateQuint } from '../quint';

const main = process.argv[2] ?? 'blind';
const file = 'models/workspace/concurrency.qnt';
const timeout = quintTimeout();
const runs = [
  { step: 'step', samples: 2500, steps: 120, names: [
    'inv_mutexStart', 'inv_mutexRepo', 'inv_mutexMerge', 'inv_mutexWt', 'inv_noLeakedLock', 'inv_noTwoWriters', 'inv_noDoubleAgent',
    'inv_runningReportTrue', 'inv_busyNotRunning', 'inv_startsOnlyWhatItRead', 'inv_mergeOrder', 'inv_noLockDeadlock', 'inv_noLeftCandidate',
    'inv_noHalfWorktree', 'inv_runningHasWorktree', 'inv_noHalfStart', 'inv_runningHasAgent', 'inv_noOrphanSync', 'inv_runningReportStrict',
  ] },
  { step: 'stepSafe', samples: 6000, steps: 200, names: ['inv_noWaitCycleWave', 'inv_everyTicketCanMoveWave'] },
  { step: 'stepSafe', samples: 3000, steps: 150, names: ['inv_noWaitCycleDirect', 'inv_everyTicketCanMoveDirect'] },
  { step: 'stepSafe', samples: 3000, steps: 200, names: [
    'w_raceReportsRunning', 'w_raceRereadRunning', 'w_raceBothArrive', 'w_olderYoungerOverlap', 'w_startRefusedOverlap', 'w_mergeRefusedOlder',
    'w_mergeLanded', 'w_mergeReopened', 'w_mergeAlreadyCleanup',
  ] },
  { step: 'step', samples: 3000, steps: 150, names: [
    'w_crashHoldingStart', 'w_crashHoldingRepo', 'w_crashHoldingMerge', 'w_crashHoldingWt', 'w_takeoverStart', 'w_takeoverRepo',
    'w_takeoverMerge', 'w_takeoverWt', 'w_closeBusy', 'w_restart', 'w_pendingRerun', 'w_removeRefusedRunning',
    'w_raceReportsBusy', 'w_raceReportsBusyAdvance',
  ] },
];
// w_mergeLandedAfterReopen is covered by mergeReopenedThenLandedTest in scenarios.qnt.
for (const { step, samples, steps, names } of runs) {
  for (const name of names) {
    const { result, names: checked, example } = await simulateQuint({ file, main, step, samples, steps, seed: '1', names: [name] }, timeout);
    const witness = name.startsWith('w_');
    const completed = checked.includes(name);
    let label: string = result;
    if (result === 'PASS' || result === 'VIOLATED') {
      label = !completed ? 'ERROR' : result === 'PASS' ? witness ? 'NOT REACHED' : 'holds' : witness ? 'reached' : 'VIOLATED';
    }
    const failed = label === 'ERROR' || label === 'TIMEOUT';
    if (failed) process.exitCode = 1;
    const detail = example || 'Quint did not confirm the requested property';
    console.log(`${label.padEnd(11)} ${name}   (${step}, ${samples}x${steps})${failed ? `: ${detail}` : ''}`);
  }
}

// Stops a spec CLI at a named filesystem step of taking a test turn, so a test can order concurrent runs.
// Each named point stops the process once: it writes "paused-<run>-<point>" and sends itself SIGSTOP; the
// test resumes it with SIGCONT. "gate" stops before a run takes the turn gate; "requested" stops after a run has
// published a turn request, once the test has written "armed-<run>-requested". Gate collisions are logged as
// "collided-<run>-<n>" without stopping.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join } from 'node:path';

const state = process.env.SPEC_FIXTURE_PAUSE_DIR;
const run = process.env.SPEC_FIXTURE_TURN_NAME;

if (state && run && /main\.ts$/.test(process.argv[1] ?? '')) {
  const points = new Set((process.env.SPEC_FIXTURE_PAUSE_AT ?? '').split(',').filter(Boolean));
  let collisions = 0;
  const pause = (point) => {
    if (!points.delete(point)) return;
    fs.writeFileSync(join(state, `paused-${run}-${point}`), String(process.pid));
    process.kill(process.pid, 'SIGSTOP');
  };
  const rename = fs.renameSync;
  fs.renameSync = function renameSync(from, to) {
    const source = basename(String(from));
    const target = basename(String(to));
    if (basename(dirname(String(to))) === 'spec-test-runs' && source.startsWith('.tmp-') && /^\d+$/.test(target)) pause('publish');
    const displacing = source === '.turn-gate' && target.includes('-stale-');
    if (displacing) pause('displace');
    if (target === '.turn-gate' && source.startsWith('.turn-gate-')) pause('gate');
    let result;
    try {
      result = rename.call(this, from, to);
    } catch (error) {
      if (target === '.turn-gate' && ['EEXIST', 'ENOTEMPTY'].includes(error?.code)) {
        collisions += 1;
        fs.writeFileSync(join(state, `collided-${run}-${collisions}`), '');
      }
      throw error;
    }
    if (displacing) pause('displaced');
    // "requested" stops only once the test has armed it, so a run's later request can be told from its first.
    const requested = basename(dirname(String(to))) === 'spec-test-requests' && /^\d+$/.test(target);
    if (requested && fs.existsSync(join(state, `armed-${run}-requested`))) pause('requested');
    return result;
  };
  const mkdtemp = fs.mkdtempSync;
  fs.mkdtempSync = function mkdtempSync(prefix, ...rest) {
    if (basename(String(prefix)) === 'spec-tests-') pause('before-test');
    return mkdtemp.call(this, prefix, ...rest);
  };
  syncBuiltinESMExports();
}

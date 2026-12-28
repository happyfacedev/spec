import { appendFileSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { setImmediate } from 'node:timers';

if (process.env.SPEC_FIXTURE_TURN_CLOCK) {
  const sample = () => JSON.parse(readFileSync(process.env.SPEC_FIXTURE_TURN_CLOCK, 'utf8'));
  os.loadavg = () => {
    const reading = sample();
    appendFileSync(process.env.SPEC_FIXTURE_TURN_CLOCK + '.samples', reading.now + '\n');
    return reading.load;
  };
  Object.defineProperty(performance, 'now', { value: () => sample().now });
} else {
  os.loadavg = () => [0, 0, 0];
}
syncBuiltinESMExports();

if (process.env.SPEC_FIXTURE_PERSON) {
  for (const stream of [process.stdin, process.stderr]) Object.defineProperty(stream, 'isTTY', { value: true });
}

if (process.env.SPEC_FIXTURE_STOP_AT && /(?:main\.ts|pinned\.cjs)$/.test(process.argv[1] ?? '')) {
  const write = process.stderr.write;
  let stopped = false;
  let notice = '';
  process.stderr.write = function (chunk, ...args) {
    const written = write.call(this, chunk, ...args);
    if (!stopped) {
      notice += String(chunk);
      if (notice.includes(process.env.SPEC_FIXTURE_STOP_AT)) {
        stopped = true;
        setImmediate(() => process.kill(process.pid, 'SIGSTOP'));
      } else {
        notice = notice.slice(notice.lastIndexOf('\n') + 1);
      }
    }
    return written;
  };
}

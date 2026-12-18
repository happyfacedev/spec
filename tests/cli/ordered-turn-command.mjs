import fs from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { clearInterval, setInterval } from 'node:timers';

const [state, report, filter] = process.argv.slice(2);
const name = process.env.SPEC_FIXTURE_TURN_NAME;
const started = fs.readdirSync(state).filter((entry) => entry.startsWith('start-' + name + '-'));
const event = name + '-' + (started.length + 1);
const snapshot = {
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  filter,
  limit: process.env.SPEC_TEST_TIMEOUT_MS,
  workers: process.env.SPEC_TEST_MAX_WORKERS,
  vitestWorkers: process.env.VITEST_MAX_WORKERS,
};
const marker = join(state, 'start-' + event);
fs.writeFileSync(marker + '.tmp', JSON.stringify(snapshot));
fs.renameSync(marker + '.tmp', marker);

const response = join(state, 'finish-' + event);
const timer = setInterval(() => {
  if (!fs.existsSync(response) && !fs.existsSync(join(state, 'finish-all'))) return;
  clearInterval(timer);
  const status = fs.existsSync(response) ? fs.readFileSync(response, 'utf8') : 'passed';
  fs.writeFileSync(report, JSON.stringify({
    testResults: [{ assertionResults: [{ title: 'PRV-001/S1 Streams tokens', status }] }],
  }));
  process.exitCode = status === 'passed' ? 0 : 1;
}, 10);

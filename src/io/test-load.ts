import { loadavg, platform } from 'node:os';
import type { TestLoadConfig } from '../core/schemas';
import { displayTestLoad, type TestLoadSample } from '../core/test-report';

export function lowerMilliseconds(environment: NodeJS.ProcessEnv, key: string, defaultValue: number): number {
  const setting = environment[key];
  if (setting === undefined || !/^[0-9]+$/.test(setting)) return defaultValue;
  const value = Number(setting);
  return Number.isSafeInteger(value) && value > 0 && value < defaultValue ? value : defaultValue;
}

export function hasLoadThreshold(config: TestLoadConfig | undefined): config is TestLoadConfig {
  return config?.max1m !== undefined || config?.max5m !== undefined;
}

export function sampleTestLoad(): TestLoadSample | null {
  if (platform() === 'win32') return null;
  const [one, five] = loadavg() as [number, number, number];
  return [one, five];
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    signal.addEventListener('abort', wake, { once: true });
  });
}

/** Wait on a monotonic clock. A notice between polls uses the last available sample. */
export async function waitForTestLoad(
  config: TestLoadConfig | undefined,
  environment: NodeJS.ProcessEnv,
  write: (text: string) => void,
  signal: AbortSignal,
  alreadyWaitedSeconds = 0,
): Promise<number> {
  const interrupted = () => signal.aborted;
  if (!hasLoadThreshold(config) || config.maxWaitSeconds === 0 || interrupted()) return 0;
  const { max1m, max5m, maxWaitSeconds = 3600 } = config;
  const alreadyWaited = alreadyWaitedSeconds * 1000;
  const cap = maxWaitSeconds * 1000 - alreadyWaited;
  if (cap <= 0) return 0;
  const pollInterval = lowerMilliseconds(environment, 'SPEC_TEST_LOAD_POLL_INTERVAL_MS', 15_000);
  const noticeInterval = lowerMilliseconds(environment, 'SPEC_TEST_LOAD_NOTICE_INTERVAL_MS', 60_000);
  const started = performance.now();
  const exceeded = ([one, five]: TestLoadSample) => (max1m !== undefined && one > max1m)
    || (max5m !== undefined && five > max5m);
  let load = sampleTestLoad();
  if (load === null || !exceeded(load)) return 0;

  let poll = pollInterval;
  let notice = noticeInterval - alreadyWaited % noticeInterval;
  let elapsed = performance.now() - started;
  while (!interrupted()) {
    await sleep(Math.max(0, Math.min(poll, notice, cap) - elapsed), signal);
    elapsed = performance.now() - started;
    if (interrupted()) break;
    const atDeadline = elapsed >= cap;
    if (elapsed >= poll || atDeadline) {
      load = sampleTestLoad();
      if (load === null || !exceeded(load)) break;
      poll = (Math.floor(elapsed / pollInterval) + 1) * pollInterval;
    }
    const total = alreadyWaited + elapsed;
    const seconds = Math.floor(total / 1000);
    if (atDeadline) {
      write(`load wait limit reached after ${seconds}s; starting tests anyway\n`);
      break;
    }
    if (elapsed >= notice) {
      write(`waiting for load ${displayTestLoad(load)} to fall below ${max1m ?? 'off'}/${max5m ?? 'off'} (${seconds}s waited)\n`);
      notice = (Math.floor(total / noticeInterval) + 1) * noticeInterval - alreadyWaited;
    }
  }
  return elapsed / 1000;
}

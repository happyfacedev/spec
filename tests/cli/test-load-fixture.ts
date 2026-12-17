import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import { REPO, tempDir } from '../helpers';

export const loadPoll = 'SPEC_TEST_LOAD_POLL_INTERVAL_MS';
export const loadNotice = 'SPEC_TEST_LOAD_NOTICE_INTERVAL_MS';
export const loadLines = (stderr: string) => stderr.split('\n').filter((s) => /^(?:waiting for load |load wait limit reached )/.test(s));
export const startLoadLines = (stderr: string) => stderr.split('\n').filter((s) => s.startsWith('test start load '));
export const testTimingLines = (stderr: string) => stderr.split('\n').filter((s) => s.startsWith('ran '));

export function virtualLoad(sample: () => [number, number, number], platform: NodeJS.Platform = process.platform) {
  const loadavg = vi.spyOn(os, 'loadavg').mockImplementation(sample);
  const osPlatform = vi.spyOn(os, 'platform').mockReturnValue(platform);
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform');
  if (!descriptor) throw new Error('Node has no process.platform descriptor');
  Object.defineProperty(process, 'platform', { ...descriptor, value: platform });
  syncBuiltinESMExports();
  return () => {
    loadavg.mockRestore();
    osPlatform.mockRestore();
    Object.defineProperty(process, 'platform', descriptor);
    syncBuiltinESMExports();
  };
}

export function loadClock() {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'hrtime', 'setTimeout', 'clearTimeout'] });
  return () => vi.useRealTimers();
}

export function childLoad(initial: [number, number, number]) {
  const file = join(tempDir('spec-load-source-'), 'sample.json');
  writeFileSync(file, JSON.stringify(initial));
  return {
    file,
    env: {
      NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import=' + JSON.stringify(join(REPO, 'tests/cli/test-load-preload.mjs'))]
        .filter(Boolean).join(' '),
      SPEC_FIXTURE_LOAD_FILE: file,
    },
  };
}

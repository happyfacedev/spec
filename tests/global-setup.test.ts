import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { installPinnedCli, tempDir } from './helpers';

it('puts a fixture CLI’s compile cache in the suite run folder, not the default temp cache', () => {
  const cache = join(dirname(process.env['SPEC_TMP_MANIFEST'] ?? ''), 'node-compile-cache');
  expect(process.env.NODE_COMPILE_CACHE).toBe(cache);
  expect(process.env.NODE_DISABLE_COMPILE_CACHE).toBeUndefined();

  const tmp = tempDir('spec-compile-cache-');
  installPinnedCli(tmp);
  const countEntries = () => existsSync(cache)
    ? readdirSync(cache, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length
    : 0;
  const before = countEntries();

  const out = execFileSync(process.execPath, [join(tmp, '.spec/bin/spec'), '--version'], {
    env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp },
    encoding: 'utf8',
  });

  expect(out).toMatch(/^spec /);
  expect(countEntries()).toBeGreaterThan(before);
  expect(existsSync(join(tmp, 'node-compile-cache'))).toBe(false);
});

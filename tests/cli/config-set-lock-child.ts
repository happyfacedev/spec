// Probe the real file operations rather than replacing the Git lock or delaying CLI calls.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, isAbsolute, join, relative } from 'node:path';

const [phase, root, common, control, ...args] = process.argv.slice(2);
if (!phase || !root || !common || !control || args.length < 2) throw new Error('missing config-set probe arguments');

const early = phase === 'early-refusal';
const config = join(root, args.includes('--local') ? 'config.local.json' : 'config.json');
const matches = (file: unknown) => typeof file === 'string' && file === config;
const inCommon = (file: string) => {
  const part = relative(common, file);
  return part !== '' && !part.startsWith('..') && !isAbsolute(part);
};
const send = (message: object) => process.send?.(message);
const wait = (name: string, observations: object) => {
  send({ event: name, ...observations });
  const flag = join(control, name);
  const wake = new Int32Array(new SharedArrayBuffer(4));
  const until = Date.now() + 30_000;
  // The marker releases the barrier; this interval only polls for it.
  while (!fs.existsSync(flag)) {
    if (Date.now() >= until) throw new Error(`unreleased test barrier: ${name}`);
    Atomics.wait(wake, 0, 0, 10);
  }
};

let lock: string | null = null;
let readBeforeLock = false;
let waiting = false;
let readUnderLock = false;
let beforeWrite = false;
let releasedBeforeWrite = false;
const { linkSync, lstatSync, readFileSync, writeFileSync, renameSync, rmSync, unlinkSync } = fs;

Object.assign(fs, {
  lstatSync: (path: Parameters<typeof fs.lstatSync>[0], opts?: Parameters<typeof fs.lstatSync>[1]) => {
    if (early && matches(path)) send({ event: 'target-checked' });
    return lstatSync(path, opts);
  },
});

function removing(path: unknown) {
  if (lock !== null && path === lock && !beforeWrite) releasedBeforeWrite = true;
}
fs.rmSync = (path, opts) => {
  removing(path);
  rmSync(path, opts);
};
fs.unlinkSync = (path) => {
  removing(path);
  unlinkSync(path);
};

fs.linkSync = (src, dst) => {
  const candidate = typeof dst === 'string' && inCommon(dst) ? dst : null;
  if (early && candidate !== null) send({ event: 'lock-attempt', lock: candidate });
  try {
    linkSync(src, dst);
    if (candidate !== null) lock = candidate;
  } catch (error) {
    if (candidate !== null && !early && phase !== 'first' && !waiting && (error as NodeJS.ErrnoException).code === 'EEXIST') {
      waiting = true;
      wait('contended', { lock: candidate, readBeforeLock });
    }
    throw error;
  }
};

fs.readFileSync = ((path: Parameters<typeof fs.readFileSync>[0], opts?: Parameters<typeof fs.readFileSync>[1]) => {
  if (early && matches(path)) send({ event: 'target-read' });
  const content = readFileSync(path, opts);
  if (matches(path)) {
    if (lock === null || !fs.existsSync(lock)) readBeforeLock = true;
    else if (phase !== 'first' && !readUnderLock) {
      readUnderLock = true;
      const observation = { config: String(content) };
      if (phase === 'expire-after-read') wait('read', observation);
      else send({ event: 'read', ...observation });
    }
  }
  return content;
}) as typeof fs.readFileSync;

function atWrite(path: unknown) {
  if (beforeWrite || !matches(path)) return;
  beforeWrite = true;
  const observation = { lock: lock && fs.existsSync(lock) ? lock : null, readBeforeLock, releasedBeforeWrite };
  if (phase === 'first') wait('write', observation);
  else send({ event: 'write', ...observation });
}
fs.writeFileSync = (file, data, opts) => {
  atWrite(file);
  writeFileSync(file, data, opts);
  if (phase === 'expire-before-publish' && typeof file === 'string' && dirname(file) === root && !matches(file)) {
    // The pre-write check has passed and the replacement exists, but it has not been published.
    wait('staged', { temporary: file, lock });
  }
};
fs.renameSync = (from, to) => {
  atWrite(to);
  renameSync(from, to);
};
syncBuiltinESMExports();

const { run } = await import('../../src/cli/run');
const out = await run({
  argv: ['config', 'set', ...args, '--root', root],
  cwd: process.cwd(), env: early ? { SPEC_CONFIG_LOCK_TIMEOUT_MS: '250' } : {}, scriptPath: undefined,
  now: () => early ? '2026-10-27T12:00:00.000Z' : readFileSync(join(control, phase === 'first' ? 'first-clock' : 'second-clock'), 'utf8'),
});
process.stdout.write(out.stdout);
process.stderr.write(out.stderr);
process.exitCode = out.code;

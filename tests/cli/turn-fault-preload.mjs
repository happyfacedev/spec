// Injects faults into a spec CLI's test-turn steps, steered by files the test writes in SPEC_FIXTURE_FAULT_DIR
// for the run named by SPEC_FIXTURE_TURN_NAME, so a test can order and break those steps without sleeping:
// - "ps-<run>" holds how the run's waiting-process inspection ends: "timeout" (deadline, no output), "error" (ps
//   could not run), "nonzero" (exit 1 with partial output), "overflow" (output limit, truncated output) or
//   "hide <pid>" (a completed snapshot without <pid>'s registration helper). Without the file ps runs as it is.
//   Each inspection appends its mode ("real" without the file) to "inspected-<run>".
// - "armed-<run>-mark-read": after each read of a passed mark's contents the run writes "paused-<run>-mark-read"
//   and stops itself with SIGSTOP; the test removes that file and resumes it with SIGCONT.
// - "fail-release-<run>": removing or moving the run's own held record or acquisition file fails with EACCES;
//   each refusal appends a line to "release-failed-<run>".
// - Each attempt to publish a passed mark appends "<pid> ok" or "<pid> failed" to "published-<run>".
// - SPEC_FIXTURE_REQUEST_TIME: the shared monotonic clock reads that whole millisecond, so runs can tie their
//   request times.
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join } from 'node:path';

const state = process.env.SPEC_FIXTURE_FAULT_DIR;
const run = process.env.SPEC_FIXTURE_TURN_NAME;

if (state && run && /main\.ts$/.test(process.argv[1] ?? '')) {
  const file = (name) => join(state, name);
  const { existsSync, readFileSync, appendFileSync, writeFileSync } = fs;

  if (process.env.SPEC_FIXTURE_REQUEST_TIME) {
    const tied = BigInt(process.env.SPEC_FIXTURE_REQUEST_TIME) * 1_000_000n;
    process.hrtime.bigint = () => tied;
  }

  const spawnSync = childProcess.spawnSync;
  childProcess.spawnSync = function faultySpawnSync(command, args, options) {
    const inspection = /(?:^|\/)ps$/.test(String(command)) && Array.isArray(args) && args.includes('command=');
    if (!inspection) return spawnSync.call(this, command, args, options);
    const mode = existsSync(file(`ps-${run}`)) ? readFileSync(file(`ps-${run}`), 'utf8').trim() : 'real';
    appendFileSync(file(`inspected-${run}`), mode + '\n');
    const result = (fields) => ({ pid: 0, signal: null, stderr: '', ...fields, output: [null, fields.stdout, fields.stderr ?? ''] });
    const real = () => spawnSync.call(this, command, args, options);
    const partial = () => String(real().stdout ?? '').split('\n').slice(0, 3).join('\n');
    const failure = (code, message) => Object.assign(new Error(message), { code, errno: -1, syscall: 'spawnSync ' + command });
    switch (mode.split(' ')[0]) {
      case 'timeout':
        return result({ error: failure('ETIMEDOUT', `spawnSync ${command} ETIMEDOUT`), status: null, signal: 'SIGTERM', stdout: '' });
      case 'error':
        return result({ error: failure('EAGAIN', `spawnSync ${command} EAGAIN`), status: null, stdout: '' });
      case 'nonzero':
        return result({ status: 1, stdout: partial(), stderr: 'ps: cannot read the process table\n' });
      case 'overflow':
        return result({ error: failure('ENOBUFS', `spawnSync ${command} ENOBUFS`), status: null, signal: 'SIGTERM', stdout: partial() });
      case 'hide': {
        const hidden = ` spec-test-turn-request ${mode.split(' ')[1]} `;
        const listing = real();
        const stdout = String(listing.stdout).split('\n').filter((line) => !line.includes(hidden)).join('\n');
        return { ...listing, stdout, output: [null, stdout, listing.stderr] };
      }
      default:
        return real();
    }
  };

  const isMark = (path) => basename(dirname(String(path))) === 'spec-test-requests' && /^\d+\.passed$/.test(basename(String(path)));
  const marks = new Map();
  const openSync = fs.openSync;
  fs.openSync = function faultyOpenSync(path, ...rest) {
    const fd = openSync.call(this, path, ...rest);
    if (typeof path === 'string' && isMark(path)) marks.set(fd, path);
    return fd;
  };
  const closeSync = fs.closeSync;
  fs.closeSync = function faultyCloseSync(fd, ...rest) {
    marks.delete(fd);
    return closeSync.call(this, fd, ...rest);
  };
  const readFile = fs.readFileSync;
  fs.readFileSync = function faultyReadFileSync(source, ...rest) {
    const contents = readFile.call(this, source, ...rest);
    const mark = typeof source === 'number' ? marks.has(source) : isMark(source);
    if (mark && existsSync(file(`armed-${run}-mark-read`))) {
      writeFileSync(file(`paused-${run}-mark-read`), String(process.pid));
      process.kill(process.pid, 'SIGSTOP');
    }
    return contents;
  };

  const ownTurnFile = (path) => basename(dirname(String(path))) === 'spec-test-runs'
    && new RegExp(`^${process.pid}(?:\\.acquisition)?$`).test(basename(String(path)));
  const refuse = (path) => {
    if (!ownTurnFile(path) || !existsSync(file(`fail-release-${run}`))) return;
    appendFileSync(file(`release-failed-${run}`), basename(String(path)) + '\n');
    throw Object.assign(new Error(`EACCES: permission denied, unlink '${path}'`), { code: 'EACCES', errno: -13, syscall: 'unlink', path });
  };
  for (const name of ['rmSync', 'unlinkSync']) {
    const original = fs[name];
    fs[name] = function faultyRemove(path, ...rest) {
      refuse(path);
      return original.call(this, path, ...rest);
    };
  }
  const renameSync = fs.renameSync;
  fs.renameSync = function faultyRename(from, to) {
    refuse(from);
    return renameSync.call(this, from, to);
  };

  // Each attempt to publish a passed mark, by writing, moving, linking or copying a file into place.
  const publishing = (name, position) => {
    const original = fs[name];
    fs[name] = function publishMark(...args) {
      const target = args[position];
      if (typeof target !== 'string' || !isMark(target)) return original.apply(this, args);
      const pid = basename(target).slice(0, -'.passed'.length);
      try {
        const result = original.apply(this, args);
        appendFileSync(file(`published-${run}`), `${pid} ok\n`);
        return result;
      } catch (error) {
        appendFileSync(file(`published-${run}`), `${pid} failed\n`);
        throw error;
      }
    };
  };
  publishing('writeFileSync', 0);
  publishing('renameSync', 1);
  publishing('linkSync', 1);
  publishing('copyFileSync', 1);
  syncBuiltinESMExports();
}

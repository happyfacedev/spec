import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, trackChild } from '../helpers';
import { testGitEnv } from '../git-environment';

export function observeAdvance(
  project: string, startLock: string, scratch: string, args: string[], input = '', env: NodeJS.ProcessEnv = process.env,
) {
  const preload = join(scratch, 'observe-start-lock.cjs');
  // Report only after a genuine failed link to this ticket's lock and a scheduled retry.
  // An immediate busy refusal sees EEXIST too, but never schedules the retry.
  writeFileSync(preload, [
    'const fs = require("node:fs");',
    'const { syncBuiltinESMExports } = require("node:module");',
    `const startLock = ${JSON.stringify(startLock)};`,
    'const link = fs.linkSync;',
    'const schedule = global.setTimeout;',
    'let contended = false;',
    'fs.linkSync = function (from, to) {',
    '  try { return link(from, to); }',
    '  catch (error) { if (to === startLock && error.code === "EEXIST") contended = true; throw error; }',
    '};',
    'syncBuiltinESMExports();',
    'global.setTimeout = function (...args) {',
    '  if (contended) { contended = false; process.send("waiting-for-start-lock"); }',
    '  return schedule(...args);',
    '};',
    '',
  ].join('\n'));
  const child = trackChild(spawn(process.execPath, [
    '--require', preload, '--import', import.meta.resolve('tsx'), join(REPO, 'src/cli/main.ts'), ...args,
  ], { cwd: project, env: testGitEnv(env), stdio: ['pipe', 'pipe', 'pipe', 'ipc'], signal: AbortSignal.timeout(30_000) }));
  const { stdin: childIn, stdout: childOut, stderr: childErr } = child;
  if (!childIn || !childOut || !childErr) throw new Error('test advance subprocess is missing its pipes');
  let stdout = '';
  let stderr = '';
  childOut.on('data', (data: Buffer) => { stdout += data.toString(); });
  childErr.on('data', (data: Buffer) => { stderr += data.toString(); });
  child.on('error', (error) => { stderr += error.message; });
  childIn.on('error', (error) => { stderr += error.message; });
  childIn.end(input);
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((settle) => {
    child.once('close', (code) => { settle({ code, stdout, stderr }); });
  });
  const waiting = new Promise<'waiting'>((settle) => {
    child.on('message', (message) => { if (message === 'waiting-for-start-lock') settle('waiting'); });
  });
  const observation = Promise.race([waiting, done.then(() => 'exited' as const)]);
  return { child, done, observation };
}

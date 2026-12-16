import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tempDir, trackChild } from '../helpers';
import { testGitEnv } from '../git-environment';

interface ProbeEvent {
  event: string;
  lock?: string | null;
  readBeforeLock?: boolean;
  releasedBeforeWrite?: boolean;
  config?: string;
  temporary?: string;
}

export function configProbe(cwd: string, root: string, common: string, control: string, phase: string, ...args: string[]) {
  const child = trackChild(spawn(process.execPath, [
    '--import', import.meta.resolve('tsx'), join(REPO, 'tests/cli/config-set-lock-child.ts'), phase, root, common, control, ...args,
  ], { env: testGitEnv(), cwd, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], signal: AbortSignal.timeout(phase === 'early-refusal' ? 15_000 : 45_000) }));
  if (!child.stderr) throw new Error('config-set probe is missing stderr');
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (data: string) => { stderr += data; });
  child.on('error', (error) => { stderr += error.message; });
  child.stdout?.resume();
  const messages = new Map<string, ProbeEvent>();
  const listeners = new Map<string, (message: ProbeEvent) => void>();
  child.on('message', (message: ProbeEvent) => {
    messages.set(message.event, message);
    listeners.get(message.event)?.(message);
  });
  const done = new Promise<{ code: number | null; stderr: string }>((resolve) => {
    child.once('close', (code) => { resolve({ code, stderr }); });
  });
  async function reached(event: string) {
    const seen = await Promise.race([
      new Promise<ProbeEvent>((resolve) => {
        const earlier = messages.get(event);
        if (earlier) resolve(earlier);
        else listeners.set(event, resolve);
      }),
      done.then((out) => ({ exited: out })),
    ]);
    if ('exited' in seen) throw new Error(`config set exited before the ${event} barrier: ${JSON.stringify(seen.exited)}`);
    return seen;
  }
  return { child, reached, done, observed: (event: string) => messages.get(event) };
}

/** Observe attempted config reads and lock acquisition even when the command later refuses. */
export async function earlyConfigSet(cwd: string, repo: string, ...args: string[]) {
  const probe = configProbe(cwd, realpathSync(join(cwd, 'spec')), realpathSync(join(repo, '.git')),
    tempDir('prop175-early-check-'), 'early-refusal', ...args);
  const out = await probe.done;
  return {
    ...out,
    lockAttempt: probe.observed('lock-attempt')?.lock,
    targetChecked: probe.observed('target-checked') !== undefined,
    targetRead: probe.observed('target-read') !== undefined,
  };
}

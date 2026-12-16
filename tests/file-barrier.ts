import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { onTestFinished, vi } from 'vitest';

const quote = (path: string) => "'" + path.replaceAll("'", "'\\''") + "'";

/** A one-shot barrier for a shell fixture. Both markers persist until the test's directory is cleaned up. */
export function fileBarrier(directory: string, name?: string) {
  const prefix = name === undefined ? '' : `${name}-`;
  const readyPath = join(directory, `${prefix}ready`);
  const releasePath = join(directory, `${prefix}release`);
  const release = () => { writeFileSync(releasePath, ''); };
  onTestFinished(release);

  const pauseInShell = `touch ${quote(readyPath)} || exit 1\nwhile [ ! -e ${quote(releasePath)} ]; do sleep 0.025; done`;
  const waitUntilReady = (message: string, { timeout = 30_000, exited }: { timeout?: number; exited?: () => boolean } = {}) =>
    vi.waitFor(() => {
      if (exited?.()) return false;
      if (!existsSync(readyPath)) throw new Error(message);
      return true;
    }, { interval: 25, timeout });

  return { readyPath, pauseInShell, waitUntilReady, release };
}

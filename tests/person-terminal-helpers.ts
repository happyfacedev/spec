// INS-025/R4: a request is a person's only with no agent environment marker and with both standard
// input and standard error on a terminal. Tests run without a terminal, so in-process CLI calls set
// the streams' isTTY for the call's duration; calls in one file run one at a time.
import { testGitEnv } from './git-environment';

/** The environment markers INS-025/R4 names as agent signals. */
export const AGENT_MARKERS = ['ASTRO_HOOK', 'ASTRO_RUN_ID', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'] as const;

/** `env` without any agent marker, as a person's own shell would have it. */
export function personEnv(env: NodeJS.ProcessEnv = testGitEnv()): NodeJS.ProcessEnv {
  const clean = { ...env };
  for (const name of AGENT_MARKERS) Reflect.deleteProperty(clean, name);
  return clean;
}

/** Run `action` while standard input and standard error report the given terminal state. */
export async function withTerminal<T>(terminal: { stdin: boolean; stderr: boolean }, action: () => Promise<T>): Promise<T> {
  const streams = [[process.stdin, terminal.stdin], [process.stderr, terminal.stderr]] as const;
  const previous = streams.map(([stream]) => Object.getOwnPropertyDescriptor(stream, 'isTTY'));
  for (const [stream, value] of streams) Object.defineProperty(stream, 'isTTY', { value, configurable: true });
  try {
    return await action();
  } finally {
    streams.forEach(([stream], index) => {
      const descriptor = previous[index];
      if (descriptor) Object.defineProperty(stream, 'isTTY', descriptor);
      else Reflect.deleteProperty(stream, 'isTTY');
    });
  }
}

/** Run `action` as the person at their own interactive terminal. */
export function asPerson<T>(action: () => Promise<T>): Promise<T> {
  return withTerminal({ stdin: true, stderr: true }, action);
}

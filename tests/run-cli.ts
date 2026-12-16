import { testGitEnv } from './git-environment';

/** Run command behavior directly, with the launcher path and output channels a CLI call would get. */
export async function runCli(cwd: string, scriptPath: string, argv: string[], env = testGitEnv()) {
  const { run } = await import('../src/cli/run');
  let stderr = '';
  const out = await run({ argv, env, cwd, scriptPath, stdin: () => Promise.resolve(''), stderr: (text) => { stderr += text; } });
  return { status: out.code, stdout: out.stdout, stderr: stderr + out.stderr };
}

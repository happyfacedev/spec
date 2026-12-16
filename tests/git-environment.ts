import { gitEnvironment } from '../src/io/git-environment';

/** Build a child environment that cannot redirect Git away from the test checkout. */
export function testGitEnv(inherited: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return gitEnvironment('target', inherited);
}

/** Clear the live environment before Vitest starts workers or a worker loads tests. */
export function clearTestGitEnv(): void {
  const clean = testGitEnv();
  for (const name of Object.keys(process.env)) {
    if (!Object.hasOwn(clean, name)) Reflect.deleteProperty(process.env, name);
  }
}

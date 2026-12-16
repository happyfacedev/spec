/** Git exports these to hooks and commands such as bisect run. They belong to its checkout. */
const repositoryVariables = new Set([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE',
  'GIT_CEILING_DIRECTORIES',
  'GIT_DISCOVERY_ACROSS_FILESYSTEM',
  'GIT_PREFIX',
  'GIT_GRAFT_FILE',
  'GIT_SHALLOW_FILE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_REPLACE_REF_BASE',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_QUARANTINE_PATH',
]);

/** Use Git's hook context, or let Git discover the checkout from the child's working directory. */
export function gitEnvironment(mode: 'hook' | 'target', inherited: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (mode === 'hook') return inherited;
  const env = { ...inherited };
  for (const name of Object.keys(env)) {
    if (repositoryVariables.has(name) || /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(name)) Reflect.deleteProperty(env, name);
  }
  return env;
}

// Path globs for config.json: `**` crosses directories,
// `*` and `?` stay within one segment. Paths are POSIX and relative to the project root.

const cache = new Map<string, RegExp>();

export function globToRegExp(glob: string): RegExp {
  const hit = cache.get(glob);
  if (hit) return hit;
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] ?? '';
    if (c === '*' && glob[i + 1] === '*') {
      // `**/` matches zero or more directories; a trailing `**` matches everything below.
      if (glob[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  // `s`: a path may hold a newline, and `.` would stop at it.
  const out = new RegExp(`^${re}$`, 's');
  cache.set(glob, out);
  return out;
}

export const matchesGlob = (path: string, glob: string): boolean => globToRegExp(glob).test(path);
export const matchesAny = (path: string, globs: readonly string[]): boolean => globs.some((g) => matchesGlob(path, g));

/** The spec root and any other spec-owned paths in the project (PIP-005/R5). */
export function isSpecPath(path: string, prefix: string, globs: readonly string[] = []): boolean {
  return (prefix !== '' && (path === prefix || path.startsWith(prefix + '/'))) || matchesAny(path, globs);
}

/** A config glob must stay within the project and use the path spelling matched by the CLI. */
export function isProjectRelativeGlob(glob: string): boolean {
  return glob !== ''
    && !glob.startsWith('/')
    && !/^[A-Za-z]:/.test(glob)
    && !glob.includes('\\')
    && glob.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

// Spec's own machinery (TKT-001/R15): the files a task may name in touches instead of units.
const IN_PROJECT = /^(?:AGENTS\.md|CLAUDE\.md|\.gitattributes|\.gitignore|(?:\.spec\/bin|\.claude)(?:\/.+)?)$/s;
const IN_SPEC_ROOT = /^(?:config\.json|roles(?:\/.+)?)$/s;
const IN_ANY_FOLDER = /(?:^|\/)(?:config\.json|roles(?:\/.+)?)$/s;

/** `specFolder` is the spec root relative to the project root; left out, any folder may be the spec root. */
export function isMachinery(path: string, specFolder?: string): boolean {
  if (!isProjectRelativeGlob(path)) return false;
  if (IN_PROJECT.test(path)) return true;
  if (specFolder === undefined) return IN_ANY_FOLDER.test(path);
  const prefix = specFolder === '' || specFolder === '.' ? '' : `${specFolder}/`;
  return path.startsWith(prefix) && IN_SPEC_ROOT.test(path.slice(prefix.length));
}

/** A spec root and the project it describes, both relative to the ticket's project. */
export interface SpecRoot {
  readonly folder: string;
  readonly project: string;
}

const pathBelow = (folder: string, path: string): string | null =>
  folder === '' || folder === '.' ? path : path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : null;

/** PIP-071/R3: whether a changed path is machinery of one of these spec roots. Inside a root only its config and roles count. */
export function isRootMachinery(path: string, roots: readonly SpecRoot[]): boolean {
  const inRoots = roots.map(({ folder }) => pathBelow(folder, path)).filter((rest) => rest !== null);
  if (inRoots.some((rest) => IN_SPEC_ROOT.test(rest))) return true;
  // A spec root that is the whole project (its folder is ".") still holds the project's own files.
  if (inRoots.some((rest) => rest !== path)) return false;
  return roots.some(({ project }) => IN_PROJECT.test(pathBelow(project, path) ?? ''));
}

/** An entry covers itself and, for a folder, everything in it. */
export const coversPath = (entries: readonly string[], path: string): boolean =>
  entries.some((entry) => path === entry || path.startsWith(`${entry}/`));

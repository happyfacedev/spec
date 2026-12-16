import { PATTERNS } from '../core/ids';
import { parseDecision } from '../core/parse/units';
import { relativeInside } from './fs';
import { git } from './git';

/** Resolve against a fixed parent, reading Git objects rather than a checkout or a mutable ref. */
export function closeResolution(root: string, specRoot: string, parent: string, value: string): string | null {
  const read = (args: string[]) => git(root, ['--no-replace-objects', ...args]);
  if (PATTERNS.decision.test(value)) {
    const spec = relativeInside(specRoot, root);
    if (spec === null) return null;
    const dir = spec === '' ? 'decisions' : `${spec}/decisions`;
    const list = read(['ls-tree', '-z', `${parent}:./${dir}`]);
    if (list.code !== 0) return null;
    for (const entry of list.stdout.split('\0')) {
      const match = /^100(?:644|755) blob ([a-f0-9]+)\t(.+\.md)$/.exec(entry);
      if (!match?.[1] || !match[2] || (match[2] !== `${value}.md` && !match[2].startsWith(`${value}-`))) continue;
      const blob = read(['cat-file', 'blob', match[1]]);
      if (blob.code !== 0) continue;
      const { decision, findings } = parseDecision(`decisions/${match[2]}`, blob.stdout);
      if (decision.id === value && !findings.some((f) => f.severity === 'error')) return value;
    }
    return null;
  }

  if (!/^[0-9a-f]{4,64}$/i.test(value)) return null;
  const normalized = value.toLowerCase();
  // --disambiguate searches objects only (never refs), and does not peel a tag or hide a non-commit collision.
  const list = read(['rev-parse', `--disambiguate=${normalized}`]);
  const ids = list.stdout.trim().split('\n').filter(Boolean);
  const object = ids.includes(normalized) ? normalized : ids.length === 1 ? ids[0] : undefined;
  if (list.code !== 0 || object === undefined || !PATTERNS.objectId.test(object)) return null;
  const kind = read(['cat-file', '-t', object]);
  return kind.code === 0 && kind.stdout.trim() === 'commit' && read(['merge-base', '--is-ancestor', object, parent]).code === 0 ? object : null;
}

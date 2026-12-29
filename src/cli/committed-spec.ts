import { relative } from 'node:path';
import { parseSpec } from '../core/parse/spec';
import { buildIndex } from '../core/units';
import { filesAt, git } from '../io/git';
import { realPath, toPosix } from '../io/fs';
import type { Workspace } from '../io/workspace';

export const specFolder = (ws: Workspace): string => toPosix(relative(realPath(ws.projectRoot), realPath(ws.specRoot))) || '.';

export function committedSpec(project: string, folder: string, commit: string) {
  const files = filesAt(project, commit, folder);
  if (files === null) return null;
  const spec = parseSpec(files);
  return spec.parseFindings.some((f) => f.severity === 'error') ? null : { spec, index: buildIndex(spec), files };
}

export type CommittedSpec = NonNullable<ReturnType<typeof committedSpec>>;

export function commonAncestors(project: string, a: string, b: string): string[] {
  const result = git(project, ['merge-base', '--all', a, b]);
  return result.code === 0 ? result.stdout.trim().split('\n').filter(Boolean) : [];
}

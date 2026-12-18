import { relative, resolve } from 'node:path';
import type { Config } from '../core/schemas';
import { realPath } from './fs';
import { git } from './git';
import { readLocalConfig } from './local-config';
import type { Workspace } from './workspace';

export type LocalTestSettings = Pick<ReturnType<typeof readLocalConfig>, 'maxTestRuns' | 'maxWorkers' | 'testLoad'>;

/** Resolve the corresponding spec folder even when tickets are stored outside this repository. */
export function readLocalTestConfig(ws: Workspace): ReturnType<typeof readLocalConfig> {
  const spec = realPath(ws.specRoot);
  const repo = ws.ticketGit.repoTop ?? git(spec, ['rev-parse', '--show-toplevel']).stdout.replace(/\n$/, '');
  if (repo === '') return readLocalConfig(spec);
  const primary = ws.ticketGit.primaryWorktree
    ?? git(spec, ['worktree', 'list', '--porcelain', '-z']).stdout.split('\0', 1)[0]?.match(/^worktree (.+)$/s)?.[1];
  return readLocalConfig(primary === undefined ? spec : resolve(primary, relative(realPath(repo), spec)));
}

export function effectiveTestPolicy(config: Config | null, local: LocalTestSettings) {
  const sharedLimit = config?.maxTestRuns;
  const localLimit = local.maxTestRuns;
  const maxTestRuns = sharedLimit === undefined ? localLimit ?? 1 : Math.min(sharedLimit, localLimit ?? sharedLimit);
  return {
    maxTestRuns,
    maxWorkers: local.maxWorkers,
    testLoad: local.testLoad ?? config?.testLoad,
    requireTurn: localLimit !== undefined,
    showTestPolicy: localLimit !== undefined || local.maxWorkers !== undefined || local.testLoad !== undefined,
  };
}

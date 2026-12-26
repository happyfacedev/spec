// PIP-063: which scenarios a `spec test` given IDs tests, and which test files hold them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { matchesAny } from '../core/glob';
import { PATTERNS, sortIds } from '../core/ids';
import { inScopeScenarios } from '../core/report';
import type { Config } from '../core/schemas';
import { scenarioOfTest } from '../core/test-report';
import { buildIndex, isLive, statusOf } from '../core/units';
import { latestFullReport } from './full-test-reports';
import { git, resolveCommit } from './git';
import { runnerPaths } from './test-command';
import type { Workspace } from './workspace';

/** R1, R3: the scenarios the arguments stand for, once each in ID order, else why the call runs nothing. */
export function askedScenarios(ws: Workspace, args: readonly string[]): { ids: string[] } | { unknown: string } | { empty: string } {
  const ids = new Set<string>();
  const index = buildIndex(ws.spec);
  let empty: string | undefined;
  for (const arg of args) {
    if (PATTERNS.scenario.test(arg)) {
      ids.add(arg);
      continue;
    }
    const ticket = PATTERNS.ticket.test(arg) ? ws.allTickets().tickets.find((t) => t.id === arg) : undefined;
    if (!ticket) return { unknown: arg };
    const scope = inScopeScenarios(ws.spec, ticket).filter((id) => {
      const unit = index.byId.get(id);
      return unit !== undefined && isLive(statusOf(unit, index.byId));
    });
    if (scope.length === 0) empty ??= arg;
    for (const id of scope) ids.add(id);
  }
  return empty === undefined ? { ids: sortIds(ids) } : { empty };
}

/**
 * R2: the project-relative test files of the scenarios, sorted: those the full report gives for each, and the
 * changed test files naming its feature. The report only chooses files.
 */
export function scenarioBatchFiles(root: string, config: Config, ids: readonly string[]): string[] {
  const head = resolveCommit(root, 'HEAD');
  const report = head === null ? undefined : latestFullReport(root, head).report;
  const extant = runnerPaths(root, true);
  const paths = (args: string[]) => git(root, args).stdout.split('\0').filter(Boolean);
  const candidates = report
    ? [...paths(['diff', '--name-only', '-z', '--no-renames', '--relative', report.commit, '--', '.']),
        ...paths(['ls-files', '-z', '--others', '--exclude-standard', '--', '.'])]
    : paths(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.']);
  const changed = candidates.flatMap((name) => {
    const file = matchesAny(name, config.testGlobs) && !matchesAny(name, config.fullSuiteGlobs ?? []) ? extant(name).path : null;
    if (!file) return [];
    try {
      return [{ file, text: readFileSync(join(root, file), 'utf8') }];
    } catch {
      return [];
    }
  });
  const reported = (report?.run.tests ?? []).flatMap((test) => {
    const id = scenarioOfTest(test.name);
    const file = id && test.identity?.path ? extant(test.identity.path).path : null;
    return id && file ? [{ id, file }] : [];
  });
  const files = new Set<string>();
  for (const id of ids) {
    const feature = id.slice(0, id.indexOf('/'));
    const own = [
      ...reported.filter((test) => test.id === id),
      ...changed.filter(({ text }) => text.includes(feature) || text.includes(feature.replace('-', '_'))),
    ];
    const found = own.length > 0 ? own : reported.filter((test) => test.id.startsWith(`${feature}/`));
    for (const { file } of found) files.add(file);
  }
  return [...files].sort();
}

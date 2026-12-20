import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { append, cli, commit, gitOk, names, passed, put, selectionFixture, setTicket, TASK, type Mode, type Row, type Selection } from './stage-selection-fixture';

export const FIRST = 'tests/PRV-002.test.ts';
export const OTHER = 'tests/unrelated.test.ts';
export const CONFIG = 'spec/config.json';
export const BRANCH = 'ticket/' + TASK;

type Settings = NonNullable<Parameters<typeof selectionFixture>[0]>;
export function withScenarioCommand(settings: Settings = {}): Settings {
  return {
    ...settings,
    configure(cfg, selected, full, scratch) {
      cfg.scenarioTestCommand = scenarioCommand(selected);
      cfg.fullSuiteGlobs = ['package*.json'];
      cfg.reviewRiskGlobs = ['src/**'];
      settings.configure?.(cfg, selected, full, scratch);
    },
  };
}

export const scenarioCommand = (selected: string) =>
  selected.replace(' selected ', ' scenario ').replace('{report} {base} {files}', '{testFiles} --outputFile="{report}"');

export function scopeWithoutScenarios(dir: string) {
  append(dir, 'spec/modules/providers/contracts.md', `
### providers.FixtureSetting
Kind: type · Status: active
A fixture setting with no linked feature.
Type: string
`);
  setTicket(dir, TASK, (t) => t.replace('touches: [PRV-002]', 'touches: [providers.FixtureSetting]'));
}

export function scenarioFixture(settings: Settings = {}) {
  const f = selectionFixture(withScenarioCommand({
    ...settings,
    setup(dir) {
      setTicket(dir, TASK, (text) => text.replace('touches: [PRV-001, PRV-002]', 'touches: [PRV-002]'));
      put(dir, OTHER, '// Unrelated tests dominate the historical file timings.\n');
      settings.setup?.(dir);
    },
  }));
  const rows = names(f.fx.repo, ['PRV-002']).map(passed);
  f.results('scenario', [], { files: [file(FIRST, rows)] });
  f.results('full', [], { files: inventory(rows) });
  return { ...f, rows };
}

export const file = (name: string, assertionResults: Row[], ms?: number, failure?: string) => ({
  name, assertionResults, status: failure ? 'failed' : 'passed', message: failure ?? '',
  ...(ms === undefined ? {} : { startTime: 100, endTime: 100 + ms }),
});
export type ResultFile = ReturnType<typeof file>;
export const inventory = (rows: Row[], ms = 1000, otherMs = 99000) =>
  [file(FIRST, rows, ms), file(OTHER, [passed('unrelated smoke')], otherMs)];
export const body = (...testResults: ResultFile[]) => JSON.stringify({ testResults });

export async function fullTest(f: Selection, at = f.fx.repo, date?: string, ...args: string[]) {
  expect(gitOk(f.fx, '-C', at, 'status', '--porcelain')).toBe('');
  const result = await cli(at, 'spec', '', ['test', ...args], {}, undefined, date);
  return result;
}

export async function seed(f: Selection, at = f.fx.repo, date?: string) {
  const out = await fullTest(f, at, date);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
}

export function runningBaseline(f: Selection) {
  commit(f.fx, 'Record the running ticket in the common baseline');
  const base = gitOk(f.fx, 'rev-parse', 'HEAD');
  gitOk(f.fx, 'update-ref', 'refs/heads/main', base);
  return base;
}

export function store(f: Selection) {
  return resolve(f.fx.repo, gitOk(f.fx, 'rev-parse', '--git-common-dir'), 'spec/full-test-reports');
}

export function records(f: Selection) {
  const dir = store(f);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((entry) => entry.endsWith('.json')).map((entry) =>
    JSON.parse(readFileSync(join(dir, entry), 'utf8')) as unknown);
}

/** Re-emit a finished cache entry using the fields an older pin could have written. */
export function omitKeptPolicy(path: string) {
  const { finished, at, run, full, context } = JSON.parse(readFileSync(path, 'utf8')) as {
    finished: unknown; at: unknown; run: unknown; full?: unknown; context: Record<string, unknown>;
  };
  const { specRoot, ticket, role, testCommand, flakyRerun, tree, excludedTickets, selection, namePattern, fullRun, retainFull,
    base, worktreeSetup, scopedProof } = context;
  writeFileSync(path, JSON.stringify({
    finished, at, run, full,
    context: { specRoot, ticket, role, testCommand, flakyRerun, tree, excludedTickets, selection, namePattern, fullRun, retainFull,
      base, worktreeSetup, scopedProof },
  }));
}

export function callsSince(f: Selection, offset: number, modes: Mode[], args?: string[]) {
  const calls = f.calls().slice(offset);
  expect.soft(calls.map(({ mode }) => mode)).toEqual(modes);
  if (args && calls[0]) expect.soft(calls[0].args).toEqual(args);
  return calls;
}

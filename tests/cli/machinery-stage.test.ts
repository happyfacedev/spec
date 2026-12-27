// PIP-001/S24, PIP-005/S24 and PIP-043/S13 (PROP-312): what a machinery task may change, and that it is reviewed.
import { expect, it } from 'vitest';
import { safeJson } from './build-lane-fixture';
import { MACHINERY_TASK as ID, trackPinnedCli } from './machinery-fixture';
import { freshImplementation, inspect, record, routeFixture, stageRecord, ticket } from './short-route-fixture';
import { append, checkJson, gitOk, put, TIMEOUT } from './stage-selection-fixture';

/** TASK-900 in its implementer stage on its own branch; `touches` is what the base branch's ticket file names. */
async function implementing(touches: string[], configure: (cfg: Record<string, unknown>) => void = () => {}) {
  const f = routeFixture(ID, { touches }, {
    setup(dir) {
      trackPinnedCli(dir);
      put(dir, 'AGENTS.md', 'Project rules.\n');
    },
    configure,
  });
  await freshImplementation(f, ID);
  expect(gitOk(f.fx, 'branch', '--show-current')).toBe(`ticket/${ID}`);
  return f;
}

type Stage = ReturnType<typeof routeFixture>;
/** The check's problems; its whole output instead when it printed no result, so a failure shows why. */
const problems = async (f: Stage) => {
  const out = await inspect(f, ID, 'implementer');
  return safeJson<{ problems: string[] }>(out.stdout)?.problems ?? [out.stdout + out.stderr];
};
/** Commit an edit of the ticket's own file on the ticket branch. */
function renameOnBranch(f: Stage, touches: string[]) {
  const path = `tickets/${ID}.md`;
  put(f.fx.repo, path, ticket(ID, { stage: 'implementer', touches }));
  gitOk(f.fx, 'commit', '-qm', 'Edit the ticket on its branch', '--', path);
}
const machineryOnly = (list: string[]) => list.filter((problem) => problem.includes('revert'));

it('PIP-005/S24 A machinery task changes the paths it names, and nothing else', async () => {
  const named = ['spec/config.json', '.spec/bin'];
  const f = await implementing(named);
  append(f.fx.repo, 'spec/config.json', '\n');
  append(f.fx.repo, '.spec/bin/spec.cjs', '\n// Changed by the ticket\n');
  const clean = checkJson(await inspect(f, ID, 'implementer'));
  expect.soft(clean.problems.filter((p) => p.includes('spec/config.json') || p.includes('.spec/bin'))).toEqual([]);
  expect.soft(clean.ok, clean.problems.join('\n')).toBe(true);

  append(f.fx.repo, 'spec/roles/tester.md', '\nOne more instruction.\n');
  append(f.fx.repo, 'AGENTS.md', 'One more rule.\n');
  put(f.fx.repo, 'src/a.ts', 'export const a = 1;\n');
  put(f.fx.repo, 'tests/a.test.ts', '// A new test\n');
  const beyond = `${ID} changes only the machinery it names (spec/config.json, .spec/bin); revert AGENTS.md, spec/roles/tester.md, src/a.ts, tests/a.test.ts`;
  expect.soft(machineryOnly(await problems(f))).toEqual([beyond]);

  renameOnBranch(f, [...named, 'AGENTS.md', 'spec/roles/tester.md', 'src/a.ts', 'tests/a.test.ts']);
  expect.soft(machineryOnly(await problems(f)), 'the branch cannot widen its own paths').toEqual([beyond]);

  const protecting = await implementing(named, (cfg) => { cfg.protectedGlobs = ['spec/config.json']; });
  append(protecting.fx.repo, 'spec/config.json', '\n');
  expect.soft(await problems(protecting)).toContain('protected files may not change: revert spec/config.json');

  const unit = await implementing(['PRV-001']);
  renameOnBranch(unit, named);
  append(unit.fx.repo, 'spec/config.json', '\n');
  expect.soft(await problems(unit)).toContain('the implementer never changes spec files; revert spec/config.json');
}, TIMEOUT);

it('PIP-001/S24 Bugs and tasks have no spec review: a machinery task edits the spec config, then the reviewer runs', async () => {
  const f = await implementing(['spec/config.json']);
  append(f.fx.repo, 'spec/config.json', '\n');
  const out = await record(f, ID, 'implementer');
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(safeJson(out.stdout)).toMatchObject({ status: 'open', next: 'reviewer' });
  expect(gitOk(f.fx, 'show', '--name-only', '--format=', 'HEAD').split('\n')).toContain('spec/config.json');
}, TIMEOUT);

it('PIP-043/S13 A machinery task is always reviewed', async () => {
  const base = (cfg: Record<string, unknown>) => {
    cfg.reviewRiskGlobs = [];
    cfg.generated = { globs: ['.spec/bin/**'] };
  };
  const named = await implementing(['.spec/bin', 'AGENTS.md'], base);
  const assertRoute = async (f: Stage, path: string, reviewed: boolean) => {
    append(f.fx.repo, path, '\n// Changed by the ticket\n');
    const out = await record(f, ID, 'implementer');
    expect(out.code, path + '\n' + out.stdout + out.stderr).toBe(0);
    expect.soft(safeJson(out.stdout), path).toMatchObject(reviewed ? { next: 'reviewer' } : { status: 'done', next: null });
    expect.soft(stageRecord(f, ID), path).toHaveProperty('reviewRequired', reviewed);
  };
  await assertRoute(named, '.spec/bin/spec.cjs', true);
  await freshImplementation(named, ID);
  await assertRoute(named, 'AGENTS.md', true);
  await assertRoute(await implementing(['PRV-002'], base), '.spec/bin/spec.cjs', false);
}, TIMEOUT);

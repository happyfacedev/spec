import { expect } from 'vitest';
import { APP, FIRST, PLAN, SECOND, finish, g, main, project, type Project } from './merge-candidate-fixture';
import { finishedHistory, overlapTicket } from './overlap-fixture';
import { put, quote } from './stage-selection-fixture';

export const THIRD = 'TASK-103';
export const FOURTH = 'TASK-104';
export const MISSING = 'TASK-999';
export const PROP = 'PROP-201';
export const NEXT_PROP = 'PROP-202';
export const SOURCE = 'src/export.ts';

export function pair(options?: Parameters<typeof project>[0]) {
  const f = project(options);
  const tips = [finish(f), finish(f, SECOND, () => { f.write(PLAN, 'second ticket plan\n'); })];
  return { f, tips, base: main(f) };
}

export function proposal(root: string, id: string, touches: string[]) {
  put(root, `tickets/${id}.md`, overlapTicket(id, { status: 'done', touches, history: finishedHistory(id) }));
}

export function proposalTip(f: Project, id: string, edit: () => void) {
  const record = g(f.repo, 'show', `main:tickets/${id}.md`);
  return finish(f, id, () => { f.write(`tickets/${id}.md`, record + '\n'); edit(); });
}

export const batch = (f: Project, ...ids: string[]) => f.spec(['merge', ...ids]);
export const eventSteps = (f: Project) => f.events().map(({ label }) => label);
export const landed = (id: string, f: Project, ref: string) => `${id}: merged (${g(f.repo, 'rev-parse', '--short', ref)})`;
export const lines = (stdout: string) => stdout.trimEnd().split('\n');

export function expectChain(f: Project, base: string, tips: readonly string[]) {
  const commits = g(f.repo, 'rev-list', '--first-parent', '--reverse', `${base}..main`).split('\n');
  expect(commits).toHaveLength(tips.length);
  for (const [i, tip] of tips.entries()) {
    expect(g(f.repo, 'show', '-s', '--format=%P', commits[i] ?? '')).toBe(`${commits[i - 1] ?? base} ${tip}`);
  }
  return commits;
}

export const batchNotice = (ids: string[], step: string) => `${ids.join(', ')}: batch not merged, ${step} failed; merging one at a time`;

export function moveBase(f: Project, run: number, contents: string, beforeCommit = '') {
  f.state(`action-${run}.sh`, 'set -e\n'
    + `printf '%s\\n' ${quote(contents)} > "$1/src/base.ts"\n`
    + 'git -C "$1" add src/base.ts\n'
    + beforeCommit
    + `git -C "$1" commit -qm ${quote(contents)}\n`
    + `git -C "$1" rev-parse HEAD > ${quote(`${f.scratch}/base-${run}`)}\n`);
}

export function finishWithDependency(f: Project, dependency = FIRST) {
  const record = g(f.repo, 'show', `main:tickets/${SECOND}.md`).replace('status: open', 'status: done');
  return finish(f, SECOND, () => {
    f.write(`tickets/${SECOND}.md`, `${record.replace('questions:', `depends_on: [${dependency}]\nquestions:`)}\n`);
    f.write(PLAN, 'second ticket plan\n');
  });
}

export function failureOn(testCommand: string, condition: string, title: string) {
  const failure = JSON.stringify({ testResults: [{ assertionResults: [{ title, status: 'failed' }] }] });
  return `${testCommand} && if ${condition}; then printf '%s' ${quote(failure)} > "{report}"; exit 1; fi`;
}

export const hasFirst = `test "$(cat ${APP})" = 'ticket app'`;

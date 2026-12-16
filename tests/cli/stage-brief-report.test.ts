import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { checkReportStructure, extractReport } from '../../src/core/report';
import { CASE_ITEMS } from '../../src/core/schemas';
import { buildIndex } from '../../src/core/units';
import { loadWorkspace } from '../../src/io/workspace';
import { gitFixture, ticketOf } from '../helpers';

it.each([
  ['spec-writer', 'PROP-201', null],
  ['spec-review', 'PROP-201', 'spec-writer'],
  ['tester', 'BUG-301', null],
  ['implementer', 'TASK-101', null],
  ['reviewer', 'TASK-101', 'implementer'],
] as const)('PIP-017/S23 The delegated %s report form passes structure checks', async (role, id, prior) => {
  const fx = gitFixture('spec-stage-brief-report', {
    setup(dir) {
      if (prior === null) return;
      const file = join(dir, 'tickets', `${id}.md`);
      const history = `history:\n  - { at: "2026-10-28T10:00:00.000Z", role: ${prior}, result: done, summary: Finished, verdict: null, assumed: [] }`;
      writeFileSync(file, readFileSync(file, 'utf8').replace(/^history: \[\]$/m, history));
    },
  });
  onTestFinished(() => {
    rmSync(fx.repo + '.worktrees', { recursive: true, force: true });
  });
  const next = await fx.spec('', 'next', id, '--format', 'json');
  expect(next.code, next.stderr).toBe(0);
  const { task, worktree } = JSON.parse(next.stdout) as { task: string; worktree: string };
  const form = task.split('\n## Report block\n').at(-1) ?? '';
  const ws = await loadWorkspace(join(worktree, 'spec'), null, worktree);
  const ticket = ticketOf(ws.tickets, id);
  const ctx = {
    spec: ws.spec, index: buildIndex(ws.spec), ticket, role, changedPaths: [], specPrefix: 'spec',
    ticketsPrefix: 'tickets', codeGlobs: [], testGlobs: [], protectedGlobs: [], lint: [], tests: null,
    newScenarios: [], removed: [], unretired: [], specChanged: [], codeChanges: [], stubsLeft: [],
  };
  const structural = checkReportStructure(extractReport(form), ctx);
  expect(structural.problems).toEqual([]);
  expect(structural.report).toMatchObject({ role, ticket: id, result: 'done' });
  if (role === 'spec-writer') expect(structural.report?.checklist?.map(({ item }) => item)).toEqual(CASE_ITEMS);
  if (role === 'tester') expect(structural.report?.mutations?.map(({ scenario }) => scenario)).toEqual(['PRV-002/S3']);
  if (role === 'reviewer' || role === 'spec-review') {
    expect(structural.report?.verdict).toBe('approve');
    const example = /^findings: \[\]\s+# (\{.*?\})/m.exec(form)?.[1];
    expect(example).toBeDefined();
    const withFinding = form.replace(/^verdict:.*$/m, 'verdict: changes').replace(/^findings:.*$/m,
      `findings: [${example?.replace('<IDs>', 'PRV-002/S3').replace('<finding>', 'Clarify the fallback')}]`);
    const checked = checkReportStructure(extractReport(withFinding), ctx);
    expect(checked.problems).toEqual([]);
    expect(checked.report?.findings).toEqual([{ cites: ['PRV-002/S3'], text: 'Clarify the fallback', class: 'C1' }]);
  }
}, 120_000);

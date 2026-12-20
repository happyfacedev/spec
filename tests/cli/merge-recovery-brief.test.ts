import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { estimateTokens } from '../../src/core/brief';
import { config } from './next-waits-fixture';
import { advisoryBranch } from './sync-renumber-fixture';
import { parseMarkdown } from '../../src/core/markdown';
import { gitFixture } from '../helpers';
import { commit, entry, failed, gitOk, implemented, put, reopened, reviewed, selectionFixture, setTicket, withHistory, PROP, TIMEOUT } from './stage-selection-fixture';

const MERGE = 'Merge test failures';
const note = 'optional detail about why the decision was taken';
const groups = (text: string) => parseMarkdown(text).blocks
  .flatMap((b) => b.type === 'heading' && b.depth === 2 ? [b.title] : []);
const group = (text: string, heading: string) =>
  text.split('## ' + heading + '\n')[1]?.split('\n## ')[0] ?? '';
const fixture = (history: object[], budget = 30_000, extra = false) => gitFixture('merge-recovery-brief', {
  setup(dir) {
    setTicket(dir, PROP, (text) => withHistory(text, history));
    const config = join(dir, 'spec/config.json');
    const cfg = JSON.parse(readFileSync(config, 'utf8')) as object;
    put(dir, 'spec/config.json', JSON.stringify({ ...cfg, budgets: { 'brief.implementer': budget } }));
    if (extra) {
      const file = 'spec/decisions/ADR-002-fallback-opt-in.md';
      const source = readFileSync(join(dir, file), 'utf8');
      put(dir, file, source.replace('## Consequences\n', '## Consequences\n' + ('- ' + note + '.\n').repeat(700)));
    }
  },
});
const clerk = entry('spec-writer');
const changes = entry('reviewer', {
  verdict: 'changes', findings: [{ cites: ['PRV-001/S1'], text: 'It needs another case', class: 'C9' }],
});

function dataFence(text: string) {
  const fence = parseMarkdown(text).blocks.find((block) => block.type === 'code');
  expect(fence, 'the failures are fenced data').toBeDefined();
  return fence?.raw ?? '';
}

it('WSP-010/S2 The failures reach the next implementer', async () => {
  const same = 'reads the saved draft';
  const project = selectionFixture({ select: false,
    setup(dir) { setTicket(dir, PROP, (text) => withHistory(text, [clerk, implemented, reviewed])); },
  });
  const { fx: f } = project;
  gitOk(f, 'switch', '-qc', 'ticket/' + PROP);
  setTicket(f.repo, PROP, (text) => text.replace('status: open', 'status: done'));
  commit(f, 'Ticket done before merge');
  gitOk(f, 'switch', '-q', 'main');
  project.results('full', [failed(same), failed(same), failed('saves edits')], { code: 1 });
  const refusal = await f.spec('', 'merge', PROP);
  expect(refusal.code).toBe(1);

  const brief = await f.spec('', 'brief', 'implementer', PROP);
  const diagnostics = group(brief.stdout, MERGE);
  expect(dataFence(diagnostics).split('\n').filter((line) => line.includes(same))).toHaveLength(2);
  expect(diagnostics).toContain('saves edits');
  expect(groups(brief.stdout)).not.toContain('Reopened by');
  expect(group(brief.stdout, 'Ticket')).toMatch(/^questions: \[\]$/m);

  const delegated = await f.spec('', 'next', PROP, '--format', 'json');
  expect(delegated.code, delegated.stdout + delegated.stderr).toBe(0);
  const delegation = JSON.parse(delegated.stdout) as { role: string; task: string };
  expect(delegation.role).toBe('implementer');
  expect(delegation.task).toContain('## ' + MERGE);
  for (const role of ['spec-writer', 'spec-review', 'tester', 'reviewer']) {
    expect(groups((await f.spec('', 'brief', role, PROP)).stdout), role).not.toContain(MERGE);
  }
  for (const completed of [implemented, reviewed]) {
    const later = fixture([clerk, implemented, reviewed, reopened([same, same]), completed]);
    expect(groups((await later.spec('', 'brief', 'implementer', PROP)).stdout)).not.toContain(MERGE);
  }
}, TIMEOUT);

it('PIP-012/S2 The groups each role gets', async () => {
  const f = fixture([clerk, implemented, changes, reopened(['saved draft missing'])]);
  const brief = await f.spec('', 'brief', 'implementer', PROP);
  const ordered = groups(brief.stdout);
  expect(ordered.slice(0, 4)).toEqual(['Ticket', MERGE, 'Review findings', 'Path guidance']);
  expect(ordered.at(-1)).toBe('Expand');
  expect(group(brief.stdout, 'Expand').trim()).toBe('Run `spec show <ID>` for anything listed by title only.');
}, TIMEOUT);

it('PIP-012/S2 The groups each role gets: live advice follows the features', async () => {
  const s = advisoryBranch();
  const first = await s.brief();
  expect(first.code, first.stderr).toBe(0);
  expect(groups(first.stdout)).not.toContain('IDs in flight');
  s.add();
  const second = await s.brief();
  expect(second.code, second.stderr).toBe(0);
  expect(group(second.stdout, 'IDs in flight').trim()).toBe('- SET-001 scenarios: SET-001/S4 (PROP-202); next free: SET-001/S5');
  const expected = groups(first.stdout);
  expected.splice(expected.indexOf('Features in scope') + 1, 0, 'IDs in flight');
  expect(groups(second.stdout)).toEqual(expected);
  expect(group(second.stdout, 'Expand').trim()).toBe('Run `spec show <ID>` for anything listed by title only.');
}, TIMEOUT);

it('PIP-012/S26 A reopened stage still names its question', async () => {
  const f = fixture([clerk, implemented, reviewed, reopened(['saved draft missing'])]);
  setTicket(f.repo, PROP, (source) => source.replace('questions: []', 'questions: [{ id: Q1, kind: blocker, text: "Which store?", default: null, answer: "Use disk", cites: [], raised_by: implementer }]'));
  const brief = (await f.spec('', 'brief', 'implementer', PROP)).stdout;
  expect(groups(brief)).not.toContain('Reopened by');
  expect(dataFence(group(brief, MERGE))).toContain('saved draft missing');
}, TIMEOUT);

const budgetFailures = ['Drafts', 'Storage', 'Resume', 'Settings', 'Last failure ' + 'details '.repeat(1000)];
const budgetHistory = [clerk, implemented, reviewed, reopened(budgetFailures)];
const fiveFailures = [
  ...budgetFailures.slice(0, 3), 'Fourth failure ' + 'details '.repeat(400).trimEnd(), 'Last failure ' + 'details '.repeat(4500).trimEnd(),
];
const fenceLines = (text: string) => dataFence(text).trimEnd().split('\n').slice(1, -1);

it('PIP-013/S4 The order things are cut in', async () => {
  const f = fixture(budgetHistory, 7_000, true);
  const brief = (await f.spec('', 'brief', 'implementer', PROP)).stdout;
  expect(group(brief, 'Decisions')).toContain('Fallback is opt-in per workspace');
  expect(group(brief, 'Decisions')).not.toContain(note);
  expect(group(brief, 'Neighbours')).not.toMatch(/^##### S\d/m);
  expect(dataFence(group(brief, MERGE))).toContain('Last failure');
  expect(brief.split('\n')[1]).not.toMatch(/over.*budget/);
}, TIMEOUT);

it('PIP-013/S4 The order things are cut in: advice before any other group', async () => {
  const s = advisoryBranch();
  const baseline = (await s.brief()).stdout;
  const budget = estimateTokens(baseline) + 1;
  s.add();
  const uncut = (await s.brief()).stdout;
  expect.soft(groups(uncut)).toContain('IDs in flight');
  expect.soft(estimateTokens(uncut)).toBeGreaterThan(budget);
  config(s.fx.repo, { budgets: { 'brief.spec-writer': budget } });
  const cut = (await s.brief()).stdout;
  expect(estimateTokens(cut)).toBeLessThanOrEqual(budget);
  expect(groups(cut)).toEqual(groups(baseline));
  for (const name of groups(baseline).slice(groups(baseline).indexOf('Features in scope') + 1)) {
    expect(group(cut, name), name).toBe(group(baseline, name));
  }
  expect(group(cut, 'Neighbours')).toContain('##### S1: Send to active provider');
}, TIMEOUT);

it('PIP-013/S13 Merge failure entries are cut last', async () => {
  const history = [clerk, implemented, reviewed, reopened(fiveFailures)];
  const f = fixture(history, 7_000, true);
  const brief = (await f.spec('', 'brief', 'implementer', PROP)).stdout;
  expect(group(brief, 'Decisions')).not.toContain(note);
  const diagnostics = group(brief, MERGE);
  expect(fenceLines(diagnostics)).toEqual(fiveFailures.slice(0, 4));
  expect(diagnostics).toMatch(/1[^\n]*(?:omitted|more)|(?:omitted|more)[^\n]*1/i);
  expect(diagnostics).toContain('spec show ' + PROP);
  expect(brief.split('\n')[1]).not.toMatch(/over.*budget/);

  const small = fixture(history, 1, true);
  const bottom = (await small.spec('', 'brief', 'implementer', PROP)).stdout;
  expect(fenceLines(group(bottom, MERGE))).toEqual(fiveFailures.slice(0, 3));
  expect(bottom.split('\n')[1]).toMatch(/Warning:.*over.*budget/);

  const completed = fixture([...history, implemented], 1, true);
  const withoutGroup = await completed.spec('', 'brief', 'implementer', PROP);
  expect(withoutGroup.code, withoutGroup.stderr).toBe(0);
  expect(groups(withoutGroup.stdout)).not.toContain(MERGE);
  expect(withoutGroup.stdout).not.toMatch(/spec show PROP-201[^\n]*full list|full list[^\n]*spec show PROP-201/);
}, TIMEOUT);

it('GRF-005/S27 Show the implementer brief\'s full merge-failure list without a local ticket file', async () => {
  const id = 'PROP-202';
  const file = `tickets/${id}.md`;
  const failures = fiveFailures;
  const history = [
    clerk, implemented, reviewed, reopened(failures),
    entry('tester', { result: 'reopened', summary: 'reopened by PROP-202#Q1' }),
    entry('tester'),
    entry('implementer', { result: 'blocked', summary: 'Waiting for an implementation choice' }),
  ];
  for (const adapter of ['command', 'files']) {
    let source = '';
    const fx = gitFixture('spec-show-merge-' + adapter, {
      setup(dir) {
        source = readFileSync(join(dir, file), 'utf8');
        rmSync(join(dir, file));
        config(dir, {
          budgets: { 'brief.implementer': 7_000 },
          ...(adapter === 'command' ? { tickets: { adapter, command: 'node tools/show-tracker.mjs' } } : {}),
        });
        if (adapter === 'command') {
          put(dir, 'tools/show-tracker.mjs', 'import { readFileSync } from "node:fs";\nprocess.stdout.write(readFileSync("tracker.json", "utf8"));\n');
        }
      },
    });
    const setLive = (entries: readonly object[]) => {
      const ticket = source.replace('\n---\n', '\nhistory: ' + JSON.stringify(entries) + '\n---\n');
      if (adapter === 'command') {
        put(fx.repo, 'tracker.json', JSON.stringify({ tickets: [{ id, text: ticket }] }));
      } else {
        gitOk(fx, 'switch', '-q', ...(entries.length === history.length ? ['-c'] : []), 'ticket/' + id);
        put(fx.repo, file, ticket);
        commit(fx, 'Record the live ticket history');
        gitOk(fx, 'switch', '-q', 'main');
      }
      expect(existsSync(join(fx.repo, file))).toBe(false);
      expect(gitOk(fx, 'worktree', 'list', '--porcelain')).not.toContain('branch refs/heads/ticket/' + id);
    };
    setLive(history);
    const brief = await fx.spec('', 'brief', 'implementer', id);
    expect(brief.code, brief.stderr).toBe(0);
    const diagnostics = group(brief.stdout, MERGE);
    expect(fenceLines(diagnostics)).toEqual(failures.slice(0, 4));
    expect(diagnostics).toContain(`spec show ${id}`);

    const text = await fx.spec('', 'show', id);
    const json = await fx.spec('', 'show', id, '--format', 'json');
    expect.soft(text.code, text.stderr).toBe(0);
    expect.soft(json.code, json.stderr).toBe(0);
    expect.soft(text.stdout).toMatch(/^[ \t]*mergeFailures:/m);
    let previous = -1;
    for (const failure of failures) {
      const at = text.stdout.indexOf(failure);
      expect.soft(at, adapter + ': ' + failure.slice(0, 30)).toBeGreaterThan(previous);
      if (at >= 0) previous = at;
    }
    if (json.code === 0) expect.soft(JSON.parse(json.stdout) as unknown).toHaveProperty('mergeFailures', failures);

    setLive([...history, implemented]);
    const completed = await fx.spec('', 'brief', 'implementer', id);
    expect(completed.code, completed.stderr).toBe(0);
    expect(groups(completed.stdout)).not.toContain(MERGE);
    const completedText = await fx.spec('', 'show', id);
    const completedJson = await fx.spec('', 'show', id, '--format', 'json');
    expect.soft(completedText.code, completedText.stderr).toBe(0);
    expect.soft(completedJson.code, completedJson.stderr).toBe(0);
    expect.soft(completedText.stdout).not.toMatch(/^[ \t]*mergeFailures:/m);
    if (completedJson.code === 0) expect.soft(JSON.parse(completedJson.stdout) as unknown).not.toHaveProperty('mergeFailures');
  }
}, TIMEOUT);

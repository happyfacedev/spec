import { join } from 'node:path';
import { expect } from 'vitest';
import { git } from '../../src/io/git';
import { tempDir } from '../helpers';
import { feature } from './member-overlap-fixture';
import { commit, config, fixture, g, read, ticketPath, tree, write } from './next-waits-fixture';
import { finishedHistory, head, history, overlapTicket } from './overlap-fixture';

export const LEFT = 'PROP-201';
export const RIGHT = 'PROP-202';
export const OTHER = 'TASK-109';
export const ADVISER = 'PROP-092';
export const ALPHA = 'spec/modules/alpha';
export const alp = (id = 'ALP-001', suffix = 'fixture') => `${ALPHA}/features/${id}-${suffix}.md`;
export const ALP = alp();
export const CONTRACTS = `${ALPHA}/contracts.md`;
export const INVARIANTS = 'spec/core/invariants.md';
export const INDEX = 'spec/index.md';
export const FIRST_TEST = 'tests/first.test.ts';
export const SECOND_TEST = 'tests/second.test.ts';
export const AMBIGUOUS = [FIRST_TEST, SECOND_TEST];
export const ALP2 = 'ALP-001/S2';
export const rule1 = '- R1: The stable widget is ready.';
export const TIMEOUT = 120_000;
const pass = '{"testResults":[{"assertionResults":[{"title":"fixture check","status":"passed"}]}]}';

export const scene = (number: number, title: string, rules = '') =>
  `### S${number}: ${title}\nGiven a widget\nWhen the widget is requested\nThen ${title.toLowerCase()}${rules ? ' (' + rules + ')' : ''}\n\n`;

export function alphaFeature(id: string, cases: string[], rules: string[] = []) {
  return feature(id, cases.map((s) => s.trimEnd()), { module: 'alpha', rules });
}

export function project(prefix: string, setup?: (dir: string) => void) {
  return fixture(prefix, [], (dir) => {
    config(dir, { testCommand: `printf '%s' '${pass}' > "{report}"` });
    write(dir, `${ALPHA}/_module.md`, '---\nid: alpha\nprefix: ALP\ndomain: workspace\nstatus: active\n---\nFixture widgets.\n\n## Owns\n- Widgets\n\n## Non-goals\nNone\n');
    write(dir, ALP, alphaFeature('ALP-001', [scene(4, 'Retired widget'), scene(1, 'Stable widget', 'R1')], [rule1]));
    write(dir, CONTRACTS, '# Alpha contracts\n\n### alpha.Widget\nKind: entity · Status: active\nA widget.\n\n#### alpha.Widget.size\nIts size. Type: number\n\n#### alpha.Widget.width\nIts width. Type: number\n');
    write(dir, ticketPath(LEFT), overlapTicket(LEFT, { touches: ['ALP-001'] }));
    write(dir, ticketPath(RIGHT), overlapTicket(RIGHT, { touches: ['ALP-001'] }));
    setup?.(dir);
  });
}

export function revise(dir: string, path: string, change: (before: string) => string) {
  const prior = read(dir, path);
  const next = change(prior);
  expect(next, path).not.toBe(prior);
  write(dir, path, next);
  expect(read(dir, path)).toBe(next);
  return next;
}

export const titled = (title: string, id: string, value: number) =>
  `it('${id} ${title}', () => {\n  expect(widget()).toEqual(${value});\n  // scenario ${id}\n});\n`;

export function ticketWork(dir: string, options: { conflict?: boolean; ambiguous?: boolean; reverse?: boolean } = {}) {
  const added = [scene(2, 'Ticket second widget', 'R2'), scene(3, 'Ticket third widget', 'R2')];
  if (options.reverse) added.reverse();
  revise(dir, ALP, (text) => text.replace('## Rules', added.join('') + scene(5, 'Ticket fifth widget') + '## Rules')
    .replace(rule1, rule1 + '\n- R2: The ticket uses a widget.'));
  if (options.ambiguous) {
    for (const [i, path] of AMBIGUOUS.entries()) revise(dir, path, (text) => text + `// ticket edit ${i}\n`);
  } else {
    write(dir, FIRST_TEST, titled('Ticket second widget', ALP2, 17) + titled('Stable widget', 'ALP-001/S1', 42));
    write(dir, SECOND_TEST, titled('Ticket third widget', 'ALP-001/S3', 18));
  }
  if (options.conflict) write(dir, 'src/shared.ts', '// ticket\n');
}

export function baseWork(dir: string, options: { collide?: boolean; ambiguous?: boolean; conflict?: boolean } = {}) {
  revise(dir, ALP, (text) => {
    const retired = text.replace('status: active\n', 'status: active\nretired: [S4]\n');
    return options.collide === false
      ? retired.replace(scene(4, 'Retired widget'), '')
      : retired.replace(scene(4, 'Retired widget'), scene(2, 'Landed second widget', 'R2') + scene(3, 'Landed third widget', 'R2'))
        .replace(rule1, '- R2: The base uses its own widget.\n' + rule1);
  });
  if (options.ambiguous) {
    for (const path of AMBIGUOUS) revise(dir, path, (text) => '// base edit\n' + text);
  } else {
    write(dir, 'tests/landed.test.ts', titled('Landed second widget', ALP2, 31) + titled('Landed third widget', 'ALP-001/S3', 32));
  }
  if (options.conflict) write(dir, 'src/shared.ts', '// base\n');
}

interface CollisionOptions {
  role?: 'reviewer' | 'tester' | 'done';
  ambiguous?: boolean;
  overlap?: boolean;
  reverse?: boolean;
  conflict?: boolean;
  base?: 'collision' | 'distinct' | 'contained' | 'later';
  ticket?: (dir: string) => void;
  baseSetup?: (dir: string) => void;
}

export function collision(prefix: string, options: CollisionOptions = {}) {
  const overlapPath = alp('ALP-010');
  const fx = project(prefix, (dir) => {
    options.baseSetup?.(dir);
    if (options.overlap) write(dir, overlapPath, alphaFeature('ALP-010', [scene(1, 'Shared rule widget', 'R1')], [rule1]));
    if (options.ambiguous) {
      for (const [i, path] of AMBIGUOUS.entries()) {
        write(dir, path, titled('Shared widget', ALP2, i) + '\n// original content retained by both sides\n');
      }
    }
    if (options.conflict) write(dir, 'src/shared.ts', '// original\n');
  });
  const dir = tempDir(prefix + '-trees-');
  const wt = tree(fx, RIGHT, join(dir, RIGHT));
  const other = tree(fx, LEFT, join(dir, LEFT));
  const before = head(fx.repo);
  ticketWork(wt, options);
  if (options.overlap) revise(wt, overlapPath, (text) => text.replace(rule1, '- R1: The edited widget is ready.'));
  const records = options.role === 'tester' ? history(RIGHT, 'spec-writer', 'spec-review') :
    options.role === 'done' ? finishedHistory(RIGHT) : history(RIGHT, 'spec-writer', 'spec-review', 'tester', 'implementer');
  write(wt, ticketPath(RIGHT), overlapTicket(RIGHT, {
    status: options.role === 'done' ? 'done' : 'open',
    touches: ['ALP-001', ALP2, ...(options.overlap ? ['ALP-010'] : [])],
    changed: [ALP2, 'ALP-001/S3', 'ALP-001/R2', 'ALP-001/S5', ...(options.overlap ? ['ALP-010/R1'] : [])],
    history: records.map((record, i) => i === 0 ? { ...record, documents: [ALP2] } : record),
  }));
  options.ticket?.(wt);
  const tip = commit(wt, RIGHT + ' spec-writer: Ticket widgets');
  if (options.overlap) {
    revise(other, overlapPath, (text) => text.replace(rule1, '- R1: The older widget is ready.'));
    write(other, ticketPath(LEFT), overlapTicket(LEFT, {
      touches: ['ALP-010'], changed: ['ALP-010/R1'], history: history(LEFT, 'spec-writer', 'spec-review'),
    }));
    commit(other, LEFT + ' spec-writer: Older rule edit');
  }
  let baseTip = before;
  if (options.base === 'contained') {
    g(fx.repo, 'merge', '-q', '--ff-only', 'ticket/' + RIGHT);
    baseTip = tip;
  } else if (options.base !== 'later') {
    baseWork(fx.repo, { ...options, collide: options.base !== 'distinct' });
    baseTip = commit(fx.repo, 'Land base widgets');
  }
  expect(g(wt, 'show', `${tip}:${ALP}`)).toContain('### S2: Ticket second widget');
  if (options.base !== 'later' && options.base !== 'distinct' && options.base !== 'contained') {
    expect(g(fx.repo, 'show', `${baseTip}:${ALP}`)).toContain('### S2: Landed second widget');
  }
  return { fx, wt, dir, other, before, tip, baseTip };
}

export function assertCleanMerge(repo: string, left: string, right: string) {
  const merged = git(repo, ['merge-tree', '--write-tree', left, right]);
  expect(merged.code, merged.stdout + merged.stderr).toBe(0);
}

export function renumberTrailers(dir: string, ref = 'HEAD') {
  return g(dir, 'log', '-1', '--format=%B', ref).split('\n').filter((line) => line.startsWith('Renumbered:'));
}

export const mapping = [
  'Renumbered: ALP-001/S2 -> ALP-001/S6',
  'Renumbered: ALP-001/S3 -> ALP-001/S7',
  'Renumbered: ALP-001/R2 -> ALP-001/R3',
];
export const subject = (id = RIGHT) => `${id}: renumber IDs colliding with main`;
export const group = (text: string, name: string) => text.split(`\n## ${name}\n`)[1]?.split(/^## /m)[0]?.trim() ?? '';

export function advisoryBranch() {
  const fx = fixture('brief-advisory', [LEFT, RIGHT], (dir) => {
    config(dir, { budgets: { 'brief.spec-writer': 30_000 } });
  });
  const dir = tree(fx, RIGHT, join(tempDir('brief-advisory-tree-'), RIGHT));
  const path = 'spec/modules/settings/features/SET-001-enable-providers.md';
  const add = () => {
    revise(dir, path, (text) => text.replace('## Rules', scene(4, 'Separate provider addition') + '## Rules'));
    write(dir, ticketPath(RIGHT), overlapTicket(RIGHT, {
      touches: ['SET-001'], changed: ['SET-001/S4'], history: history(RIGHT, 'spec-writer'),
    }));
    const tip = commit(dir, RIGHT + ' spec-writer: Add a provider case', path, ticketPath(RIGHT));
    expect(g(dir, 'show', `${tip}:${path}`)).toContain('### S4: Separate provider addition');
  };
  return { fx, add, brief: () => fx.spec('', 'brief', 'spec-writer', LEFT) };
}

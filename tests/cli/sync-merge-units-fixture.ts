// PIP-035/R8: chat-mini copies with a small ALP module, whose ticket branch and main edit different units of the same
// spec files, so Git reports a conflict that a merge by unit settles.
import { expect } from 'vitest';
import { git } from '../../src/io/git';
import { feature } from './member-overlap-fixture';
import { PROP, conflictsOf, mergeProject, propTicket, work, worktree, type Clash } from './merge-stage-fixture';
import { g, invoke, write } from './next-waits-fixture';
import { finishedHistory, overlapTicket } from './overlap-fixture';
import { scene } from './sync-renumber-fixture';

export const UNITS = 'spec/modules/alpha/features/ALP-001-fixture.md';
export const ALPHA_MODULE = 'spec/modules/alpha/_module.md';

export const owns = (...lines: string[]) =>
  `---\nid: alpha\nprefix: ALP\ndomain: workspace\nstatus: active\n---\nFixture widgets.\n\n## Owns\n${lines.join('\n')}\n\n## Non-goals\nNone\n`;

interface Widgets {
  scenes: string[];
  rules?: string[];
  /** Frontmatter lines after `status`. */
  links?: string[];
  outOfScope?: string[];
}

export function widgets({ scenes, rules = [], links = [], outOfScope = ['- Painting widgets'] }: Widgets): string {
  const text = feature('ALP-001', scenes.map((s) => s.trimEnd()), { module: 'alpha', links, rules });
  return text.replace('## Out of scope\nNone', '## Out of scope\n' + outOfScope.join('\n'));
}

export const scenes = (...numbers: number[]) => numbers.map((n) => scene(n, `Widget ${String(n)}`));

export const R3 = '- R3: The third widget is ready.';
export const R3_TICKET = '- R3: The third widget is painted.';
const rules = [
  '- R1: The first widget is ready.', '- R2: The second widget is ready.', R3, '- R4: The fourth widget is ready.',
] as const;
const citing = (n: number, rule: string) => scene(n, `Widget ${String(n)}`, rule);
const shared = [citing(1, 'R1'), citing(2, 'R2'), citing(3, 'R3'), ...scenes(4, 5)];

/** PIP-035/S16: the branch added S9 and changed R3; main added S6 to S8, R4 and a line under "## Out of scope". */
export const s16 = (cited = 'R3') => ({
  base: { [UNITS]: widgets({ scenes: shared, rules: rules.slice(0, 3) }) },
  branch: { [UNITS]: widgets({ scenes: [...shared, citing(9, cited)], rules: [rules[0], rules[1], R3_TICKET] }) },
  main: {
    [UNITS]: widgets({
      scenes: [...shared, citing(6, 'R4'), ...scenes(7, 8)], rules: [...rules],
      outOfScope: ['- Painting widgets', '- Polishing widgets'],
    }),
  },
});
export const S16_MERGED = widgets({
  scenes: [...shared, citing(6, 'R4'), ...scenes(7, 8), citing(9, 'R3')],
  rules: [rules[0], rules[1], R3_TICKET, rules[3]], outOfScope: ['- Painting widgets', '- Polishing widgets'],
});
export const S16_LINE = `Merged by unit in ${UNITS}: ALP-001/S6, ALP-001/S7, ALP-001/S8, ALP-001/S9, ALP-001/R3, ALP-001/R4, Out of scope`;

interface UnitOptions {
  base: Record<string, string>;
  branch: Record<string, string>;
  main: Record<string, string>;
  /** A done ticket, ready to merge. Otherwise a proposal whose next stage is the tester. */
  done?: boolean;
  /** The two branches merged each other's earlier commit, so they have two merge bases. */
  crissCross?: boolean;
}

export function unitClash(prefix: string, options: UnitOptions) {
  const ticket = options.done
    ? overlapTicket(PROP, { status: 'done', touches: ['ALP-001'], changed: ['ALP-001/S9', 'ALP-001/R3'], history: finishedHistory(PROP) })
    : propTicket({ touches: ['ALP-001'] });
  const project = mergeProject(prefix, {
    tickets: { [PROP]: ticket }, files: { [ALPHA_MODULE]: owns('- Widgets'), ...options.base },
  });
  const { fx } = project;
  const wt = worktree(fx, PROP);
  if (options.crissCross) {
    const left = work(wt, 'Branch side', { 'src/left.ts': 'left\n' });
    const right = work(fx.repo, 'Main side', { 'src/right.ts': 'right\n' });
    g(wt, 'merge', '-q', '--no-ff', '-m', 'Take main', right);
    g(fx.repo, 'merge', '-q', '--no-ff', '-m', 'Take the branch', left);
  }
  const head = work(wt, PROP + ' work', options.branch);
  const tip = work(fx.repo, 'Main moves on', options.main);
  expect(g(wt, 'merge-base', '--all', head, tip).split('\n')).toHaveLength(options.crissCross ? 2 : 1);
  expectGitConflict(wt, head, tip);
  return { ...project, wt, head, tip };
}

export function expectGitConflict(dir: string, ours: string, theirs: string): void {
  expect(git(dir, ['merge-tree', '--write-tree', ours, theirs]).code, 'Git reports a conflict').toBe(1);
}

/** Lints main with `files` written over it, then puts main back: the exit code and output. */
export async function lintOf(dir: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) write(dir, path, text);
  const out = await invoke(dir, ['lint']);
  g(dir, 'checkout', '-q', '--', ...Object.keys(files));
  return out;
}

/** The file in the worktree is what Git's own merge leaves, the names on the marker lines aside. */
export function expectAsGitLeft(s: Pick<Clash, 'wt' | 'head' | 'tip'>,path: string, actual: string): void {
  const out = git(s.wt, ['merge-tree', '--write-tree', s.head, s.tip]);
  const unlabelled = (text: string) => text.replace(/^(<{7}|\|{7}|>{7}).*$/gm, '$1').trimEnd();
  expect(unlabelled(actual)).toBe(unlabelled(g(s.wt, 'show', `${out.stdout.split('\n')[0] ?? ''}:${path}`)));
}

const NAMES = /\b[A-Z]{3}-\d{3}\/[SR]\d+|\b(?:Intent|Behaviour|Rules|Out of scope|Owns|Non-goals|title|status|invariants|retired|shows|calls|order)\b/g;

/** The unit names "## Merge conflicts" lists with `path`, up to the next of the listed `paths`. */
export function namedFor(brief: string, path: string, paths: readonly string[] = [path]): string[] {
  const data = /^(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\1$/m.exec(conflictsOf(brief))?.[2] ?? '';
  expect(data, 'the paths are quoted as data').toContain(path);
  const rest = data.slice(data.indexOf(path) + path.length);
  const ends = paths.map((other) => rest.indexOf(other)).filter((at) => at >= 0);
  return rest.slice(0, Math.min(rest.length, ...ends)).match(NAMES) ?? [];
}

export const headings = (text: string) => text.match(/^### S\d+/gm)?.map((line) => line.slice(4)) ?? [];

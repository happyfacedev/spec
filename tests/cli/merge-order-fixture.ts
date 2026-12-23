import { join } from 'node:path';
import { expect } from 'vitest';
import type { Role } from '../../src/core/schemas';
import { tempDir } from '../helpers';
import { feature, featurePath, scenario } from './member-overlap-fixture';
import { commit, config, entry, g, invoke, models, next, quote, replace, ticketPath, tree, write } from './next-waits-fixture';
import { CONTRACT, PROP, PROVIDER_CONTRACTS, changeProviderId, finishedHistory, history, mergeEntries, overlapTicket, setState } from './overlap-fixture';
import { project } from './sync-renumber-fixture';

export const EARLIER = 'PROP-148';
export const DONE = 'PROP-193';
export const SHARED_DONE = 'PROP-203';
export const CONFIG_MEMBER = 'format.Config.testLoad';
export const CONFIG_CONTRACTS = 'spec/modules/format/contracts.md';
export const CONFIG_FEATURE = featurePath('FMT-002', 'format');
export const RUN_FEATURE = featurePath('PIP-009', 'pipeline');
export const CONFIG_SCENARIOS = ['FMT-002/S12', 'FMT-002/S13'];
export const admittedAfter = (id: string) => ({ id, reason: id + ' is done; merge ticket/' + id + ' first' });
export const releasedBy = (earlier: string, blocker: string, done: string) => ({
  id: done, reason: earlier + ' waits on ' + blocker + '; ' + done + ' may merge first',
});

export type TicketState = Parameters<typeof setState>[2];

export function atHour(id: string, hour: number, ...roles: Role[]) {
  const records = roles.length ? history(id, ...roles) : finishedHistory(id);
  return records.map((record, i) => ({
    ...record, at: `2026-10-28T${String(hour + i).padStart(2, '0')}:00:00.000Z`, duration_s: 60,
  }));
}

const module = (id: string, prefix: string) =>
  `---\nid: ${id}\nprefix: ${prefix}\ndomain: workspace\nstatus: active\n---\nFixture module.\n\n## Owns\n- Fixture settings\n\n## Non-goals\nNone\n`;
const settings = '# Format contracts\n\n### format.Config\nKind: entity · Status: active\nProject settings.\n\n'
  + '#### format.Config.baseBranch\nDefault branch. Type: string\n';
const configFeature = (first: string, second: string) => feature('FMT-002', [
  scenario(12, first + ' using format.Config'), scenario(13, second + ' using format.Config'),
], { module: 'format', links: ['reads: [format.Config]'] });

export function orderProject(prefix: string, ids: string[], setup?: (dir: string) => void) {
  const fx = project(prefix, (dir) => {
    write(dir, 'spec/modules/format/_module.md', module('format', 'FMT'));
    write(dir, CONFIG_CONTRACTS, settings);
    write(dir, CONFIG_FEATURE, configFeature('uses the parent folder', 'uses a configured folder'));
    write(dir, 'spec/modules/pipeline/_module.md', module('pipeline', 'PIP'));
    write(dir, RUN_FEATURE, feature('PIP-009', [scenario(1, 'runs the tests')], { module: 'pipeline' }));
    for (const id of ids) write(dir, ticketPath(id), overlapTicket(id));
    setup?.(dir);
  });
  const trees = tempDir(prefix + '-trees-');
  const checkout = (id: string) => tree(fx, id, join(trees, id));
  return { fx, repo: fx.repo, checkout };
}

export function addTestLoad(dir: string): void {
  write(dir, CONFIG_CONTRACTS, settings + `\n#### ${CONFIG_MEMBER}\nTest load in workers. Type: int\n`);
}

export function changeConfigScenarios(dir: string): void {
  write(dir, CONFIG_FEATURE, configFeature('resolves the parent directory', 'resolves a configured directory'));
}

export function changeConfigScenario12(dir: string): void {
  replace(dir, CONFIG_FEATURE, 'uses the parent folder', 'finds the configuration in the parent folder');
}

export function changeRunScenario(dir: string): void {
  write(dir, RUN_FEATURE, feature('PIP-009', [scenario(1, 'runs the configured tests')], { module: 'pipeline' }));
}

export function configPair(prefix: string, extraIds: string[] = [], wholeContract = true) {
  const r = orderProject(prefix, [EARLIER, DONE, ...extraIds], (dir) => {
    config(dir, { delegation: { ...models, 'claude-code': { ...models['claude-code'], tester: 'sonnet' } } });
  });
  const earlier = r.checkout(EARLIER);
  const done = r.checkout(DONE);
  const earlierState = { touches: [CONFIG_MEMBER], changed: [CONFIG_MEMBER], history: atHour(EARLIER, 10, 'spec-writer', 'spec-review') };
  // The done ticket always names format.Config; only the whole-contract case also edits its own text.
  const doneState = {
    status: 'done' as const, touches: ['FMT-002', 'format.Config'],
    changed: CONFIG_SCENARIOS, history: atHour(DONE, 12),
  };
  addTestLoad(earlier);
  changeConfigScenarios(done);
  if (wholeContract) replace(done, CONFIG_CONTRACTS, 'Project settings.', 'The settings of one project.');
  setState(earlier, EARLIER, earlierState, CONFIG_CONTRACTS);
  setState(done, DONE, doneState, CONFIG_FEATURE, ...(wholeContract ? [CONFIG_CONTRACTS] : []));
  return { ...r, earlier, done, earlierState, doneState };
}

export function sharedPair(prefix: string, extraIds: string[] = []) {
  const r = orderProject(prefix, [PROP, SHARED_DONE, ...extraIds]);
  const earlier = r.checkout(PROP);
  const done = r.checkout(SHARED_DONE);
  changeProviderId(earlier);
  changeProviderId(done);
  const earlierState = { changed: [CONTRACT], history: atHour(PROP, 10, 'spec-writer', 'spec-review') };
  const doneState = { status: 'done' as const, changed: [CONTRACT], history: atHour(SHARED_DONE, 12) };
  setState(earlier, PROP, earlierState, PROVIDER_CONTRACTS);
  setState(done, SHARED_DONE, doneState, PROVIDER_CONTRACTS);
  return { ...r, earlier, done, earlierState, doneState };
}

export function externalStore(repo: string, ids: string[]): void {
  const tracker = join(repo, 'tracker.cjs');
  config(repo, { tickets: { adapter: 'command', command: 'node ' + quote(tracker) } });
  write(repo, 'tracker.cjs', `
const { readFileSync } = require('node:fs');
if (process.argv[2] !== 'list') process.exit(1);
process.stdout.write(JSON.stringify({
  tickets: ${JSON.stringify(ids)}.map(id => ({
    id, text: readFileSync(__dirname + '/tracker-data/' + id + '.md', 'utf8'),
  })),
}));
`);
  for (const id of ids) recordExternally(repo, id, { touches: ['ALP-001'] });
  commit(repo, 'Configure a fixture ticket store', 'spec/config.json', 'tracker.cjs');
}

export function recordExternally(repo: string, id: string, state: TicketState): void {
  write(repo, 'tracker-data/' + id + '.md', overlapTicket(id, state));
}

export const hashOf = (dir: string, id: string) => g(dir, 'hash-object', ticketPath(id));
export const merge = (repo: string, id: string) => invoke(repo, ['merge', id, '--format', 'json']);

export async function offerMerge(repo: string, id: string): Promise<void> {
  const offered = await next(repo, id);
  expect.soft(offered.code, offered.stderr || offered.stdout).toBe(0);
  expect.soft(entry(offered)).toMatchObject({ ticket: id, action: 'merge' });
}

export async function land(repo: string, id: string): Promise<boolean> {
  const tip = g(repo, 'rev-parse', 'ticket/' + id);
  const out = await merge(repo, id);
  expect.soft(out.code, out.stderr || out.stdout).toBe(0);
  expect.soft(mergeEntries(out)).toMatchObject([{ ticket: id, ok: true }]);
  if (out.code !== 0) return false;
  expect(g(repo, 'merge-base', 'HEAD', tip)).toBe(tip);
  return true;
}

export function committedFile(dir: string, path: string, text: string): void {
  write(dir, path, text);
  commit(dir, 'Edit ' + path, path);
}

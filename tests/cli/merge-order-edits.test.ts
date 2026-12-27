import { rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { tempDir } from '../helpers';
import { asPerson } from '../person-terminal-helpers';
import { commit, config, entry, g, invoke, next, read, replace, ticketPath, write } from './next-waits-fixture';
import { PROP, PROVIDER_CONTRACTS, SECOND, changeProviderId, mergeEntries, plan, setState } from './overlap-fixture';
import { CONFIG_FEATURE, atHour, committedFile, land, merge, offerMerge, orderProject } from './merge-order-fixture';

const TIMEOUT = 120_000;
const CODE = 'src/app.ts';
const TEST = 'tests/app.test.ts';
const SETTINGS = 'providers.ProviderConfig';
const LOCK = 'package-lock.json';
const LEGACY = 'src/legacy-generated.ts';
const TRACKED_TICKET = ticketPath('TASK-499');
const IGNORED_GENERATED = ['spec/_generated/fixture.txt', '.spec/bin/generated-fixture'];
const EXCLUDED = ['spec/index.md', 'src/generated/fixture.ts', 'governed/fixture.txt', LOCK];
const original = ['first', ...Array.from({ length: 10 }, (_, i) => `common ${i}`), 'last'].map((line) => '// ' + line).join('\n') + '\n';
/** The two sides edit opposite ends of a file, which merges cleanly. */
const branchText = (side: 'earlier' | 'done', before: string) => side === 'earlier'
  ? before + '\n// Earlier branch edit\n'
  : '// Done branch edit\n\n' + before;
/** Both sides change the first line differently, which clashes in a trial merge. */
const clashText = (side: 'earlier' | 'done') => original.replace('// first', '// ' + side + ' branch edit');
const CLEAN = 'src/api.ts';

function excludedEdits(prefix: string, { legacy = false, caseDistinct = false } = {}) {
  const paths = [...EXCLUDED, ...(legacy ? [LEGACY] : [])];
  const branchPaths = [...paths, ...IGNORED_GENERATED];
  const r = orderProject(prefix, [PROP, SECOND, 'TASK-499'], (dir) => {
    config(dir, {
      codeGlobs: ['src/**', 'tickets/**', 'governed/**', '.spec/bin/**', 'spec/**'],
      testGlobs: ['tests/**'], specGlobs: ['governed/**'], generated: { globs: ['src/generated/**'] },
      ...(legacy ? { generatedGlobs: [LEGACY] } : {}),
    });
    for (const path of [...paths, CLEAN]) write(dir, path, original);
    write(dir, TRACKED_TICKET, read(dir, TRACKED_TICKET) + original);
    write(dir, TEST, original);
    if (caseDistinct) rmSync(join(dir, CODE));
    else write(dir, CODE, original);
  });
  // Give both branches tracked generated fixtures to edit.
  for (const path of IGNORED_GENERATED) write(r.repo, path, original);
  g(r.repo, 'add', '-f', '--', ...IGNORED_GENERATED);
  g(r.repo, 'commit', '-qm', 'Track the ignored generated fixtures');
  const earlier = r.checkout(PROP);
  const done = r.checkout(SECOND);
  const earlierState = { status: 'done' as const, touches: ['FMT-002'], changed: ['FMT-002/S12'], history: atHour(PROP, 10) };
  const doneState = { status: 'done' as const, touches: ['FMT-002'], changed: ['FMT-002/S13'], history: atHour(SECOND, 12) };
  for (const [dir, side] of [[earlier, 'earlier'], [done, 'done']] as const) {
    for (const path of branchPaths) write(dir, path, clashText(side));
    write(dir, CLEAN, branchText(side, original));
    g(dir, 'add', '-f', '--', ...IGNORED_GENERATED);
    replace(dir, TRACKED_TICKET, 'Ticket body.', side + ' ticket-file edit.');
  }
  replace(earlier, CONFIG_FEATURE, 'uses the parent folder', 'resolves a parent folder');
  replace(done, CONFIG_FEATURE, 'uses a configured folder', 'resolves a configured folder');
  setState(earlier, PROP, earlierState, CONFIG_FEATURE, TRACKED_TICKET, CLEAN, ...paths);
  setState(done, SECOND, doneState, CONFIG_FEATURE, TRACKED_TICKET, CLEAN, ...paths);
  return { ...r, earlier, done, earlierState, doneState };
}

function assertTextHold(out: Awaited<ReturnType<typeof next>>, unit: string): void {
  const message = 'merge ' + PROP + ' first: both change ' + unit;
  expect.soft(out.code, out.stderr || out.stdout).toBe(1);
  expect.soft(entry(out)).toMatchObject({
    action: 'waiting', reason: { kind: 'overlap', tickets: [PROP] },
    blockers: expect.arrayContaining([expect.objectContaining({ text: message })]) as unknown,
  });
}

async function heldByEdit(repo: string, unit: string): Promise<void> {
  assertTextHold(await next(repo, SECOND), unit);
  const refused = await merge(repo, SECOND);
  expect.soft(refused.code, refused.stderr || refused.stdout).toBe(1);
  expect.soft(mergeEntries(refused)).toMatchObject([{ ticket: SECOND, ok: false, error: 'merge ' + PROP + ' first: both change ' + unit }]);
}

it('PIP-027/S21 Only shared spec units and eligible code or test paths hold a merge', async () => {
  const r = excludedEdits('excluded-merge-edits', { legacy: true });
  await offerMerge(r.repo, SECOND);
  setState(r.done, SECOND, { ...r.doneState, changed: ['FMT-002/S12'] });
  await offerMerge(r.repo, SECOND);

  config(r.done, { codeGlobs: ['src/**', 'tickets/**', 'governed/**', '.spec/bin/**', 'spec/**', LOCK] });
  commit(r.done, 'Widen code globs on the done branch', 'spec/config.json');
  await offerMerge(r.repo, SECOND);
  await asPerson(() => land(r.repo, SECOND));

  const eligible = excludedEdits('eligible-merge-edits');
  write(eligible.earlier, TEST, clashText('earlier'));
  write(eligible.done, TEST, clashText('done'));
  setState(eligible.earlier, PROP, eligible.earlierState, TEST);
  setState(eligible.done, SECOND, eligible.doneState, TEST);
  await heldByEdit(eligible.repo, TEST);

  committedFile(eligible.earlier, TEST, original);
  committedFile(eligible.earlier, CODE, clashText('earlier'));
  committedFile(eligible.done, CODE, clashText('done'));
  await heldByEdit(eligible.repo, CODE);
  committedFile(eligible.earlier, TEST, clashText('earlier'));
  await heldByEdit(eligible.repo, CODE);

  for (const [dir, id, state] of [[eligible.earlier, PROP, eligible.earlierState], [eligible.done, SECOND, eligible.doneState]] as const) {
    changeProviderId(dir);
    replace(dir, PROVIDER_CONTRACTS, 'The provider settings of one workspace:', 'A workspace configures its providers:');
    setState(dir, id, { ...state, changed: [] }, PROVIDER_CONTRACTS);
  }
  await heldByEdit(eligible.repo, SETTINGS);
  expect((await plan(eligible.repo, PROP, SECOND)).result.later).toContainEqual(expect.objectContaining({
    id: SECOND, after: expect.arrayContaining([{ id: PROP, reason: 'merge after ' + PROP + ': both change ' + SETTINGS }]) as unknown,
  }));

  const differentlyCased = excludedEdits('case-preserving-merge-edits', { caseDistinct: true });
  committedFile(differentlyCased.earlier, 'src/App.ts', '// Earlier branch\n');
  committedFile(differentlyCased.done, CODE, '// Done branch\n');
  await offerMerge(differentlyCased.repo, SECOND);
  committedFile(differentlyCased.earlier, 'src/App.ts', branchText('earlier', original));
  g(differentlyCased.earlier, 'mv', 'src/App.ts', 'src/renaming.ts');
  g(differentlyCased.earlier, 'mv', '-f', 'src/renaming.ts', CODE);
  g(differentlyCased.earlier, 'commit', '-qm', 'Match the done branch path exactly');
  const link = join(tempDir('merge-order-spec-link-'), 'checkout');
  symlinkSync(differentlyCased.repo, link, 'dir');
  for (const root of ['spec', join(differentlyCased.repo, 'spec'), join(link, 'spec')]) {
    assertTextHold(await invoke(differentlyCased.repo, ['next', SECOND, '--format', 'json'], { root }), CODE);
  }
}, TIMEOUT);

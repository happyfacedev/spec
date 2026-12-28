import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { expandRole } from '../../src/core/roles';
import { REPO } from '../helpers';
import { safeJson } from './build-lane-fixture';
import { trackPinnedCli } from './machinery-fixture';
import {
  DOCS, baseRun, begin, branch, changeFallback, freshImplementation, record, routeFixture, stageRecord, withCoverage,
  type RouteFixture,
} from './short-route-fixture';
import { append, put, TIMEOUT } from './stage-selection-fixture';

const TASK = 'TASK-101';

function unitTask(setup: (dir: string) => void, testGlobs = ['tests/**']) {
  return routeFixture(TASK, { touches: ['PRV-001'] }, {
    setup,
    configure(cfg) {
      cfg.reviewRiskGlobs = [];
      cfg.testGlobs = testGlobs;
      delete cfg.generated;
      delete cfg.generatedGlobs;
    },
  });
}

async function changeAndAdvance(f: RouteFixture, path: string, edit: (dir: string, file: string) => void) {
  await freshImplementation(f, TASK);
  edit(f.fx.repo, path);
  const out = await record(f, TASK, 'implementer');
  expect(out.code, path + '\n' + out.stdout + out.stderr).toBe(0);
  const advanced = safeJson<{ next: string | null; status: string }>(out.stdout);
  return { path, reviewRequired: stageRecord(f, TASK)?.reviewRequired, next: advanced?.next, status: advanced?.status };
}

it('PIP-071/S1 Machinery a branch changed is reviewed, though the ticket names none', async () => {
  const settings = '.claude/settings.json';
  const f = unitTask((dir) => {
    trackPinnedCli(dir);
    for (const path of ['AGENTS.md', 'docs/AGENTS.md']) put(dir, path, '# Project instructions\n');
    put(dir, '.gitattributes', '* text=auto\n');
    put(dir, settings, '{}\n');
  });
  const edit = (dir: string, path: string) => { append(dir, path, '\n# Updated instructions\n'); };
  const outcomes = [];
  for (const path of ['AGENTS.md', '.gitignore', '.gitattributes']) outcomes.push(await changeAndAdvance(f, path, edit));
  outcomes.push(await changeAndAdvance(f, settings, (dir, path) => { rmSync(join(dir, path)); }));
  outcomes.push(await changeAndAdvance(f, '.spec/bin/spec.cjs', (dir, path) => { append(dir, path, '\n// Update the pin\n'); }));
  const docs = await changeAndAdvance(f, 'docs/AGENTS.md', edit);
  expect.soft(outcomes.map(({ path, reviewRequired, next }) => [path, reviewRequired, next])).toEqual([
    ['AGENTS.md', true, 'reviewer'],
    ['.gitignore', true, 'reviewer'],
    ['.gitattributes', true, 'reviewer'],
    [settings, true, 'reviewer'],
    ['.spec/bin/spec.cjs', true, 'reviewer'],
  ]);
  expect(docs).toMatchObject({ reviewRequired: false, status: 'done' });
}, TIMEOUT);

it('PIP-071/S4 The machinery of every spec root counts', async () => {
  const shop = 'apps/shop';
  const mini = 'fixtures/mini';
  const config = 'spec/config.json';
  const f = unitTask((dir) => {
    const source = readFileSync(join(dir, config), 'utf8');
    for (const root of [shop, mini]) {
      put(dir, root + '/' + config, source);
      put(dir, root + '/AGENTS.md', '# Project instructions\n');
    }
  }, ['tests/**', 'fixtures/**/spec/config.json']);
  const outcomes = [];
  for (const root of [shop, mini]) {
    for (const path of [config, 'AGENTS.md']) {
      outcomes.push(await changeAndAdvance(f, root + '/' + path, (dir, file) => { append(dir, file, '\n'); }));
    }
  }
  outcomes.push(await changeAndAdvance(f, 'apps/new/spec/config.json', (dir, path) => {
    put(dir, path, readFileSync(join(dir, config), 'utf8'));
  }));
  expect(outcomes.map(({ path, reviewRequired }) => [path, reviewRequired])).toEqual([
    ['apps/shop/spec/config.json', true],
    ['apps/shop/AGENTS.md', true],
    ['fixtures/mini/spec/config.json', false],
    ['fixtures/mini/AGENTS.md', false],
    ['apps/new/spec/config.json', true],
  ]);
}, TIMEOUT);

it('PIP-071/S6 A docs proposal that changes a role prompt leaves the docs lane', async () => {
  const f = routeFixture(DOCS, { lane: 'docs' });
  await baseRun(f, withCoverage());
  branch(f, DOCS);
  await begin(f, DOCS, 'spec-writer');
  changeFallback(f.fx.repo);
  append(f.fx.repo, 'spec/roles/tester.md', '\nExercise the fallback path.\n');
  const written = await record(f, DOCS, 'spec-writer');
  expect(written.code, written.stdout + written.stderr).toBe(0);
  expect(stageRecord(f, DOCS)).toHaveProperty('lane', 'docs');
  await begin(f, DOCS, 'spec-review');
  const out = await record(f, DOCS, 'spec-review', 'verdict: approve');
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect.soft(stageRecord(f, DOCS)).toHaveProperty('lane', 'full');
  expect.soft(safeJson(out.stdout)).toMatchObject({ next: 'tester' });
}, TIMEOUT);

it("PIP-071/S8 The implementer's prompt allows the machinery a task names", async () => {
  const f = routeFixture(TASK, { touches: ['spec/config.json'] }, {
    setup(dir) {
      const prompt = expandRole(readFileSync(join(REPO, 'roles/implementer.md'), 'utf8'),
        readFileSync(join(REPO, 'roles/_shared.md'), 'utf8'));
      if (prompt === null) throw new Error('Implementer prompt did not expand');
      put(dir, 'spec/roles/implementer.md', prompt);
    },
  });
  const out = await f.fx.spec('', 'next', TASK, '--format', 'json');
  expect(out.code, out.stderr).toBe(0);
  const next = safeJson<{ role: string; task: string }>(out.stdout);
  expect(next?.role).toBe('implementer');
  const instructions = next?.task.split('\n## Working folder\n')[0] ?? '';
  expect(instructions).toMatch(/never change spec files/i);
  const exception = instructions.split(/(?<=[.!?])\s+/).find((sentence) =>
    /\bmachinery\b/i.test(sentence)
    && /\b(?:task|ticket)s?\b/i.test(sentence)
    && /\b(?:names?|named|declares?|declared|lists?|listed|touches)\b/i.test(sentence)
    && /\b(?:exceptions?|except|unless|may|can)\b/i.test(sentence));
  expect(exception, instructions.match(/never change spec files[^\n]*/i)?.[0]).toBeDefined();
}, TIMEOUT);

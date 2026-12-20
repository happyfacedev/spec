import { readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { REPO, validTesterMutations } from '../helpers';
import {
  file, OTHER, scenarioFixture, scopeWithoutScenarios, seed, withScenarioCommand,
} from './scenario-selection-fixture';
import {
  append, check, checkJson, commit, config, failed, gitOk, message, names, passed, proposal, put, quote, start,
  PROP, PRV, SET, TIMEOUT, type Invocation, type Selection,
} from './stage-selection-fixture';

const HELPER = 'tests/helper.ts';
const SCOPE = 'tests/scope.test.ts';
const FIRST_IMPORTER = 'tests/first.test.ts';
const SECOND_IMPORTER = 'tests/second.test.ts';
const SIMPLE_HELPER = 'export const value = 1;\nexport type Value = number;\n';
const editHelper = (dir: string, path = HELPER) => {
  append(dir, path, '\nexport const changed = true;\n');
};
const setupFiles = (dir: string, files: Record<string, string>) => {
  rmSync(join(dir, 'tests'), { recursive: true });
  for (const [path, content] of Object.entries({ [OTHER]: 'export {};\n', ...files })) put(dir, path, content);
};
const testFile = (path: string, ms = 1000) => file(path, [passed('Fixture test in ' + path)], ms);
const otherFile = (ms = 99000) => testFile(OTHER, ms);

type Command = Pick<Invocation, 'mode' | 'args'>;

function assertCalls(f: Selection, before: number, expected: Command[]) {
  const calls = f.calls().slice(before);
  expect.soft(calls.map(({ mode, args }) => ({ mode, args }))).toEqual(expected);
  return calls;
}

async function checkStage(f: Selection, expected: Command, reason?: string) {
  const before = f.calls().length;
  const out = await check(f);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  const [call] = assertCalls(f, before, [expected]);
  if (call?.mode === 'full') expect.soft(call.base).toBe('');
  if (reason) expect.soft(out.stderr).toContain('tests: full run on stage tree: ' + reason);
}

const selected = (...args: string[]): Command => ({ mode: 'scenario', args });
const full: Command = { mode: 'full', args: [] };
const unavailable = 'unavailable evidence';

it.each([
  ['base tip adds the test glob', "import './helper';\n"],
  ['import type', "import type { Value } from './helper';\n"],
  ['await import', "await import('./helper');\n"],
  ['unawaited import', "void import('./helper');\n"],
  ['vi.mock', "import { vi } from 'vitest';\nvi.mock('./helper');\n"],
  ['vi.importActual', "import { vi } from 'vitest';\nawait vi.importActual('./helper');\n"],
] as const)('PIP-041/S23 Only the tests that import the changed helper are selected (%s)', async (variant, secondSource) => {
  const baseOnly = variant === 'base tip adds the test glob';
  const f = scenarioFixture({
    setup(dir) {
      setupFiles(dir, { [HELPER]: SIMPLE_HELPER, [FIRST_IMPORTER]: "import './helper';\n", [SECOND_IMPORTER]: secondSource });
      scopeWithoutScenarios(dir);
    },
    configure(cfg) { cfg.testGlobs = [baseOnly ? 'tests/**/*.test.ts' : 'tests/**']; },
  });
  const importers = [testFile(FIRST_IMPORTER), testFile(SECOND_IMPORTER)];
  f.results('full', [], { files: [...importers, otherFile()] });
  f.results('scenario', [], { files: importers });
  await seed(f);
  await start(f, 'implementer');
  editHelper(f.fx.repo);
  if (baseOnly) {
    gitOk(f.fx, 'commit', '-qm', 'Change the helper on the ticket', '--', HELPER);
    const base = join(f.scratch, 'base');
    gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
    config(base, (cfg) => { cfg.testGlobs = ['tests/**/*.test.ts', HELPER]; });
    commit(f.fx, 'Recognize the helper on the base tip only', base);
  }
  await checkStage(f, selected(FIRST_IMPORTER, SECOND_IMPORTER));
}, TIMEOUT);

it.each([false, true])('PIP-041/S24 A test imports a changed helper through another file (new importer: %s)', async (newImporter) => {
  const imported = 'tests/import.test.ts';
  const required = 'tests/require.test.ts';
  const discovered = 'other/new.test.ts';
  const f = scenarioFixture({
    setup(dir) {
      setupFiles(dir, {
        [HELPER]: SIMPLE_HELPER, 'tests/bridge.ts': "export { value } from './helper';\n",
        [imported]: "import './bridge';\n", [required]: "require('./bridge');\n", [SCOPE]: 'export {};\n',
      });
      put(dir, 'vitest.config.ts', `import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/**/*.test.ts', 'other/**/*.test.ts'] } });
`);
    },
  });
  const mapped = [testFile(imported), testFile(required), file(SCOPE, f.rows, 1000)];
  f.results('full', [], { files: [...mapped, otherFile()] });
  f.results('scenario', [], { files: [...mapped, ...(newImporter ? [testFile(discovered)] : [])] });
  await seed(f);
  await start(f, 'implementer');
  editHelper(f.fx.repo);
  if (newImporter) put(f.fx.repo, discovered, "import '../tests/bridge';\n");
  await checkStage(f, selected(...(newImporter ? [discovered] : []), imported, required, SCOPE));
}, TIMEOUT);

const uncertainEdges = [
  ['non-literal require', "const required = './known';\nrequire(required);\n"],
  ['non-literal import', "const imported = './known';\nawait import(imported);\n"],
  ['import.meta.glob', "import.meta.glob('./*.ts');\n"],
  ['missing target', "import './missing';\n"],
  ['cycle', "import './cycle';\n"],
  ['escaping symlink', "import './escaping';\n"],
] as const;

it.each([
  ...uncertainEdges.map(([variant, source]) => ({ variant, source, outcome: 'both' } as const)),
  { variant: 'new URL to data', source: "new URL('./data.txt', import.meta.url);\n", outcome: 'scope' },
  { variant: 'new URL to the helper', source: "new URL('./helper.ts', import.meta.url);\n", outcome: 'scope' },
  { variant: 'product code', source: "import '../src/other';\n", outcome: 'scope' },
  { variant: 'deleted helper', source: 'export {};\n', outcome: 'full' },
  { variant: 'renamed helper', source: 'export {};\n', outcome: 'full' },
  { variant: 'unparseable helper', source: 'export {};\n', outcome: 'full' },
] as const)('PIP-041/S25 An uncertain test is selected; an uncertain helper requires the full command ($variant)', async ({ variant, source, outcome }) => {
  const other = 'tests/other.test.ts';
  const f = scenarioFixture({
    setup(dir) {
      setupFiles(dir, {
        [HELPER]: SIMPLE_HELPER, [SCOPE]: "import './helper';\n", [other]: "import './other';\n",
        'tests/other.ts': source, 'tests/known.ts': 'export {};\n', 'tests/data.txt': 'Readable data.\n',
      });
      if (variant === 'cycle') put(dir, 'tests/cycle.ts', "import './other';\n");
      if (variant === 'product code') {
        put(dir, 'src/other.ts', uncertainEdges.map(([, edge]) => edge).join('')
          + "new URL('../tests/helper.ts', import.meta.url);\nimport '../tests/helper';\n");
        put(dir, 'src/cycle.ts', "import './other';\n");
        put(dir, 'src/known.ts', 'export {};\n');
      }
    },
    configure(cfg) { cfg.fullSuiteGlobs = []; },
  });
  if (variant === 'escaping symlink' || variant === 'product code') {
    put(f.scratch, 'outside.ts', 'export {};\n');
    const target = variant === 'product code' ? 'src/escaping.ts' : 'tests/escaping.ts';
    symlinkSync(join(f.scratch, 'outside.ts'), join(f.fx.repo, target));
    commit(f.fx, 'Track the escaping import target');
  }
  const scope = file(SCOPE, f.rows, 1000);
  const otherResult = testFile(other);
  f.results('full', [], { files: [scope, otherResult, otherFile()] });
  f.results('scenario', [], { files: outcome === 'both' ? [otherResult, scope] : [scope] });
  await seed(f);
  await start(f, 'implementer');
  const dir = f.fx.repo;
  if (variant === 'deleted helper' || variant === 'renamed helper') {
    put(dir, SCOPE, 'export {};\n');
    if (variant === 'deleted helper') rmSync(join(dir, HELPER));
    else gitOk(f.fx, 'mv', HELPER, 'tests/renamed-helper.ts');
  } else if (variant === 'unparseable helper') {
    put(dir, HELPER, 'export const value = ;\n');
  } else {
    editHelper(dir);
  }
  if (outcome === 'full') await checkStage(f, full, unavailable);
  else await checkStage(f, outcome === 'both' ? selected(other, SCOPE) : selected(SCOPE));
}, TIMEOUT);

it.each([{ scopeMs: 50000, over: true }, { scopeMs: 49999, over: false }])(
  'PIP-041/S26 Helper importers count toward the time limit ($scopeMs ms scope)', async ({ scopeMs, over }) => {
    const f = scenarioFixture({ setup(dir) {
      setupFiles(dir, {
        [HELPER]: SIMPLE_HELPER, [SCOPE]: "import './helper';\n", [FIRST_IMPORTER]: "import './helper';\n",
      });
    } });
    const importers = [file(SCOPE, f.rows, scopeMs), testFile(FIRST_IMPORTER, 1)];
    f.results('full', [], { files: [...importers, otherFile(99999 - scopeMs)] });
    f.results('scenario', [], { files: importers });
    await seed(f);
    await start(f, 'implementer');
    editHelper(f.fx.repo);
    await checkStage(f, over ? full : selected(FIRST_IMPORTER, SCOPE), over ? 'selection above half the file time' : undefined);
  }, TIMEOUT,
);

it.each(['resolved', 'unresolved', 'over half'] as const)('PIP-041/S27 Proof uses the same helper importers (%s)', async (variant) => {
  const relay = 'tests/helper-link.ts';
  const codeLink = 'src/helper-link.ts';
  const baseLink = 'export const value = 0;\n';
  const relaySource = "export { value } from './helper';\n";
  const f = await proposal('implementer', { lane: 'build', setup: withScenarioCommand({
    setup(dir) {
      setupFiles(dir, { [HELPER]: SIMPLE_HELPER, [FIRST_IMPORTER]: "import './helper';\n",
        [SECOND_IMPORTER]: "import '../src/helper-link';\n", [relay]: relaySource });
      put(dir, codeLink, baseLink);
    },
    configure(cfg, _scenario, _full, scratch) {
      const log = `cat ${codeLink} >> ${quote(join(scratch, 'relay-at-run'))} && `;
      cfg.scenarioTestCommand = log + String(cfg.scenarioTestCommand);
      cfg.testCommand = log + String(cfg.testCommand);
    },
  }) });
  const features = ['PRV-001', 'SET-001'];
  const base = join(f.scratch, 'base');
  gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
  const second = testFile(SECOND_IMPORTER, variant === 'over half' ? 50000 : 1000);
  f.results('full', [], { files: [file(FIRST_IMPORTER, names(base, features).map(passed), 1000), second, otherFile(50000)] });
  await seed(f, base);

  f.fx.apply('reference/PROP-201.implementer.patch');
  const titles = names(f.fx.repo, features);
  append(f.fx.repo, FIRST_IMPORTER, "import { it } from 'vitest';\n"
    + titles.map((title) => `it(${JSON.stringify(title)}, () => {});\n`).join(''));
  // The stage resolves the link to the test-side relay. Proof restores the ordinary product module.
  rmSync(join(f.fx.repo, codeLink));
  symlinkSync(`../${relay}`, join(f.fx.repo, codeLink));
  if (variant === 'unresolved') rmSync(join(f.fx.repo, HELPER));
  else editHelper(f.fx.repo);
  put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
  put(f.scratch, 'relay-at-run', '');
  const green = [file(FIRST_IMPORTER, titles.map(passed)), second];
  const red = [file(FIRST_IMPORTER, titles.map((title) => title === PRV || title === SET ? failed(title) : passed(title))), second];
  f.results('scenario', [], { files: green });
  f.results('full', [], { files: [...green, otherFile()] });
  f.results('scenario-proof', [], { files: red, code: 1 });
  f.results('proof', [], { files: [...red, otherFile()], code: 1 });

  const before = f.calls().length;
  const out = await check(f, 'implementer', PROP, message('implementer', PROP, validTesterMutations('PRV-001/S4', 'SET-001/S4')));
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  const paths = [FIRST_IMPORTER, SECOND_IMPORTER];
  const [stage, proof] = assertCalls(f, before, variant === 'resolved'
    ? [selected(...paths), { mode: 'scenario-proof', args: paths }] : [full, { mode: 'proof', args: [] }]);
  if (variant !== 'resolved') {
    expect.soft(stage?.base).toBe('');
    expect.soft(proof?.base).toBe('');
    const reason = variant === 'unresolved' ? unavailable : 'selection above half the file time';
    expect.soft(out.stderr).toContain(`tests: full run on stage tree: ${reason}`);
    expect.soft(out.stderr).toContain(`tests: full run on proof tree: ${reason}`);
  }
  expect.soft(stage?.cwd).toBe(realpathSync(f.fx.repo));
  expect.soft(proof?.cwd).not.toBe(stage?.cwd);
  expect.soft(readFileSync(join(f.scratch, 'relay-at-run'), 'utf8')).toBe(relaySource + baseLink);
}, TIMEOUT);

it.each([
  ['edit data', 'tests/data.json', '{"edited":true}\n'],
  ['add data', 'tests/data.json', '{"added":true}\n'],
  ['edit orphan module', 'tests/orphan.ts', 'export const edited = true;\n'],
  ['add orphan module', 'tests/orphan.ts', 'export const added = true;\n'],
] as const)('PIP-041/S28 A change to an unimported data file forces the full command (%s)', async (variant, path, content) => {
  const data = 'tests/data.test.ts';
  const f = scenarioFixture({
    setup(dir) {
      setupFiles(dir, {
        [SCOPE]: 'export {};\n',
        [data]: "import { readFileSync } from 'node:fs';\nreadFileSync('tests/data.json', 'utf8');\n",
      });
      if (variant !== 'add data') put(dir, 'tests/data.json', '{}\n');
      if (variant === 'edit orphan module') put(dir, path, SIMPLE_HELPER);
    },
    configure(cfg) { cfg.fullSuiteGlobs = []; },
  });
  const scope = file(SCOPE, f.rows, 1000);
  f.results('full', [], { files: [scope, testFile(data), otherFile()] });
  f.results('scenario', [], { files: [scope] });
  await seed(f);
  await start(f, 'implementer');
  put(f.fx.repo, path, content);
  const dataChanged = path.endsWith('.json');
  await checkStage(f, dataChanged ? full : selected(SCOPE), dataChanged ? unavailable : undefined);
}, TIMEOUT);

it('PIP-041/S29 Changing the partition helper runs the full suite', async () => {
  const helper = 'tests/cli/partitioned-it.ts';
  const scope = 'tests/cli/scope.test.ts';
  const guard = 'tests/cli/partitioned-suites.test.ts';
  const part = 'tests/cli/part.test.ts';
  const { fullSuiteGlobs } = JSON.parse(readFileSync(join(REPO, 'spec/config.json'), 'utf8')) as { fullSuiteGlobs: string[] };
  const f = scenarioFixture({
    setup(dir) {
      setupFiles(dir, {
        [helper]: SIMPLE_HELPER, [scope]: 'export {};\n',
        [guard]: "import { readFileSync } from 'node:fs';\nreadFileSync('tests/cli/partitioned-it.ts', 'utf8');\n",
        [part]: "await import('./part-suite');\n", 'tests/cli/part-suite.ts': "import './partitioned-it';\n",
      });
    },
    configure(cfg) { cfg.fullSuiteGlobs = fullSuiteGlobs; },
  });
  f.results('full', [], { files: [file(scope, f.rows, 1000), testFile(guard), testFile(part), otherFile()] });
  await seed(f);
  await start(f, 'implementer');
  editHelper(f.fx.repo, helper);
  await checkStage(f, full, 'fullSuiteGlobs match');
}, TIMEOUT);

const resolutions = [
  ['tests/plain.ts', 'tests/extensionless.test.ts', './plain'],
  ['tests/bridge.ts', 'tests/js.test.ts', './bridge.js'],
  ['tests/nested/index.ts', 'tests/index.test.ts', './nested'],
] as const;

it.each(resolutions)('PIP-041/S30 Runner resolution identifies the changed helpers (%s)', async (helper, test) => {
  const f = scenarioFixture({ setup(dir) {
    setupFiles(dir, Object.fromEntries(resolutions.flatMap(([target, importer, specifier]) =>
      [[target, SIMPLE_HELPER], [importer, `import '${specifier}';\n`]],
    )));
    scopeWithoutScenarios(dir);
  } });
  f.results('full', [], { files: [...resolutions.map(([, importer]) => testFile(importer)), otherFile()] });
  f.results('scenario', [], { files: [testFile(test)] });
  await seed(f);
  await start(f, 'implementer');
  editHelper(f.fx.repo, helper);
  await checkStage(f, selected(test));
}, TIMEOUT);

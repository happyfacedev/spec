import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { gitFixture, report, tempDir, validTesterMutations } from '../helpers';
import { append, approved, commit, config, entry, failed, gitOk, names, passed, put, quote, setTicket, withHistory, type Row } from './stage-selection-fixture';

export const TICKET = 'PROP-201';
export const PRV = 'PRV-001/S4';
export const SET = 'SET-001/S4';
export const UNDOCUMENTED = 'PRV-001/S5';
export const PRV_TITLE = PRV + ' Streams from gemini';
export const SET_TITLE = SET + ' Enable gemini';
export const PRV_FILE = 'tests/PRV-001.test.ts';
export const SET_FILE = 'tests/SET-001.test.ts';
export const PROOF_NOTICE = 'tests: running the proof run on the code before the build';
export const proofNeedsChangedTest = /passing test.*branch.*(?:added or changed|changed or added)/i;
export const unchangedSource = /unchanged.*base|base.*unchanged/i;
export const noLiteralTitle = /no matching .*literal.*(?:test|title)/i;
export const redRequired = (id: string) => `every test of the new or changed scenarios (${id}) passes on the current code; tests come before the code, so at least one must fail until the implementer's change`;

const PRV_FEATURE = 'spec/modules/providers/features/PRV-001-stream-a-reply.md';
const SET_FEATURE = 'spec/modules/settings/features/SET-001-enable-providers.md';
const STUB_FILE = 'src/document-proof.ts';
const ORIGINAL_ASSERTION = "expect(reply.content).toContain('Hel');";
export const UPDATED_ASSERTION = "expect(reply.content).toContain('Hello');";
export const TEST_STUB = "export function unavailable(): never { throw new Error('SPEC-STUB PROP-201'); }\n";
const scenario = (number: number, title: string, value: string) =>
  `### S${number}: ${title}\nGiven "claude" is enabled\nWhen the user sends a message\nThen the reply contains "${value}"\n\n`;
const settingsScenario = (then: string) =>
  `### S4: Enable gemini\nGiven the API key for "claude" exists\nWhen the user enables "claude"\nThen ${then}\n\n`;

export function insertScenario(dir: string, file: string, block: string) {
  const before = readFileSync(join(dir, file), 'utf8');
  expect(before).toContain('## Rules\n');
  put(dir, file, before.replace('## Rules\n', block + '## Rules\n'));
}

const RUNNER = `
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
const [scratch, stage, report] = process.argv.slice(2);
const tree = realpathSync(process.cwd()) === stage ? 'stage' : 'proof';
appendFileSync(join(scratch, 'calls'), JSON.stringify({
  tree, cwd: realpathSync(process.cwd()), stub: existsSync('${STUB_FILE}'),
  provider: readFileSync('${PRV_FILE}', 'utf8'), settings: readFileSync('${SET_FILE}', 'utf8'),
}) + '\\n');
for (let n = 0; existsSync(join(scratch, tree + '-gate')) && n < 1000; n++) await setTimeout(20);
const { body, exit } = JSON.parse(readFileSync(join(scratch, tree + '.json'), 'utf8'));
if (body !== null) writeFileSync(report, JSON.stringify(body));
process.exitCode = exit;
`;

type RunTree = 'stage' | 'proof';
type Call = { tree: RunTree; cwd: string; stub: boolean; provider: string; settings: string };
export function readCheck(out: { stdout: string; stderr: string }) {
  expect(out.stdout, out.stderr).not.toBe('');
  return JSON.parse(out.stdout) as { ok: boolean; problems: string[]; report: { documents?: string[] } };
}

export function moveProviderTest(root: string) {
  const file = join(root, PRV_FILE);
  const body = readFileSync(file, 'utf8');
  const start = body.indexOf(`\nit('${PRV_TITLE}'`);
  const end = body.indexOf('\n});\n', start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const moved = 'tests/moved-provider.test.ts';
  const definition = body.slice(start + 1, end + '\n});\n'.length);
  put(root, moved, `${body.split('\n\n')[0]}\n\n${definition.replace(/^ {2}/gm, '    ').replace(`'${PRV_TITLE}'`, `"${PRV_TITLE}"`)}`);
  writeFileSync(file, body.slice(0, start) + body.slice(end + '\n});\n'.length));
  return moved;
}

export async function documentationStage(options: {
  writer?: string[]; addedOnly?: boolean; onlyChanged?: boolean; unchangedTest?: boolean; extra?: boolean; settingsOnly?: boolean;
  role?: 'tester' | 'implementer' | 'reviewer'; history?: object[]; seedRunning?: boolean; flakyRerun?: boolean; buildHistory?: boolean;
  docsUncovered?: string[];
  settingsChanged?: boolean;
  settingsTest?: string;
  configureBase?: (cfg: Record<string, unknown>, scratch: string) => void;
} = {}) {
  const role = options.role ?? 'tester';
  const scratch = tempDir('spec-doc-proof-');
  const log = join(scratch, 'calls');
  const runner = join(scratch, 'runner.mjs');
  writeFileSync(runner, RUNNER);
  writeFileSync(log, '');
  const fx = gitFixture('document-proof', {
    setup(dir) {
      config(dir, (cfg) => {
        cfg.maxTestRuns = 1;
        cfg.flakyRerun = options.flakyRerun ?? false;
        options.configureBase?.(cfg, scratch);
      });
      if (options.settingsOnly || options.settingsChanged) {
        insertScenario(dir, SET_FEATURE, settingsScenario('enabling succeeds'));
        append(dir, SET_FILE, options.settingsTest ?? `\nit('${SET_TITLE}', () => {\n  const { app } = setup();\n  expect(app.enable('claude').ok).toBe(true);\n});\n`);
      }
      if (!options.settingsOnly && !options.addedOnly) {
        insertScenario(dir, PRV_FEATURE, scenario(4, 'Streams from gemini', 'Hel'));
        if (options.unchangedTest) {
          append(dir, PRV_FILE, `\nit('${PRV_TITLE}', () => {\n  const { app } = setup({ scripts: { claude: [token('Hel'), token('lo'), done(1, 2)] } });\n  const reply = ok(app.send('Hi'));\n  ${ORIGINAL_ASSERTION}\n});\n`);
        }
      }
      const history = [entry('spec-writer', {
        ...(options.writer ? { documents: options.writer } : {}),
        ...(options.docsUncovered ? { lane: 'docs' } :
          options.role === 'implementer' || options.buildHistory ? { lane: 'build' } : {}),
      }), options.docsUncovered ? { ...approved, uncoveredScenarios: options.docsUncovered } : approved, ...(options.history ?? [])];
      setTicket(dir, TICKET, (source) => withHistory(
        options.seedRunning ? source.replace('status: open\nstage: null', `status: in_progress\nstage: ${role}`) : source,
        history,
      ));
    },
  });
  const command = `${quote(process.execPath)} ${quote(runner)} ${quote(scratch)} ${quote(realpathSync(fx.repo))} "{report}"`;
  config(fx.repo, (cfg) => { cfg.testCommand = command; });
  commit(fx, 'Configure the fixture runner on base');
  gitOk(fx, 'switch', '-qc', 'ticket/' + TICKET);
  if (options.settingsOnly) {
    const source = readFileSync(join(fx.repo, SET_FEATURE), 'utf8');
    const base = settingsScenario('enabling succeeds');
    expect(source).toContain(base);
    put(fx.repo, SET_FEATURE, source.replace(base, settingsScenario('the enabled list contains "claude"')));
  } else if (options.addedOnly) {
    insertScenario(fx.repo, PRV_FEATURE, scenario(4, 'Streams from gemini', 'Hello'));
  } else {
    const source = readFileSync(join(fx.repo, PRV_FEATURE), 'utf8');
    expect(source).toContain(scenario(4, 'Streams from gemini', 'Hel'));
    put(fx.repo, PRV_FEATURE, source.replace(scenario(4, 'Streams from gemini', 'Hel'), scenario(4, 'Streams from gemini', 'Hello')));
  }
  if (options.settingsChanged) {
    const source = readFileSync(join(fx.repo, SET_FEATURE), 'utf8');
    put(fx.repo, SET_FEATURE, source.replace(settingsScenario('enabling succeeds'), settingsScenario('the enabled list contains "claude"')));
  } else if (!options.onlyChanged && !options.settingsOnly) insertScenario(fx.repo, SET_FEATURE, settingsScenario('the enabled list contains "claude"'));
  if (options.extra) insertScenario(fx.repo, PRV_FEATURE, scenario(5, 'New streaming behaviour', 'New'));
  commit(fx, 'Approve the fixture spec delta');

  if (!options.seedRunning) {
    const started = await fx.spec('', 'ticket', 'start', TICKET, role);
    expect(started.code, started.stderr).toBe(0);
  }
  if (role !== 'reviewer' && !options.settingsOnly) append(fx.repo, PRV_FILE, options.unchangedTest
    ? "\nit('Unrelated test', () => { expect('x').toHaveLength(1); });\n"
    : `\nit('${PRV_TITLE}', () => {\n  const { app } = setup({ scripts: { claude: [token('Hel'), token('lo'), done(1, 2)] } });\n  const reply = ok(app.send('Hi'));\n  ${UPDATED_ASSERTION}\n});\n`);
  if (role !== 'reviewer' && !options.onlyChanged && !options.settingsOnly && !options.settingsChanged) append(fx.repo, SET_FILE, `\nit('${SET_TITLE}', () => {\n  const { app } = setup();\n  app.enable('claude');\n  expect(app.config.enabled).toContain('claude');\n});\n`);
  if (options.extra) append(fx.repo, PRV_FILE, `\nit('${UNDOCUMENTED} New streaming behaviour', () => { expect('New').toHaveLength(3); });\n`);

  const inventory = names(fx.repo, ['PRV-001', 'SET-001']).map(passed);
  const changes = options.settingsOnly ? [SET] : [PRV, ...(!options.onlyChanged ? [SET] : []), ...(options.extra ? [UNDOCUMENTED] : [])];
  const message = (documents: string[] = []) => report(`role: ${role}\nticket: ${TICKET}\nresult: done\nsummary: Check the documented cases\n${validTesterMutations(...changes)}${documents.length ? '\ndocuments: ' + JSON.stringify(documents) : ''}`);
  const editTest = () => {
    const path = join(fx.repo, PRV_FILE);
    const original = readFileSync(path, 'utf8');
    expect(original).toContain(ORIGINAL_ASSERTION);
    const at = original.lastIndexOf(ORIGINAL_ASSERTION);
    writeFileSync(path, original.slice(0, at) + UPDATED_ASSERTION + original.slice(at + ORIGINAL_ASSERTION.length));
  };
  function results(tree: RunTree, rows: readonly Row[] | null = inventory, providerFile = PRV_FILE) {
    const tests = (file: string, filter: (row: Row) => boolean) => ({ name: file, status: 'passed', assertionResults: rows?.filter(filter) });
    const body = rows && { testResults: [
      tests(providerFile, (row) => row.title.startsWith('PRV-001/')),
      tests(SET_FILE, (row) => row.title.startsWith('SET-001/')),
    ] };
    writeFileSync(join(scratch, tree + '.json'), JSON.stringify({ body, exit: rows?.some((row) => row.status === 'failed') ? 1 : 0 }));
  }
  results('stage');
  results('proof');
  return {
    fx, scratch, inventory, message, editTest, results,
    addStub: () => { put(fx.repo, STUB_FILE, TEST_STUB); },
    rowsWithFailure: (name: string) => inventory.map((row) => row.title === name ? failed(name) : row),
    calls: (): Call[] => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Call) : [],
    check: (docs: string[] = []) => fx.spec(message(docs), 'check-report', role, TICKET, '--format', 'json'),
    advance: (docs: string[] = []) => fx.spec(message(docs), 'ticket', 'advance', TICKET, '--report', '-', '--format', 'json'),
  };
}

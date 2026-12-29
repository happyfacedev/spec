// PIP-061: a ticket whose reviewer asked for changes, in its own worktree of a chat-mini copy. Main lacks PRV-002/S4;
// PROP-201's branch adds it, rewords PRV-002/S3, and holds a commit per stage. The test command reads the tests of the
// tree it runs in: `expect(read(<file>)).toContain(<text>)` fails on its assertion while the file lacks the text, and
// with an error while the file holds a SPEC-STUB. So a test gives its real result on the code before the implementation.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { eventPath, splitInlineHistory } from '../../src/core/ticket-events';
import { report, tempDir, testEdits, validTesterMutations } from '../helpers';
import { accepted, advance, records, startStage, worktree } from './merge-stage-fixture';
import { JSON_ARGS, commit, config, fixture, g, invoke, pinnedLayout, read, replace, ticketPath, write } from './next-waits-fixture';
import { FALLBACK, ticket } from './short-route-fixture';
import { checkJson, quote } from './stage-selection-fixture';

export { FALLBACK };
export const TIMEOUT = 300_000;
export const PROP = 'PROP-201';
export const BUG = 'BUG-301';
export const S4 = 'PRV-002/S4';
export const SET = 'SET-001/S4';
export const S4_TITLE = `${S4} Fallback provider not enabled`;
export const SET_TITLE = `${SET} Enable twice`;
export const CODE = 'src/fallback.ts';
export const TEST = 'tests/fallback.test.ts';
export const CHAIN_TEST = 'tests/chain.test.ts';
export const NOTES = 'docs/spec/notes.md';
export const R1 = '- R1: The fallback is used only when it is enabled in this workspace (INV-001)';
export const R2 = '- R2: One fallback per reply. No chains.';
export const PROOF = 'tests: running the proof run on the code before the build';
export const DELAY = 'retryAfterMs = 500';
export const STOPPED = "stopReason = 'rate_limited'";
export const NOT_PROVED = (id: string) => `no test of ${id} added or changed since the review fails on the code before the implementation; write one that fails there on what it asserts, or hand the test to the tester`;

const SET_FEATURE = 'spec/modules/settings/features/SET-001-enable-providers.md';
const S3_LAST = 'And "mistral" is never called (R2)\n';
export const S3_DELAY = 'And the delay is the one "gpt" gave\n';

type Reads = readonly [file: string, text: string];
export const testOf = (title: string, ...reads: Reads[]): string =>
  `it('${title}', () => {\n${reads.map(([file, text]) => `  expect(read('${file}')).toContain(${JSON.stringify(text)});\n`).join('')}});\n`;
export const testFile = (...tests: string[]): string =>
  `import { readFileSync } from 'node:fs';\nimport { expect, it } from 'vitest';\n\nconst read = (path: string) => readFileSync(path, 'utf8');\n\n${tests.join('\n')}`;

const RUNNER = `
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [log, report, ...files] = process.argv.slice(2);
appendFileSync(log, JSON.stringify({ cwd: process.cwd(), files }) + '\\n');
const chosen = files.length > 0 ? files : readdirSync('tests').filter((name) => name.endsWith('.test.ts')).map((name) => 'tests/' + name);
const result = (title, body) => {
  for (const [, file, text] of body.matchAll(/expect\\(read\\('([^']+)'\\)\\)\\.toContain\\((".*")\\);/g)) {
    const source = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const failed = (name, message) => ({ title, status: 'failed', failureDetails: [{ name }], failureMessages: [name + ': ' + message] });
    if (source.includes('SPEC-STUB')) return failed('Error', 'SPEC-STUB PROP-201');
    if (!source.includes(JSON.parse(text))) return failed('AssertionError', 'expected ' + file + ' to contain ' + text);
  }
  return { title, status: 'passed' };
};
const testResults = chosen.filter((file) => existsSync(file)).map((file) => {
  const tests = [...readFileSync(file, 'utf8').matchAll(/^it\\('([^']+)'([\\s\\S]*?)^\\}\\);/gm)];
  const assertionResults = tests.map(([, title, body]) => result(title, body));
  return { name: join(process.cwd(), file), status: assertionResults.some((t) => t.status === 'failed') ? 'failed' : 'passed', assertionResults };
});
writeFileSync(report, JSON.stringify({ testResults }));
process.exitCode = testResults.some((file) => file.status === 'failed') ? 1 : 0;
`;

export interface Finding { cites: string[]; spec?: true; tests?: true }
const finding = ({ cites, ...marks }: Finding) => ({ cites, class: 'C9', text: 'Fix this', ...marks });
/** The findings of PIP-061/S1. */
export const FINDINGS: Finding[] = [{ cites: ['PRV-002/R1'], spec: true }, { cites: [S4], tests: true }];

export interface Options {
  id?: typeof PROP | typeof BUG;
  findings?: Finding[];
  /** The tester's commit holds a stub of src/fallback.ts, and maybe a second test of PRV-002/S4. */
  stub?: boolean;
  secondTest?: boolean;
  scenarioCommand?: boolean;
  /** Store stage records in the ticket's separate event log. */
  splitHistory?: boolean;
  /** Files main holds before the ticket starts. */
  files?: Record<string, string>;
  /** Files the first implementer stage changes besides the fallback. */
  branch?: Record<string, string>;
  /** The last recorded stage: the reviewer's by default. */
  until?: 'spec-review' | 'tester';
  /** The lane of PROP-201, full by default. With 'build' its first implementer stage is recorded with the tests, and no tester's. */
  lane?: 'build' | 'docs';
  /** What the spec review's record holds besides its approval, and a further edit of the spec-writer's. */
  approval?: object;
  written?: (text: string) => string;
}

/** The ticket with every stage up to the reviewer's "changes" recorded and committed. */
export function reviewRound(prefix: string, options: Options = {}) {
  const id = options.id ?? PROP;
  const proposal = id === PROP;
  const scratch = tempDir(`${prefix}-runs-`);
  const log = join(scratch, 'log');
  const runner = join(scratch, 'runner.mjs');
  writeFileSync(runner, RUNNER);
  const command = `${quote(process.execPath)} ${quote(runner)} ${quote(log)} "{report}"`;
  const { lane } = options;
  const about = proposal ? { touches: ['PRV-002'], ...(lane ? { lane } : {}) } : { touches: [], violates: [SET] };
  let written = '';
  const fx = fixture(prefix, [id], (dir) => {
    pinnedLayout(dir);
    written = read(dir, FALLBACK).replace(S3_LAST, S3_DELAY + S3_LAST);
    if (proposal) {
      replace(dir, FALLBACK, /### S4: [\s\S]*?(?=## Rules\n)/, '');
      replace(dir, 'tests/PRV-002.test.ts', /it\('PRV-002\/S4 [\s\S]*?^\}\);\n/m, '');
    }
    replace(dir, SET_FEATURE, '## Rules\n', '### S4: Enable twice\nGiven "gpt" is enabled\nWhen the user enables "gpt" again\nThen it stays enabled (R1)\n\n## Rules\n');
    config(dir, {
      testCommand: command, specGlobs: ['docs/spec/**'],
      ...(options.scenarioCommand ? { scenarioTestCommand: `${command} {testFiles}` } : {}),
    });
    write(dir, NOTES, 'Notes of the project.\n');
    write(dir, ticketPath(id), ticket(id, about));
    for (const [path, text] of Object.entries(options.files ?? {})) write(dir, path, text);
  });
  const wt = worktree(fx, id);
  const history: object[] = [];
  /** Records a stage as pipeline.AdvanceTicket does: one commit of the ticket file and the stage's files. */
  const record = (role: string, extra: object = {}, files: Record<string, string> = {}) => {
    history.push({ at: `2026-10-28T10:${String(history.length).padStart(2, '0')}:00.000Z`, role, result: 'done', summary: 'Recorded stage', verdict: null, assumed: [], ...extra });
    const file = ticketPath(id);
    const definition = ticket(id, { ...about, history });
    const split = options.splitHistory ? splitInlineHistory(definition) : null;
    write(wt, file, split?.definition ?? definition);
    const paths = [file, ...Object.keys(files)];
    if (split) {
      const log = eventPath(file);
      write(wt, log, split.events);
      paths.push(log);
    }
    for (const [path, text] of Object.entries(files)) write(wt, path, text);
    return commit(wt, `${id} ${role}: Recorded stage`, ...paths);
  };

  const title = proposal ? S4_TITLE : SET_TITLE;
  if (proposal) {
    record('spec-writer', lane ? { lane, documents: ['PRV-002/S3'] } : {}, { [FALLBACK]: options.written?.(written) ?? written });
    record('spec-review', { verdict: 'approve', ...options.approval });
  }
  const mutations = [{ scenario: proposal ? S4 : SET, wrong: proposal ? 'calls gpt' : 'disables gpt' }];
  const tests = {
    [TEST]: testFile(testOf(title, [CODE, DELAY]), ...(options.secondTest ? [testOf(`${title} later`, [CODE, DELAY])] : [])),
    ...(proposal ? { [CHAIN_TEST]: testFile(testOf('PRV-002/S3 Fallback provider also rate-limits', ['src/app.ts', ''])) } : {}),
  };
  if (options.until !== 'spec-review' && lane !== 'build') {
    record('tester', { ...(proposal ? { documents: ['PRV-002/S3'] } : {}), mutations }, {
      ...tests, ...(options.stub ? { [CODE]: "throw new Error('SPEC-STUB PROP-201');\n" } : {}),
    });
  }
  if (options.until === undefined) {
    record('implementer', { reviewRequired: true, ...(lane === 'build' ? { mutations } : {}) }, {
      ...(lane === 'build' ? tests : {}), [CODE]: `export const ${DELAY};\n`, ...options.branch,
    });
    record('reviewer', { verdict: 'changes', findings: (options.findings ?? FINDINGS).map(finding) });
  }

  const s = {
    fx, wt, id, record,
    start: (role = 'implementer') => startStage(fx, id, role),
    done: (extra = '', role = 'implementer') => report(`role: ${role}\nticket: ${id}\nresult: done\nsummary: Answered the review\n${extra}`),
    /** A hand-off to the tester. */
    handoff: (extra = '') => report(`role: implementer\nticket: ${id}\nresult: blocked\nsummary: One test is wrong\nblockers: [{ text: "The test of ${S4} is wrong", cites: [${S4}], tests: true }]\n${extra}`),
    async check(message: string, role = 'implementer') {
      rmSync(log, { force: true });
      const out = await invoke(wt, ['check-report', role, id, ...JSON_ARGS], { stdin: message });
      return { ...checkJson(out), stderr: out.stderr };
    },
    advance: (message: string) => advance(fx, id, message),
    accept: (message: string) => accepted(fx, id, message),
    history: () => records(wt, id),
    /** The files each test run of the last check was given, with the tree it ran in. */
    runs: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [])
      .map((line) => JSON.parse(line) as { cwd: string; files: string[] })
      .map(({ cwd, files }) => ({ tree: cwd === wt ? 'stage' : 'proof', files })),
    committed: () => g(wt, 'show', '--name-only', '--format=', 'HEAD').split('\n').filter(Boolean),
    /** Replaces the test of the finding's scenario: it reads the implementation's second line. */
    strengthen(...reads: Reads[]) {
      write(wt, TEST, testFile(testOf(title, ...(reads.length > 0 ? reads : [[CODE, DELAY], [CODE, STOPPED]] as Reads[])),
        ...(options.secondTest ? [testOf(`${title} later`, [CODE, DELAY])] : [])));
    },
    /** The first build stage's tests and code. */
    build: () => {
      for (const [path, text] of Object.entries(tests)) write(wt, path, text);
      write(wt, CODE, `export const ${DELAY};\n`);
    },
    /** The code of a fix. */
    code: () => { write(wt, CODE, `export const ${DELAY};\nexport const ${STOPPED};\n`); },
    spec: (from: string | RegExp, to: string) => { replace(wt, FALLBACK, from, to); },
  };
  return s;
}
export type Round = ReturnType<typeof reviewRound>;

export const LISTED = testEdits([TEST, S4]);
export const TESTER_DONE = report(`role: tester\nticket: ${PROP}\nresult: done\nsummary: Repaired the test\n${validTesterMutations(S4)}`);

/** The fix stage of PIP-061/S1, started, with its three changes made. */
export async function fixStage(prefix: string, options: Options = {}): Promise<Round> {
  const s = reviewRound(prefix, options);
  await s.start();
  s.code();
  s.spec(R1, R1.replace('is used', 'answers'));
  s.strengthen();
  expect(g(s.wt, 'status', '--porcelain').split('\n').length).toBeGreaterThan(2);
  return s;
}

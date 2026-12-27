// PIP-063: a chat-mini copy whose test commands report the tests of the files they are given, from a
// manifest the test can rewrite without changing a tracked file. Each call is logged.
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { REPO, gitFixture, tempDir } from '../helpers';
import { launch } from './ordered-turn-fixture';
import { cli, config, gitOk, passed, put, quote, waitFor } from './stage-selection-fixture';

export interface Row {
  title: string;
  status: string;
  failureMessages?: string[];
}
export type Manifest = Record<string, { tests: Row[]; ms?: number }>;
export interface Call {
  mode: string;
  files: string[];
  filter: string;
  turns: string[];
}

export const PRV = 'test/prv.test.ts';
export const SET = 'test/set.test.ts';
export const CNV = 'test/cnv.test.ts';
export const S1 = 'PRV-002/S1 Fallback enabled';
export const S3 = 'PRV-002/S3 Fallback provider also rate-limits';
export const SET1 = 'SET-001/S1 Enable';
export const CNV1 = 'CNV-001/S1 Answers';

/** The project of PIP-063/S1: its files hold most of the report's seconds, so a share limit would refuse them. */
export const BATCH: Manifest = {
  [PRV]: { ms: 50_000, tests: [passed(S1), passed(S3), passed('PRV-001/S1 Streams tokens')] },
  [SET]: { ms: 40_000, tests: [passed(SET1), passed('settings smoke')] },
  [CNV]: { ms: 1_000, tests: [passed(CNV1)] },
};

// `full` reports every file of the manifest, filtered by name; any other mode reports the files it
// is given. A file named `raw` beside the manifest replaces the report.
const RUNNER = `
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
const [scratch, mode, ...rest] = process.argv.slice(2);
let report, filter = '', files = [];
if (mode === 'full') [report, filter] = rest;
else {
  report = rest.at(-1).slice('--outputFile='.length);
  files = rest.slice(0, -1);
}
const turns = existsSync('.git/spec-test-runs') ? readdirSync('.git/spec-test-runs').filter((name) => /^[0-9]+$/.test(name)) : [];
appendFileSync(join(scratch, 'calls'), JSON.stringify({ mode, files, filter, turns }) + '\\n');
// A run in the holder's worktree keeps its turn until the gate is removed.
const gate = join(scratch, 'hold-' + basename(process.cwd()));
for (let n = 0; existsSync(gate) && n < 3000; n++) await setTimeout(20);
const raw = join(scratch, 'raw');
if (existsSync(raw)) {
  writeFileSync(report, readFileSync(raw, 'utf8'));
  process.exitCode = 1;
} else {
  const manifest = JSON.parse(readFileSync(join(scratch, 'tests.json'), 'utf8'));
  const pattern = filter ? new RegExp(filter) : null;
  let red = false;
  const testResults = (mode === 'full' ? Object.keys(manifest) : files).map((file) => {
    const { tests = [], ms = 1000 } = manifest[file] ?? {};
    const assertionResults = tests.filter(({ title }) => !pattern || pattern.test(title));
    const bad = assertionResults.some(({ status }) => status === 'failed');
    red ||= bad;
    return { name: join(process.cwd(), file), status: bad ? 'failed' : 'passed', message: '', startTime: 100, endTime: 100 + ms, assertionResults };
  });
  writeFileSync(report, JSON.stringify({ testResults }));
  process.exitCode = red ? 1 : 0;
}
`;

export function batchProject(opts: {
  files?: Manifest | ((dir: string) => Manifest);
  /** Test file and project file contents; a manifest file without one holds no feature ID. */
  sources?: Record<string, string>;
  fileCommand?: boolean;
  setup?: (dir: string) => void;
} = {}) {
  const scratch = realpathSync(tempDir('spec-batch-state-'));
  const script = join(scratch, 'runner.mjs');
  writeFileSync(script, RUNNER);
  const command = (mode: string) => [process.execPath, script, scratch].map(quote).join(' ') + ' ' + mode;
  const manifest = (value: Manifest) => { writeFileSync(join(scratch, 'tests.json'), JSON.stringify(value)); };
  const scenarioCommand = (mode: string) => `${command(mode)} {testFiles} --outputFile="{report}"`;
  const fx = gitFixture('spec-batch', {
    setup(dir) {
      opts.setup?.(dir);
      const files = typeof opts.files === 'function' ? opts.files(dir) : opts.files ?? BATCH;
      manifest(files);
      const sources = { ...Object.fromEntries(Object.keys(files).map((file) => [file, '// test file\n'])), ...opts.sources };
      for (const [path, body] of Object.entries(sources)) put(dir, path, body);
      config(dir, (cfg) => {
        Object.assign(cfg, {
          testCommand: `${command('full')} "{report}" "{filter}"`,
          testGlobs: ['test/**'],
          maxTestRuns: 1,
        });
        if (opts.fileCommand !== false) {
          Object.assign(cfg, { scenarioTestCommand: scenarioCommand('scenario'), fullSuiteGlobs: ['test/support/**'], maxSelectedShare: 0.1 });
        }
      });
    },
  });
  const root = realpathSync(fx.repo);

  const calls = (): Call[] => {
    const log = join(scratch, 'calls');
    if (!existsSync(log)) return [];
    return readFileSync(log, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line) as Call);
  };
  /** Runs the CLI in-process; stderr holds the live notices and then the result's. */
  const spec = async (argv: string[], seen: (live: string) => void = () => undefined, cwd = fx.repo) => {
    let live = '';
    const out = await cli(cwd, 'spec', '', argv, {}, (chunk) => {
      live += chunk;
      seen(live);
    });
    return { ...out, stderr: live + out.stderr };
  };
  const records = () => {
    const dir = resolve(fx.repo, gitOk(fx, 'rev-parse', '--git-common-dir'), 'spec/full-test-reports');
    return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')) : [];
  };
  /** A full report of the clean tree, retained as PIP-041/R2 keeps it. */
  const seed = async () => {
    const out = await spec(['test']);
    expect(out.code, out.stdout + out.stderr).toBe(0);
    expect(records(), 'the full run retained a report').not.toEqual([]);
  };
  /** Another worktree's `spec test` takes the only turn and keeps it until `release`. */
  const holdTurn = async () => {
    const other = join(tempDir('spec-batch-holder-'), 'holder-tree');
    gitOk(fx, 'worktree', 'add', '-q', '--detach', other, 'HEAD');
    const gate = join(scratch, 'hold-holder-tree');
    writeFileSync(gate, '');
    const before = calls().length;
    const entry = ['--import', join(REPO, 'node_modules/tsx/dist/loader.mjs'), join(REPO, 'src/cli/main.ts')];
    const holder = launch(other, entry, ['test'], {}, join(other, 'spec'));
    await waitFor(() => calls().length > before || holder.closed, holder.done, 'the other worktree starts its run', 30_000);
    expect(holder.closed, holder.stdout + holder.stderr).toBe(false);
    return { release: () => { rmSync(gate, { force: true }); }, done: holder.done };
  };
  /** Runs a command while the only turn is held: it must answer with no test command and no wait. */
  const whileHeld = async (argv: string[]) => {
    const holder = await holdTurn();
    const before = calls().length;
    let waited = false;
    try {
      const out = await spec(argv, (live) => {
        if (!live.includes('waiting for a test')) return;
        waited = true;
        holder.release();
      });
      expect.soft(waited, `spec ${argv.join(' ')} waited for a turn`).toBe(false);
      expect.soft(calls().length, `spec ${argv.join(' ')} started a test command`).toBe(before);
      return out;
    } finally {
      holder.release();
      await holder.done;
    }
  };
  const raw = (body: string) => { writeFileSync(join(scratch, 'raw'), body); };

  return { fx, root, scratch, spec, calls, manifest, raw, records, seed, holdTurn, whileHeld, scenarioCommand };
}

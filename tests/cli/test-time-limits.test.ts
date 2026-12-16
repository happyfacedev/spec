import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitFixture, REPO, tempDir } from '../helpers';
import { configCli, ticketCheckout } from './config-set-helpers';
import { withRunLimit } from './early-run-fixture';
import { cli, config, quote, setTicket, TIMEOUT, waitFor } from './stage-selection-fixture';
import { testGitEnv } from '../git-environment';

const PASS = JSON.stringify({ testResults: [{ assertionResults: [{ title: 'passes', status: 'passed' }] }] });
const keys = ['testTimeout', 'mergeTestTimeout'] as const;
const invalid = (key: string) => 'config.json ' + key + ': expected a whole number of seconds from 60 to 7200';
const timeout = 'the test command timed out after 2s';

function runner() {
  const scratch = tempDir('spec-time-limit-');
  const body = join(scratch, 'report.json');
  const calls = join(scratch, 'calls');
  writeFileSync(body, PASS);
  const fx = gitFixture('spec-time-limit', { setup(dir) {
    config(dir, (cfg) => {
      cfg.testCommand = 'printf "%s\\n" "$SPEC_TEST_TIMEOUT_MS" >> ' + quote(calls) + '; cp ' + quote(body) + ' "{report}"';
    });
  } });
  return { fx, body, calls, seen: () => existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').slice(0, -1) : [] };
}

it('FMT-002/S25 Test limits are optional and bounded', async () => {
  const { fx, seen } = runner();
  setTicket(fx.repo, 'BUG-302', (body) => body.replace(/^violates: \[\]$/m, 'violates: [PRV-002/S3]'));
  const lint = () => fx.spec('', 'lint');
  expect(await lint()).toMatchObject({ code: 0, stdout: 'lint clean\n' });
  expect((await fx.spec('', 'test')).code).toBe(0);
  expect.soft(seen()).toEqual(['600000']);
  const scratch = tempDir('spec-pre-time-limit-');
  const old = join(scratch, 'spec.cjs');
  writeFileSync(old, execFileSync('git', ['show', '0ca7c31cf70d85f78e55368876b41b2be926d369:plugin/scripts/spec.cjs'], {
    env: testGitEnv(),
    cwd: REPO, maxBuffer: 8 * 1024 * 1024,
  }));
  for (const key of keys) {
    for (const value of [60, 7200, 59, 7201, 60.5, '60', false, null]) {
      config(fx.repo, (cfg) => { cfg[key] = value; });
      const out = await lint();
      if (value === 60 || value === 7200) {
        expect.soft(out, key + '=' + JSON.stringify(value)).toMatchObject({ code: 0, stdout: 'lint clean\n' });
      } else {
        expect.soft(out.code, key + '=' + JSON.stringify(value)).toBe(1);
        expect.soft(out.stdout + out.stderr).toMatch(/L001.*config\.json|config\.json.*L001/);
        expect.soft(out.stdout + out.stderr).toContain(invalid(key));
      }
    }
    config(fx.repo, (cfg) => { cfg[key] = 60; });
    const pinned = spawnSync(process.execPath, [old, 'lint', '--root', join(fx.repo, 'spec')], {
      cwd: fx.repo, encoding: 'utf8', env: testGitEnv({ ...process.env, SPEC_CLI_DELEGATED: '1' }),
    });
    expect(pinned.status).toBe(1);
    expect(pinned.stdout + pinned.stderr).toContain(key);
    config(fx.repo, (cfg) => { cfg[key] = undefined; });
  }
}, TIMEOUT);

it('FMT-002/S26 Set a test limit in the shared config', async () => {
  const { fx } = runner();
  const checkout = ticketCheckout(fx);
  const path = join(checkout, 'spec/config.json');
  for (const [key, value] of [['testTimeout', 1200], ['mergeTestTimeout', 1800]] as const) {
    const before = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    const out = await configCli(checkout, ['config', 'set', key, String(value)]);
    expect.soft(out, out.stderr).toMatchObject({ code: 0, stdout: 'set ' + key + ' in spec/config.json\n' });
    expect.soft(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ ...before, [key]: value });
    const unchanged = readFileSync(path, 'utf8');
    const bad = await configCli(checkout, ['config', 'set', key, '7201']);
    expect.soft(bad.code).toBe(2);
    expect.soft(bad.stderr.split('\n')[0]).toBe(invalid(key));
    expect.soft(bad.stderr).toMatch(/usage:/i);
    expect(readFileSync(path, 'utf8')).toBe(unchanged);
  }
}, TIMEOUT);

it('PIP-034/S1 Standalone runs use the project limit', async () => {
  const { fx, seen } = runner();
  for (const testTimeout of [1200, undefined]) {
    for (const mergeTestTimeout of [1800, undefined]) {
      config(fx.repo, (cfg) => Object.assign(cfg, { testTimeout, mergeTestTimeout }));
      for (const command of ['test', 'gaps']) {
        const count = seen().length;
        const out = await fx.spec('', command);
        expect.soft(out.code, out.stdout + out.stderr).toBe(0);
        expect.soft(seen().slice(count)).toEqual([testTimeout === 1200 ? '1200000' : '600000']);
      }
    }
  }
}, TIMEOUT);

it('PIP-034/S5 An invalid timeout refuses a test run before it waits', async () => {
  const { fx, calls, seen } = runner();
  const release = calls + '.release';
  const holderReady = calls + '.ready';
  config(fx.repo, (cfg) => {
    cfg.maxTestRuns = 1;
    cfg.testCommand = 'if [ ! -e ' + quote(holderReady) + ' ]; then touch ' + quote(holderReady)
      + '; while [ ! -e ' + quote(release) + ' ]; do sleep 0.02; done; fi; ' + String(cfg.testCommand);
  });
  const held = fx.spec('', 'test');
  let waiting: ReturnType<typeof cli> | undefined;
  try {
    await waitFor(() => existsSync(holderReady), held, 'the holder reached its release gate');
    for (const key of keys) {
      config(fx.repo, (cfg) => Object.assign(cfg, { testTimeout: undefined, mergeTestTimeout: undefined, [key]: 7201 }));
      let blockedNotice = '';
      let outcome: Awaited<ReturnType<typeof cli>> | undefined;
      waiting = cli(fx.repo, 'spec', '', ['test'], {}, (chunk) => { blockedNotice += chunk; });
      void waiting.then((out) => { outcome = out; });
      await waitFor(() => outcome !== undefined || blockedNotice.includes('waiting for a test run'), waiting, 'invalid config resolved or waited');
      expect(outcome).toMatchObject({ code: 1, stderr: 'config.json has no testCommand\n' });
      expect(seen()).toEqual([]);
    }
    config(fx.repo, (cfg) => Object.assign(cfg, { testTimeout: 7200, mergeTestTimeout: 7200 }));
    let notices = '';
    waiting = cli(fx.repo, 'spec', '', ['test'], {}, (chunk) => { notices += chunk; });
    await waitFor(() => notices.includes('waiting for a test run to finish'), waiting, 'valid config waits for the holder');
    expect(seen()).toEqual([]);
  } finally {
    writeFileSync(release, '');
    await Promise.all([held, waiting]);
  }
  expect((await held).code).toBe(0);
  expect((await waiting).code).toBe(0);
  expect(seen()).toEqual(['600000', '7200000']);
}, TIMEOUT);

const seconds = '(?:0|[1-9]\\d*)(?:\\.\\d{0,2}[1-9])?';
const timeLines = (stderr: string, limit: number) =>
  stderr.split('\n').filter((line) => new RegExp('^ran ' + seconds + 's of a ' + String(limit).replace('.', '\\.') + 's limit$').test(line));

it('PIP-034/S9 Other early ends and gaps do not retry', async () => {
  const f = runner();
  for (const [body, code, error] of [
    [PASS, 143, 'the test command exited with status 143'],
    ['{"testResults":', 0, 'the report is cut off or is not valid JSON'],
    [JSON.stringify({ testResults: [{ assertionResults: [{ title: 'saves a draft', status: 'failed' }] }] }), 1, null],
  ] as const) {
    const count = f.seen().length;
    writeFileSync(f.body, body);
    config(f.fx.repo, (cfg) => {
      cfg.testCommand = 'echo called >> ' + quote(f.calls) + '; cp ' + quote(f.body) + ' "{report}"; exit ' + String(code);
    });
    const out = await f.fx.spec('', 'test', '--format', 'json');
    expect(out.code).toBe(1);
    expect.soft(JSON.parse(out.stdout)).toMatchObject({
      error, elapsedSeconds: expect.any(Number) as number, limitSeconds: 600,
      tests: error ? [] : [{ name: 'saves a draft', status: 'failed' }],
    });
    expect.soft(timeLines(out.stderr, 600)).toHaveLength(1);
    expect(out.stderr).not.toContain('retrying once');
    expect(f.seen().slice(count)).toEqual(['called']);
  }
  const count = f.seen().length;
  writeFileSync(f.body, PASS);
  config(f.fx.repo, (cfg) => {
    cfg.testCommand = 'echo called >> ' + quote(f.calls) + '; cp ' + quote(f.body) + ' "{report}"; exec sleep 30';
  });
  const gaps = await withRunLimit('2000', () => f.fx.spec('', 'gaps'));
  expect(gaps.code, gaps.stdout + gaps.stderr).toBe(0);
  expect(gaps.stdout).toContain('Not checked (no test run).');
  expect(gaps.stdout).toContain('spec gaps: the test command ended early: ' + timeout);
  expect(gaps.stdout).not.toContain('## Tests for no scenario');
  expect(gaps.stderr).not.toContain('retrying once');
  expect(f.seen().slice(count)).toEqual(['called']);
}, TIMEOUT);

const slow = 'test/slow.test';
const edge = 'test/edge.test';
const jsonFile = (name: string, startTime?: number, endTime?: number, useJest = false) => ({
  name, startTime, endTime, status: 'passed',
  assertionResults: [{ title: 'passes', status: 'passed', ...(useJest && { fullName: 'a suite passes', ancestorTitles: ['a suite'] }) }],
});

function dartReport() {
  const suite = (id: number, path: string) => ({ type: 'suite', suite: { id, path } });
  const start = (id: number, suiteID: number, time: number) => ({ type: 'testStart', test: { id, suiteID, name: 'passes' }, time });
  const done = (testID: number, time: number, hidden = false) => ({ type: 'testDone', testID, time, result: 'success', hidden, skipped: false });
  // Interleave suites and starts. The loading test sets the first timestamp, not the longest pair.
  return [
    { type: 'start', protocolVersion: '0.1.1', time: 0 },
    suite(1, slow), suite(2, edge), suite(3, slow),
    start(10, 1, 100), start(20, 2, 200), start(30, 3, 300),
    done(10, 1_000, true), start(11, 1, 2_000), start(99, 99, 3_000),
    done(30, 8_000), done(20, 300_200), done(11, 320_350), done(99, 900_000),
    { type: 'done', success: true, time: 900_001 },
  ].map((event) => JSON.stringify(event)).join('\n');
}

it.each([
  ['Vitest JSON', JSON.stringify({ testResults: [jsonFile(slow, 100, 320_350), jsonFile(edge, 200, 300_200)] })],
  ['Jest JSON', JSON.stringify({ testResults: [jsonFile(slow, 100, 320_350, true), jsonFile(edge, 200, 300_200, true)] })],
  ['JUnit', '<testsuites><testsuite file="test/slow.test" time="320.25"><testcase name="passes" classname="not-a-file" time="2"/></testsuite><testsuite file="test/edge.test" time="300"><testcase name="passes" time="1"/></testsuite></testsuites>'],
  ['Dart events', dartReport()],
  ['Flutter events', '00:00 +0: loading tests\n' + dartReport()],
])('PIP-034/S11 File timings come from the finished report (%s)', async (_format, body) => {
  const { fx, body: path } = runner();
  writeFileSync(path, body);
  for (const limit of [600, 500]) {
    const out = await withRunLimit(String(limit * 1000), () => fx.spec('', 'test', '--format', 'json'));
    expect(out.code, out.stdout + out.stderr).toBe(0);
    const run = JSON.parse(out.stdout) as { elapsedSeconds?: number; fileDurations: unknown };
    expect.soft(run.fileDurations).toEqual({ [slow]: 320.25, [edge]: 300 });
    // A file timestamp sum is over ten minutes; the fixture just copies a file.
    expect.soft(run.elapsedSeconds ?? -1).toBeGreaterThanOrEqual(0);
    expect.soft(run.elapsedSeconds ?? Number.POSITIVE_INFINITY).toBeLessThan(600);
    expect.soft(timeLines(out.stderr, limit)).toHaveLength(1);
    expect.soft(out.stderr.split('\n').filter((line) => line.endsWith('test limit; split it')).sort()).toEqual([
      ...(limit === 500 ? [edge + ' took 300s, more than half of the 500s test limit; split it'] : []),
      slow + ' took 320.25s, more than half of the ' + String(limit) + 's test limit; split it',
    ]);
  }
}, TIMEOUT);

it('PIP-034/S12 Missing or suspect file timing changes no verdict', async () => {
  const { fx, body } = runner();
  const path = 'test/split\nname.test';
  for (const withWarning of [false, true]) {
    writeFileSync(body, JSON.stringify({ testResults: [
      jsonFile('test/negative.test', 100, 99), jsonFile('test/missing.test', 100),
      ...(withWarning ? [jsonFile(path, 100, 320_350)] : []),
    ] }));
    const out = await fx.spec('', 'test', '--format', 'json');
    expect(out.code, out.stderr).toBe(0);
    const run = JSON.parse(out.stdout) as { elapsedSeconds?: number; fileDurations?: unknown; tests: unknown[] };
    expect.soft(run.elapsedSeconds ?? -1).toBeGreaterThanOrEqual(0);
    const warnings = out.stderr.split('\n').filter((line) => line.endsWith('test limit; split it'));
    if (withWarning) {
      expect.soft(run.fileDurations).toEqual({ [path]: 320.25 });
      expect.soft(warnings).toEqual([expect.stringMatching(/^test\/split(?:\\n|\\x0a|\\u000a|\\u\{a\})name\.test took 320\.25s, more than half of the 600s test limit; split it$/i)]);
      expect(out.stderr).not.toContain(path);
    } else {
      expect(run).not.toHaveProperty('fileDurations');
      expect(warnings).toEqual([]);
    }
    expect(run.tests).toHaveLength(withWarning ? 3 : 2);
    for (const test of run.tests) expect(test).toMatchObject({ name: 'passes', status: 'passed' });
  }
}, TIMEOUT);

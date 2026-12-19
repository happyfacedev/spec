import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { run } from '../../src/cli/run';
import { REPO, gitFixture, report, tempDir, trackChild } from '../helpers';
import { testGitEnv } from '../git-environment';
import { g } from './merge-candidate-fixture';
import { config } from './stage-selection-fixture';

const quote = (arg: string) => "'" + arg.replaceAll("'", "'\\''") + "'";
export const turnWait = 'waiting for a test run to finish:';
export const emptyWait = 'waiting for a test turn\n';
export const limit = 120_000;
/** How long `observed` waits by default for an event before it fails the test. */
export const patience = 15_000;

export async function observed<T>(probe: () => T | undefined, why: string, cli?: Cli, waitMs = patience): Promise<T> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const value = probe();
    if (value !== undefined) return value;
    if (cli?.closed || Date.now() >= deadline) {
      throw new Error(why + (cli ? `\nstdout: ${cli.stdout}\nstderr: ${cli.stderr}` : ''));
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export interface Request {
  pid: number;
  command: string;
  ticket: string | null;
  location: string;
  requestedAt: number;
  requestId: string;
  maxTestRuns: number;
}

interface Held {
  pid: number;
  command: string;
  ticket: string | null;
  location: string;
  startedAt: string;
}

interface Start {
  head: string;
  limit: string;
  filter: string;
  workers?: string;
  vitestWorkers?: string;
}

export type Cli = ReturnType<typeof launch>;

export function launch(cwd: string, entry: string[], args: string[], more: NodeJS.ProcessEnv, specRoot: string) {
  const env = testGitEnv({ ...process.env, ...more });
  delete env.SPEC_ROOT;
  delete env.CLAUDE_PROJECT_DIR;
  delete env.SPEC_CLI_DELEGATED;
  delete env.SPEC_PLUGIN_VERSION;
  delete env.SPEC_TEST_RUN_PARENT;
  const child = trackChild(spawn(process.execPath, [...entry, ...args, '--root', specRoot], {
    cwd, env, stdio: ['ignore', 'pipe', 'pipe'],
  }));
  let stdout = '';
  let stderr = '';
  let closed = false;
  child.stdout.setEncoding('utf8').on('data', (text: string) => { stdout += text; });
  child.stderr.setEncoding('utf8').on('data', (text: string) => { stderr += text; });
  const done = new Promise<{ code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => {
      closed = true;
      resolve({ code, signal, stdout, stderr });
    });
  });
  if (child.pid === undefined) throw new Error('test CLI did not spawn');
  return { child, pid: child.pid, done, get stdout() { return stdout; }, get stderr() { return stderr; }, get closed() { return closed; } };
}

export const notice = (cli: Cli, line: string, waitMs = patience) =>
  observed(() => cli.stderr.includes(line) ? true : undefined, `missing notice: ${line}`, cli, waitMs);

export const suspended = (cli: Cli) => observed(() => {
  const state = execFileSync('ps', ['-o', 'stat=', '-p', String(cli.pid)], { encoding: 'utf8' });
  return state.trim().startsWith('T') ? true : undefined;
}, 'CLI did not suspend at its first notice', cli);

export async function passed(cli: Cli) {
  const out = await cli.done;
  expect(out.code, out.stdout + out.stderr).toBe(0);
  return out;
}

/** `waitMs` bounds the fixture's own waits for a run's events; raise it where runs must survive machine load. */
export function turnFixture(extra: Record<string, unknown> = {}, { waitMs = patience }: { waitMs?: number } = {}) {
  const scratch = tempDir('spec-ordered-turn-state-');
  const command = [process.execPath, join(REPO, 'tests/cli/ordered-turn-command.mjs'), scratch].map(quote).join(' ');
  const fx = gitFixture('spec-ordered-turn', {
    setup(repo) {
      config(repo, (cfg) => Object.assign(cfg, { testCommand: `exec ${command} "{report}" "{filter}"`, testTimeout: 60, ...extra }));
      const ticket = join(repo, 'tickets/TASK-103.md');
      writeFileSync(ticket, readFileSync(ticket, 'utf8').replace('status: open', 'status: done'));
    },
  });
  const repo = realpathSync(fx.repo);
  const turns = join(repo, '.git/spec-test-runs');
  const requests = join(repo, '.git/spec-test-requests');
  const runs: Cli[] = [];
  const requestPath = (pid: number) => join(requests, String(pid));
  const heldPath = (pid: number) => join(turns, String(pid));
  const acquisitionPath = (pid: number) => join(turns, `${pid}.acquisition`);
  const entry = ['--import', join(REPO, 'node_modules/tsx/dist/loader.mjs'), join(REPO, 'src/cli/main.ts')];
  const preload = '--import=' + JSON.stringify(join(REPO, 'tests/cli/ordered-turn-preload.mjs'));
  const request = (cli: Cli) => {
    const file = requestPath(cli.pid);
    expect(existsSync(file), `request for pid ${cli.pid} missing when its waiter announced itself`).toBe(true);
    return JSON.parse(readFileSync(file, 'utf8')) as Request;
  };
  const names = () => readdirSync(scratch).filter((name) => name.startsWith('start-') && !name.endsWith('.tmp')).sort();
  const start = (name: string, args: string[], opts: { cwd?: string; stop?: string; env?: NodeJS.ProcessEnv; pinned?: string; root?: string } = {}) => {
    const cwd = opts.cwd ?? repo;
    const cli = launch(cwd, opts.pinned ? [opts.pinned] : entry, args, {
      NODE_OPTIONS: [process.env.NODE_OPTIONS, preload].filter(Boolean).join(' '),
      SPEC_FIXTURE_TURN_NAME: name, SPEC_FIXTURE_STOP_AT: opts.stop,
      SPEC_TEST_RUN_NOTICE_INTERVAL_MS: '100', SPEC_TEST_RUN_POLL_INTERVAL_MS: '15',
      ...opts.env,
    }, opts.root ?? join(cwd, 'spec'));
    runs.push(cli);
    return cli;
  };
  const worktree = (name: string, ticket?: string) => {
    const path = join(repo + '.worktrees', name);
    if (ticket) g(repo, 'worktree', 'add', '-q', '-b', 'ticket/' + ticket, path, 'main');
    else g(repo, 'worktree', 'add', '-q', '--detach', path, 'main');
    return path;
  };
  const stage = async (id = 'TASK-101') => {
    const cwd = worktree(id, id);
    const out = await run({ argv: ['ticket', 'start', id, 'implementer', '--root', join(cwd, 'spec')],
      env: {}, cwd, scriptPath: undefined, stdin: () => Promise.resolve('') });
    expect(out.code, out.stdout + out.stderr).toBe(0);
    const file = join(scratch, id + '-report.md');
    writeFileSync(file, report(`role: implementer\nticket: ${id}\nresult: done\nsummary: Stage checks pass\nchanged: [PRV-001/S1]`));
    return { cwd, args: ['check-report', 'implementer', id, '--report-file', file] };
  };
  const candidate = () => {
    const tree = worktree('merge-ticket', 'TASK-103');
    writeFileSync(join(tree, 'candidate.md'), 'a ticket change\n');
    g(tree, 'add', 'candidate.md');
    g(tree, 'commit', '-qm', 'Prepare candidate');
    return g(tree, 'rev-parse', 'HEAD');
  };
  const closed = (cli: Cli) => observed(() => cli.closed ? true : undefined, 'CLI did not exit').then(() => cli.done);
  return {
    repo, scratch, turns, requests, requestPath, heldPath, acquisitionPath, request, names, start, worktree, stage, candidate, closed,
    held: (cli: Cli) => JSON.parse(readFileSync(heldPath(cli.pid), 'utf8')) as Held,
    acquisition: (cli: Cli) => {
      const file = acquisitionPath(cli.pid);
      expect(existsSync(file), `missing acquisition file for pid ${cli.pid}`).toBe(true);
      return readFileSync(file, 'utf8').trim();
    },
    holders: () => existsSync(turns) ? readdirSync(turns).filter((name) => /^\d+$/.test(name)).map(Number).sort((a, b) => a - b) : [],
    started: (name: string, cli: Cli, attempt = 1) => {
      const file = join(scratch, `start-${name}-${attempt}`);
      return observed(() => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Start : undefined,
        `test command ${name} attempt ${attempt} did not start`, cli, waitMs);
    },
    finish(name: string, attempt = 1, verdict = 'passed') {
      const file = join(scratch, `finish-${name}-${attempt}`);
      writeFileSync(file + '.tmp', verdict);
      renameSync(file + '.tmp', file);
    },
    clock(name: string) {
      const file = join(scratch, `clock-${name}.json`);
      const set = (now: number, reading: boolean | [number, number, number]) => {
        const load = typeof reading === 'boolean' ? (reading ? [8, 9, 10] : [0, 0, 0]) : reading;
        writeFileSync(file + '.tmp', JSON.stringify({ now, load }));
        renameSync(file + '.tmp', file);
      };
      set(0, true);
      return {
        set,
        sampled: (cli: Cli, now: number, count = 1) => observed(
          () => existsSync(file + '.samples')
            && readFileSync(file + '.samples', 'utf8').split('\n').filter((sample) => sample === String(now)).length >= count ? true : undefined,
          `load was not sampled at ${now}ms`, cli),
        env: { SPEC_FIXTURE_TURN_CLOCK: file, SPEC_TEST_LOAD_POLL_INTERVAL_MS: '25', SPEC_TEST_LOAD_NOTICE_INTERVAL_MS: '50' },
      };
    },
    installPinnedCli() {
      const pinned = join(scratch, 'pinned.cjs');
      // The bundled CLI from the configurable-load release keeps turns and predates requests.
      writeFileSync(pinned, execFileSync('git', ['show', 'c91e3647:.spec/bin/spec.cjs'], { cwd: REPO, maxBuffer: 8 * 1024 * 1024 }));
      return pinned;
    },
    async clean() {
      writeFileSync(join(scratch, 'finish-all'), '');
      for (const cli of runs.filter((cli) => !cli.closed)) {
        cli.child.kill('SIGCONT');
        cli.child.kill('SIGTERM');
      }
      // A waiter may self-suspend after SIGCONT if an assertion fails at its first notice.
      const force = setTimeout(() => {
        for (const cli of runs.filter((cli) => !cli.closed)) cli.child.kill('SIGKILL');
      }, 2_000);
      try {
        await Promise.allSettled(runs.map((cli) => cli.done));
      } finally {
        clearTimeout(force);
        fx.cleanup();
      }
    },
  };
}

export type TurnFixture = ReturnType<typeof turnFixture>;

export async function waiting(f: TurnFixture, cli: Cli, expected: Partial<Request> & Pick<Request, 'command'>) {
  await notice(cli, `${expected.command}: ${turnWait}`);
  const request = f.request(cli);
  expect(request).toMatchObject({ pid: cli.pid, maxTestRuns: 1, ...expected });
  expect(Number.isInteger(request.requestedAt)).toBe(true);
  expect(request.requestId).toEqual(expect.any(String));
  expect(request.requestId).not.toBe('');
  expect(request).not.toHaveProperty('startedAt');
  expect(request).not.toHaveProperty('acquisitionId');
  return request;
}

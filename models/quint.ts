import { spawn } from 'node:child_process';
import { closeSync, globSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { stripVTControlCharacters } from 'node:util';
import { z } from 'zod';

const profile = { step: z.string().min(1), samples: z.int().positive(), steps: z.int().positive() };
export const gateSchema = z.object({
  test: z.boolean().optional(),
  main: z.string(),
  runs: z.array(z.object({ ...profile, invariants: z.array(z.string().min(1)).min(1) })),
  known: z.record(z.string().min(1), z.string()),
  witnesses: z.array(z.object({ ...profile, name: z.string().min(1), seed: z.string().regex(/^(?:\d+|0x[0-9a-f]+)$/i).optional() })).optional(),
  full: z.string().optional(),
});
type Gate = z.infer<typeof gateSchema>;

const quint = 'node_modules/@informalsystems/quint/dist/src/cli.js';
const gateSeed = '0x5902';

export function quintTimeout(env = process.env): number {
  const timeout = Number(env.QUINT_TIMEOUT_MS ?? 180_000);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 2_147_483_647) {
    throw new Error('QUINT_TIMEOUT_MS must be an integer from 1 to 2147483647');
  }
  return timeout;
}

async function quintCommand(args: readonly string[], timeout: number) {
  const start = performance.now();
  let directory: string | undefined;
  let stdoutFd: number | undefined;
  let stderrFd: number | undefined;
  let timedOut = false;
  try {
    // Quint calls process.exit() immediately after reporting. Node writes to regular files
    // synchronously, so a long trace cannot leave the verdict queued on a pipe at exit.
    directory = mkdtempSync(join(tmpdir(), 'spec-quint-'));
    const stdoutPath = join(directory, 'stdout');
    const stderrPath = join(directory, 'stderr');
    stdoutFd = openSync(stdoutPath, 'w');
    stderrFd = openSync(stderrPath, 'w');
    const child = spawn(process.execPath, [quint, ...args], { stdio: ['ignore', stdoutFd, stderrFd] });
    let diagnostic = '';
    const status = await new Promise<number | null>((done) => {
      const timer = setTimeout(() => { timedOut = child.kill('SIGKILL'); }, timeout);
      child.once('error', (error) => { diagnostic += `\n${error.message}`; });
      child.once('exit', () => { clearTimeout(timer); });
      child.once('close', (status, signal) => {
        clearTimeout(timer);
        if (signal && !timedOut) diagnostic += `\nQuint was stopped by ${signal}`;
        done(status);
      });
    });
    return {
      status,
      stdout: stripVTControlCharacters(readFileSync(stdoutPath, 'utf8')),
      stderr: stripVTControlCharacters(readFileSync(stderrPath, 'utf8') + diagnostic),
      timedOut,
      ms: Math.round(performance.now() - start),
    };
  } catch (error) {
    return { status: null, stdout: '', stderr: String(error), timedOut, ms: Math.round(performance.now() - start) };
  } finally {
    if (stdoutFd !== undefined) closeSync(stdoutFd);
    if (stderrFd !== undefined) closeSync(stderrFd);
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
}

interface Simulation {
  file: string;
  main?: string;
  step: string;
  samples: number;
  steps: number;
  seed: string;
  names: readonly string[];
}

interface SimulationResult {
  result: 'PASS' | 'VIOLATED' | 'ERROR' | 'TIMEOUT';
  names: string[];
  ms: number;
  example: string;
}

export async function simulateQuint({ file, main, step, samples, steps, seed, names }: Simulation, timeout: number): Promise<SimulationResult> {
  const run = await quintCommand(['run', file, ...(main === undefined ? [] : [`--main=${main}`]), `--step=${step}`,
    ...(names.length === 0 ? [] : ['--invariants', ...names]), `--seed=${seed}`,
    `--max-samples=${samples}`, `--max-steps=${steps}`, '--n-threads=1', '--backend=typescript', '--verbosity=2'], timeout);
  const stdout = run.stdout.split(/\r?\n/).map((line) => line.trim());
  const stderr = run.stderr.split(/\r?\n/).map((line) => line.trim());
  const toolError = [...stderr, ...stdout].find((line) =>
    /^(?:error:|\[error\]|\[QNT\d+\])/i.test(line) && line !== 'error: Invariant violated');
  const violation = !toolError && run.status === 1 && stdout.find((line) => /^\[violation\] Found an issue/.test(line));
  const holds = !toolError && run.status === 0 && stdout.some((line) => /^\[(?:ok|warning)\] No violation found/.test(line));
  if (run.timedOut) return { result: 'TIMEOUT', names: [], ms: run.ms, example: `Quint exceeded ${timeout} ms` };
  if (violation) {
    const violated = stdout.flatMap((line) => /^❌\s+(\S+)$/.exec(line)?.[1] ?? []);
    return { result: 'VIOLATED', names: violated, ms: run.ms, example: violated.join(', ') || violation };
  }
  if (holds) {
    const checked = stdout.find((line) => line.startsWith('Checked invariants: '))?.slice('Checked invariants: '.length).split(', ') ?? [];
    return { result: 'PASS', names: checked, ms: run.ms, example: '' };
  }
  const diagnostic = (toolError ?? `${run.stdout}\n${run.stderr}`).replace(/\s+/g, ' ').trim().slice(0, 400)
    || `Quint exited ${run.status ?? 'without a status'}`;
  return { result: 'ERROR', names: [], ms: run.ms, example: diagnostic };
}

interface Row {
  model: string;
  property: string;
  result: string;
  states: string;
  depth: number;
  ms: number;
  example: string;
}

type Kind = 'invariant' | 'known' | 'witness' | 'scripted';
export interface QuintFailure {
  file: string;
  kind: 'invariant' | 'witness';
  name: string;
}

interface Job {
  file: string;
  label: string;
  kind: Kind;
  required: readonly string[];
  run: (timeout: number) => Promise<{ row: Row; completed: readonly string[]; failed?: readonly string[] }>;
}

async function checkSimulation(settings: Simulation, timeout: number, retryRemaining: boolean) {
  const completed = new Set<string>();
  const violated: string[] = [];
  let ms = 0;
  let names = [...new Set(settings.names)];
  for (;;) {
    const answer = await simulateQuint({ ...settings, names }, timeout);
    ms += answer.ms;
    if (answer.result === 'ERROR' || answer.result === 'TIMEOUT') return { ...answer, ms, completed, violated };
    if (!answer.names.length || answer.names.some((name) => !names.includes(name))) {
      return { result: 'ERROR' as const, ms, completed, violated,
        example: 'Quint did not confirm the requested properties' + (answer.example ? `: ${answer.example}` : '') };
    }
    for (const name of answer.names) completed.add(name);
    if (answer.result === 'VIOLATED') violated.push(...names.filter((name) => completed.has(name)));
    names = names.filter((name) => !completed.has(name));
    if (!retryRemaining || answer.result !== 'VIOLATED' || names.length === 0) {
      return { result: violated.length ? 'VIOLATED' as const : answer.result, ms, completed, violated, example: violated.join(', ') };
    }
    // Quint stops at a counterexample. Checks still missing a result use the original run settings.
  }
}

function simulationJob(settings: Simulation, kind: Exclude<Kind, 'scripted'>, label: string, known?: { why: string; full?: string }): Job {
  const { file, main, step, samples, steps, seed, names } = settings;
  return {
    file,
    label: `${file} (${main}, ${label}, ${step}, ${samples}×${steps}, seed ${seed})`, kind, required: [...new Set(names)],
    async run(timeout) {
      const answer = await checkSimulation(settings, timeout, kind === 'invariant');
      const completed = [...answer.completed];
      let result: string = answer.result;
      let example = answer.example;
      if (kind === 'known' && result === 'VIOLATED') {
        result = 'KNOWN';
        example = `${known?.why}; still violated in the cheap re-check, the full check is ${known?.full ?? 'not named'}`;
      } else if (kind === 'known' && result === 'PASS') {
        result = 'KNOWN-NOW-HOLDS';
        example = `not violated in ${samples}×${steps} samples (seed ${seed}); ${known?.why}; if it was fixed, move it from "known" into a gated run of ${file.replace(/\.qnt$/, '.gate.json')}`;
      } else if (kind === 'witness' && result === 'VIOLATED') {
        result = 'REACHED';
        example = '';
      } else if (kind === 'witness' && result === 'PASS') {
        result = 'UNREACHED';
      }
      const property = kind === 'invariant' ? `${names.length} invariants, ${step}` : names.join(', ');
      const failed = kind === 'invariant' ? answer.violated : result === 'UNREACHED' ? completed : [];
      return { row: { model: `${file} (${main})`, property, result, states: `${samples}×${steps}`, depth: steps, ms: answer.ms, example }, completed, failed };
    },
  };
}

function scriptedJob(file: string): Job {
  const property = 'Quint scripted runs';
  return {
    file,
    label: `${file} (seed ${gateSeed})`, kind: 'scripted', required: [property],
    async run(timeout) {
      const run = await quintCommand(['test', file, `--seed=${gateSeed}`, '--backend=typescript'], timeout);
      const passed = run.status === 0 && /^\s*[1-9]\d* passing\b/m.test(run.stdout);
      const failed = run.status === 1 && /^\s*[1-9]\d* failing\b/m.test(run.stdout);
      const result = run.timedOut ? 'TIMEOUT' : passed ? 'PASS' : failed ? 'FAIL' : 'ERROR';
      const example = run.timedOut ? `Quint exceeded ${timeout} ms` : passed ? '' : `${run.stdout}\n${run.stderr}`.trim().replace(/\s+/g, ' ').slice(0, 400);
      return { row: { model: file, property, result, states: '—', depth: 0, ms: run.ms, example }, completed: passed || failed ? [property] : [] };
    },
  };
}

function jobsFor(file: string, gate: Gate): Job[] {
  const common = { file, main: gate.main, seed: gateSeed };
  const recheck = { step: gate.runs[0]?.step ?? 'step', samples: 300, steps: 120 };
  return [
    ...gate.runs.map(({ step, samples, steps, invariants }, index) => simulationJob(
      { ...common, step, samples, steps, names: invariants }, 'invariant', `run ${index + 1}`,
    )),
    ...Object.entries(gate.known).map(([name, why]) => simulationJob(
      { ...common, ...recheck, names: [name] }, 'known', 'known re-check', { why, ...(gate.full === undefined ? {} : { full: gate.full }) },
    )),
    ...(gate.witnesses ?? []).map(({ name, seed = gateSeed, step, samples, steps }) => simulationJob(
      { ...common, step, samples, steps, seed, names: [name] }, 'witness', 'witness',
    )),
    ...(gate.test ? [scriptedJob(file)] : []),
  ];
}

async function smokeQuint(file: string, timeout: number): Promise<Row> {
  const start = performance.now();
  const steps = 32;
  const base = { model: file, property: 'Quint invariants', states: '—', depth: steps };
  for (const seed of [gateSeed, '0x359f', '0x84b9']) {
    const answer = await simulateQuint({ file, step: 'step', samples: 64, steps, seed, names: [] }, timeout);
    if (answer.result !== 'PASS') return { ...base, result: answer.result, ms: Math.round(performance.now() - start), example: `${seed}: ${answer.example}` };
  }
  return { ...base, result: 'PASS', ms: Math.round(performance.now() - start), example: '' };
}

/** Run independent Quint commands concurrently, retaining deterministic report order. */
async function bounded<T>(tasks: readonly (() => Promise<T>)[]): Promise<T[]> {
  const results: T[] = [];
  const queue = tasks.entries();
  const worker = async () => {
    for (const [index, run] of queue) results[index] = await run();
  };
  const workers = Math.min(tasks.length, 4, availableParallelism());
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}

const glob = (pattern: string) => globSync(pattern, { exclude: ['models/.mutation/**'] }).sort();
export async function quintGates(protocolManifests?: readonly string[]) {
  const timeout = quintTimeout();
  const models = protocolManifests === undefined ? glob('models/**/*.qnt') : [];
  const gates = protocolManifests ?? glob('models/**/*.gate.json');
  const gatedModels = new Set(gates.map((path) => path.replace(/\.gate\.json$/, '.qnt')));
  const jobs = gates.flatMap((path) => jobsFor(path.replace(/\.gate\.json$/, '.qnt'), gateSchema.parse(JSON.parse(readFileSync(path, 'utf8')))));
  const rows = await bounded([
    ...jobs.map((job) => async () => {
      const run = await job.run(timeout);
      const { file, kind } = job;
      const failures: QuintFailure[] = kind === 'invariant' || kind === 'witness'
        ? (run.failed ?? []).map((name) => ({ file, kind, name })) : [];
      const missing = job.required.filter((name) => !run.completed.includes(name)).map((name) => `${job.label}: ${name}`);
      return { row: run.row, failures, missing, knownCompleted: kind === 'known' ? run.completed.length : 0 };
    }),
    ...models.filter((model) => !gatedModels.has(model)).map((file) => async () => ({
      row: await smokeQuint(file, timeout), failures: [], missing: [], knownCompleted: 0,
    })),
  ]);
  const missing = rows.flatMap((row) => row.missing);
  const required = jobs.reduce((sum, job) => sum + job.required.length, 0);
  const count = (kind: Kind) => jobs.reduce((sum, job) => sum + (job.kind === kind ? job.required.length : 0), 0);
  const scripted = count('scripted');
  const accounting = [`Quint gate accounting: ${required - missing.length}/${required} required checks completed ` +
    `(${count('invariant')} invariants, ${count('known')} known re-checks, ${count('witness')} witnesses, ${scripted} scripted suite${scripted === 1 ? '' : 's'})`,
  ...missing.map((id) => `MISSING ${id}`)];
  const knownCompleted = rows.reduce((sum, row) => sum + row.knownCompleted, 0);
  return { rows: rows.map(({ row }) => row), failures: rows.flatMap(({ failures }) => failures), accounting, incomplete: missing.length > 0, knownCompleted };
}

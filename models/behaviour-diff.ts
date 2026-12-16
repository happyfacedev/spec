import { gitEnvironment } from '../src/io/git-environment';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Edge, System, explore } from './explore';
import type { Output, lane, next } from './pipeline/stage_order.explore';
import type { Input, State } from './pipeline/stage_order.inputs';

type StageSystem = System<State, Input, Output>;
type Step = Edge<State, Input, Output>;
interface Snapshot {
  system: StageSystem;
  next: typeof next;
  lane: typeof lane;
  default: { run: () => ReturnType<typeof explore> };
}
type Outcome = { next: ReturnType<typeof next>; status: string; refusal: string; lane: string } | { unavailable: true };
interface Transition {
  after: State;
  outcome: Outcome;
  properties: Set<string>;
}
interface Trace {
  initial: State;
  actions: string[];
  label: string;
}

const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const separator = ' → ';
const cap = 10;
interface Difference {
  trace: string;
  depth: number;
  old: string;
  now: string;
}
const explorerPath = 'models/pipeline/stage_order.explore.ts';

/** Use each commit's explorer, probes, invariants and production code with the installed dependencies. */
async function snapshot(cwd: string, folder: string, commit: string): Promise<Snapshot | null> {
  const blob = execFileSync('git', ['ls-tree', '--name-only', commit, '--', explorerPath], { cwd, env: gitEnvironment('target'), encoding: 'utf8' });
  if (!blob.trim()) return null;
  const archive = execFileSync('git', ['archive', commit, '--', 'src', 'models', 'tsconfig.json', 'package.json'], {
    cwd, env: gitEnvironment('target'), maxBuffer: 64 * 1024 * 1024,
  });
  mkdirSync(folder);
  execFileSync('tar', ['-xf', '-', '-C', folder], { input: archive });
  symlinkSync(resolve(cwd, 'node_modules'), join(folder, 'node_modules'), 'dir');
  const explorer = join(folder, explorerPath);
  // This binding predates the diff command. Expose it in the temporary copy so the
  // same explorer can collect all transitions, and its real actions and step can replay them.
  appendFileSync(explorer, '\nexport { system };\n');
  return await import(pathToFileURL(explorer).href) as Snapshot;
}

function observe(model: Snapshot, after: State, output: Output): Outcome {
  const refusal = output.kind === 'admitted' || output.kind === 'answered' || output.kind === 'back'
    || output.kind === 'merge-reopened' || output.kind === 'lane-edited' ? 'none' :
    'problems' in output ? [output.kind, ...output.problems].join(': ') : output.kind;
  return { next: model.next(after), status: after.data.status, refusal, lane: model.lane(after) };
}

function collect(model: Snapshot): Trace[] {
  const { system } = model;
  const { describe, invariants } = system;
  const roots = new Map<string, State>();
  const rootIds = new Map<string, string>();
  // The recorder is part of the actual run so it sees breadth-first, probe and seeded transitions.
  Object.assign(system, {
    describe(state: State) {
      const key = JSON.stringify(state);
      const old = rootIds.get(key);
      if (old !== undefined) return old;
      const id = String(roots.size);
      rootIds.set(key, id);
      roots.set(id, state);
      return id;
    },
    invariants: [...invariants, {
      name: 'behaviour diff observer',
      rule: '',
      violations: ({ before, action, after, output }: Step) => [
        JSON.stringify([system.key(before), action.label, observe(model, after, output)]),
      ],
    }],
  });
  try {
    const properties = model.default.run().properties;
    const observed = properties.at(-1 - system.witnesses.length);
    if (observed?.name !== 'behaviour diff observer') throw new Error('the stage-order explorer did not run the diff observer');
    return [...observed.examples.values()].map(({ trace }) => {
      const [id = '', ...actions] = trace.split(separator);
      const initial = roots.get(id);
      if (!initial) throw new Error('the stage-order explorer did not record the initial state');
      const history = initial.data.history;
      const label = history.length === 0 ? describe(initial) : [
        describe(initial), ' recorded [',
        history.map(({ role, result, verdict }) => [role, result, verdict].filter(Boolean).join(' ')).join(', '), ']',
      ].join('');
      return { initial, actions, label };
    });
  } finally {
    Object.assign(system, { describe, invariants });
  }
}

function replay(model: Snapshot, before: State, label: string): Transition {
  const action = [...model.system.actions(before)].find((candidate) => candidate.label === label);
  if (!action) return { after: before, outcome: { unavailable: true }, properties: new Set() };
  const { after, output } = model.system.step(before, action.input);
  const edge = { before, action, after, output };
  const properties = new Set([
    ...model.system.invariants.filter((property) => property.violations(edge).length > 0).map(({ name }) => name),
    ...model.system.witnesses.filter((property) => property.reached(edge)).map(({ name }) => name),
  ]);
  return { after, outcome: observe(model, after, output), properties };
}

/** A trace is reported at its first changed observation. This keeps downstream routing fallout out of the examples. */
function diffTraces(base: Snapshot, head: Snapshot): string[] {
  const traces = [...collect(base), ...collect(head)];
  const groups = new Map<string, Map<string, Difference>>();
  const caches = [new Map<string, Transition>(), new Map<string, Transition>()] as const;
  const seen = new Set<string>();
  for (const { initial, actions, label } of traces) {
    let a = initial;
    let b = initial;
    let key = JSON.stringify(initial);
    const prefix: string[] = [];
    for (const action of actions) {
      prefix.push(action);
      key += '\0' + action;
      if (seen.has(key)) break;
      const old = caches[0].get(key) ?? replay(base, a, action);
      const now = caches[1].get(key) ?? replay(head, b, action);
      caches[0].set(key, old);
      caches[1].set(key, now);
      const oldText = JSON.stringify(old.outcome);
      const newText = JSON.stringify(now.outcome);
      if (oldText !== newText) {
        seen.add(key);
        const changed = [
          ...[...old.properties].filter((name) => !now.properties.has(name)),
          ...[...now.properties].filter((name) => !old.properties.has(name)),
        ];
        const fields = ['next', 'status', 'refusal', 'lane'] as const;
        const aOutcome = old.outcome;
        const bOutcome = now.outcome;
        const names = changed.length > 0 ? changed
          : 'unavailable' in aOutcome || 'unavailable' in bOutcome ? ['action availability']
            : fields.filter((field) => JSON.stringify(aOutcome[field]) !== JSON.stringify(bOutcome[field]));
        const trace = [label, ...prefix].join(separator);
        for (const name of names) {
          const group = groups.get(name) ?? new Map<string, Difference>();
          group.set(JSON.stringify([trace, oldText, newText]), { trace, depth: prefix.length, old: oldText, now: newText });
          groups.set(name, group);
        }
        break;
      }
      a = old.after;
      b = now.after;
    }
  }

  return [...groups].sort(([a], [b]) => compare(a, b)).flatMap(([name, examples]) => [
    `[${name}] ${Math.min(cap, examples.size)}/${examples.size} differing traces`,
    ...[...examples.values()].sort((a, b) => a.depth - b.depth || compare(a.trace, b.trace) || compare(a.old, b.old) || compare(a.now, b.now))
      .slice(0, cap).flatMap(({ trace, old, now }) => [`  ${trace}`, `  - ${old}`, `  + ${now}`]),
  ]);
}

export async function behaviourDiff(cwd: string, base: string, head: string): Promise<string[]> {
  const scratch = mkdtempSync(join(tmpdir(), 'spec-model-diff-'));
  try {
    const before = await snapshot(cwd, join(scratch, 'before'), base);
    const after = await snapshot(cwd, join(scratch, 'after'), head);
    const title = `Behaviour diff · stage order · ${base.slice(0, 8)} → ${head.slice(0, 8)}`;
    if (!before || !after) return [title, 'Stage-order explorer is absent in one or both revisions.'];
    const examples = diffTraces(before, after);
    return [title, ...(examples.length > 0 ? examples : ['No changed observations in the sampled traces.'])];
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

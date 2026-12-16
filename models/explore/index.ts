import { performance } from 'node:perf_hooks';

export interface Action<Input> {
  readonly label: string;
  readonly input: Input;
}

export interface Edge<State, Input, Output> {
  readonly before: State;
  readonly action: Action<Input>;
  readonly after: State;
  readonly output: Output;
}

interface Property {
  readonly name: string;
  readonly rule: string;
}

export interface Invariant<State, Input, Output> extends Property {
  /** Return minimal shape identifiers. An empty array means the transition satisfies the invariant. */
  readonly violations: (edge: Edge<State, Input, Output>) => readonly string[];
}

export interface Witness<State, Input, Output> extends Property {
  readonly reached: (edge: Edge<State, Input, Output>) => boolean;
}

export interface System<State, Input, Output> {
  readonly initial: readonly State[];
  readonly key: (state: State) => string;
  readonly describe: (state: State) => string;
  readonly actions: (state: State) => Iterable<Action<Input>>;
  readonly step: (state: State, input: Input) => { after: State; output: Output };
  /**
   * Leaf actions: inputs the system must judge from every distinct state, whose results are checked
   * but never explored further (a refusal-shaped report changes nothing the breadth bound should
   * multiply). `leafKey` groups the states that need the same leaves, so each group is swept once.
   */
  readonly leaves?: (state: State) => Iterable<Action<Input>>;
  readonly leafKey?: (state: State) => string;
  readonly invariants: readonly Invariant<State, Input, Output>[];
  readonly witnesses: readonly Witness<State, Input, Output>[];
}

export interface Probe<State> {
  readonly initial: State;
  readonly actions: readonly string[];
}

export interface Example {
  readonly depth: number;
  readonly trace: string;
  readonly outcome: unknown;
}

export interface PropertyResult {
  readonly name: string;
  readonly rule: string;
  readonly kind: 'invariant' | 'witness';
  readonly examples: ReadonlyMap<string, Example>;
}

interface Visit<State> {
  readonly state: State;
  readonly depth: number;
  readonly previous?: Visit<State>;
  readonly label: string;
}

function example<State>(visit: Visit<State>, outcome: unknown): Example {
  const labels: string[] = [];
  for (let cursor: Visit<State> | undefined = visit; cursor; cursor = cursor.previous) labels.push(cursor.label);
  return { depth: visit.depth, trace: labels.reverse().join(' → '), outcome };
}

/** A local deterministic PRNG. Each run gets its own seed. */
function seeded(seed: number) {
  return (size: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 0x100000000) * size);
  };
}

export function explore<State, Input, Output>(
  system: System<State, Input, Output>,
  options: {
    readonly depth: number;
    readonly randomDepth: number;
    readonly seeds: readonly number[];
    readonly probes?: readonly Probe<State>[];
    readonly failFast?: (name: string, shape: string) => boolean;
  },
) {
  const start = performance.now();
  const watches = system.invariants.map((property) => ({ property, examples: new Map<string, Example>() }));
  const goals = system.witnesses.map((property) => ({ property, examples: new Map<string, Example>() }));
  const root = (state: State): Visit<State> => ({ state, depth: 0, label: system.describe(state) });
  const put = (examples: Map<string, Example>, shape: string, visit: Visit<State>, output: Output) => {
    if ((examples.get(shape)?.depth ?? Infinity) > visit.depth) examples.set(shape, example(visit, output));
  };

  let transitions = 0;
  let maxDepth = 0;
  const run = { stopped: false };
  const stopped = () => run.stopped;
  function follow(previous: Visit<State>, action: Action<Input>, leaf = false): Visit<State> {
    const { after, output } = system.step(previous.state, action.input);
    const visit = { state: after, previous, label: action.label, depth: previous.depth + 1 };
    const edge = { before: previous.state, after, action, output };
    transitions++;
    if (!leaf) maxDepth = Math.max(maxDepth, visit.depth);
    for (const { property, examples } of watches) {
      for (const shape of property.violations(edge)) {
        put(examples, shape, visit, output);
        run.stopped ||= options.failFast?.(property.name, shape) === true;
      }
    }
    for (const { property, examples } of goals) {
      if ((examples.get('')?.depth ?? Infinity) > visit.depth && property.reached(edge)) put(examples, '', visit, output);
    }
    return visit;
  }

  const swept = new Set<string>();
  function sweep(visit: Visit<State>) {
    if (!system.leaves) return;
    const group = system.leafKey?.(visit.state) ?? system.key(visit.state);
    if (swept.has(group)) return;
    swept.add(group);
    for (const action of system.leaves(visit.state)) {
      if (stopped()) return;
      follow(visit, action, true);
    }
  }

  const queue = system.initial.map(root);
  const seen = new Set(queue.map((visit) => system.key(visit.state)));
  for (const visit of queue) {
    if (stopped()) break;
    sweep(visit);
    if (visit.depth >= options.depth) continue;
    for (const action of system.actions(visit.state)) {
      const next = follow(visit, action);
      if (stopped()) break;
      const key = system.key(next.state);
      if (!seen.has(key)) {
        seen.add(key);
        queue.push(next);
      }
    }
  }

  // Pinned traces extend the breadth bound. Their inputs still go through the same generator and step.
  const interruptedProbes: string[] = [];
  for (const probe of options.probes ?? []) {
    if (stopped()) break;
    let visit = root(probe.initial);
    for (const label of probe.actions) {
      const action = [...system.actions(visit.state)].find((candidate) => candidate.label === label);
      if (!action) {
        interruptedProbes.push(example(visit, null).trace + ' → unavailable: ' + label);
        break;
      }
      visit = follow(visit, action);
      sweep(visit);
      if (stopped()) break;
    }
  }

  for (const seed of options.seeds) {
    if (stopped()) break;
    const pick = seeded(seed);
    const initial = system.initial[pick(system.initial.length)];
    if (initial === undefined) break;
    let visit = root(initial);
    while (!stopped() && visit.depth < options.randomDepth) {
      const actions = [...system.actions(visit.state)];
      const action = actions[pick(actions.length)];
      if (action === undefined) break;
      visit = follow(visit, action);
      sweep(visit);
    }
  }

  const properties: PropertyResult[] = [
    ...watches.map(({ property, examples }) => ({ name: property.name, rule: property.rule, kind: 'invariant' as const, examples })),
    ...goals.map(({ property, examples }) => ({ name: property.name, rule: property.rule, kind: 'witness' as const, examples })),
  ];
  return {
    properties, states: seen.size, transitions, maxDepth, interruptedProbes,
    elapsedMs: Math.round(performance.now() - start),
  };
}

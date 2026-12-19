import { spawnSync } from 'node:child_process';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { matchesAny } from '../src/core/glob';
import { ConfigSchema } from '../src/core/schemas';
import { terminalLine } from '../src/core/test-report';
import protocolControls from './completeness/protocol-controls.json' with { type: 'json' };
import type { Example, explore } from './explore';
import { quintGates } from './quint';

interface Row {
  model: string;
  property: string;
  result: string;
  states: number | string;
  depth: number;
  ms: number;
  example: string;
}

const protocolManifests = ['concurrency', 'merge-order', 'turns'].map((name) => `models/workspace/${name}.gate.json`);
const protocolCommand = 'npm run --silent models -- --guard "$SPEC_CHECK_BASE" --protocols';

function checkProtocolGlobs(): void {
  const path = 'spec/config.json';
  if (!existsSync(path)) throw new Error(`Missing ${path}`);
  const { checkCommands } = ConfigSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  let found = false;
  for (const check of checkCommands ?? []) {
    if (typeof check === 'string' || check.stages !== 'protocol' || check.command !== protocolCommand) continue;
    found = true;
    const uncovered = protocolControls.filter((control) => !matchesAny(control, check.protocolGlobs));
    if (uncovered.length) throw new Error(`protocolGlobs do not cover protocol controls: ${uncovered.join(', ')}`);
  }
  if (!found) throw new Error(`Missing protocol checkCommands entry in ${path} for ${protocolCommand}`);
}

function mutate() {
  let failed = false;
  for (const suite of ['explorer', 'vitest']) {
    const run = spawnSync(process.execPath, ['node_modules/@stryker-mutator/core/bin/stryker.js', 'run', 'models/stryker.config.mjs'], {
      env: { ...process.env, MODELS_MUTATION_SUITE: suite }, stdio: 'inherit',
    });
    if (run.error) console.error(run.error.message);
    failed ||= run.status !== 0;
  }
  return failed;
}

interface Explorer {
  name: string;
  run: (failFast?: (name: string, shape: string) => boolean) => ReturnType<typeof explore>;
  outside: readonly string[];
}

function isExplorer(value: unknown): value is Explorer {
  return typeof value === 'object' && value !== null
    && 'name' in value && typeof value.name === 'string'
    && 'run' in value && typeof value.run === 'function'
    && 'outside' in value && Array.isArray(value.outside);
}
/** The completeness checks of models/completeness/: the contract-to-code map and the classified exports of src/ (both kept in traceability/). Neither rewrites a file. */
async function completenessRows(): Promise<Row[]> {
  const { checkCodeMap, codeMapPath } = await import('./completeness/code-map');
  const exportsCheck = await import('./completeness/exports');
  const summary = (problems: readonly string[], ok: string) => problems.length === 0 ? ok : `${problems.length} problem${problems.length === 1 ? '' : 's'}: ${problems.slice(0, 3).join('; ')}${problems.length > 3 ? '; …' : ''}`;
  const timed = <T>(run: () => T): [T, number] => { const start = performance.now(); const value = run(); return [value, Math.round(performance.now() - start)]; };
  const [map, mapMs] = timed(() => checkCodeMap());
  const [exported, exportsMs] = timed(() => {
    const report = exportsCheck.build();
    return { report, problems: report.problems };
  });
  return [
    { model: 'models/completeness/code-map.ts', property: 'Contract → code map (every live contract maps to a declared symbol)', result: map.problems.length ? 'FAIL' : 'PASS',
      states: '—', depth: 0, ms: mapMs, example: summary(map.problems, `${map.live} live contracts: ${map.mapped} mapped to a declared symbol, ${map.decidedNull} decided null (${codeMapPath})`) },
    { model: 'models/completeness/exports.ts', property: 'Exports of src/ (each one a mapped symbol, reached from one, or classified)', result: exported.problems.length ? 'FAIL' : 'PASS',
      states: '—', depth: 0, ms: exportsMs, example: summary(exported.problems, `${exported.report.total} exports: ${exported.report.named} named by a mapped symbol, ${exported.report.unowned.length} classified (${JSON.stringify(exportsCheck.counts(exported.report))})`) },
  ];
}

async function runModels(args: ReadonlySet<string>, skipQuint = false) {
  const { default: gapFile } = await import('./known-gaps.json', { with: { type: 'json' } });
  const gaps = new Map(gapFile.map(({ model, invariant, shape, finding }) => [JSON.stringify([model, invariant, shape]), finding]));
  const child = args.has('--mutation-child');
  const details = args.has('--details');
  const rows: Row[] = [];
  const files = globSync('models/**/*.explore.ts', { exclude: ['models/.mutation/**'] }).sort();
  for (const file of files) {
    const module: unknown = await import(pathToFileURL(resolve(file)).href);
    if (typeof module !== 'object' || module === null || !('default' in module) || !isExplorer(module.default)) {
      throw new Error(`Invalid explorer export in ${file}`);
    }
    const model = module.default;
    const known = (name: string, shape: string) => gaps.get(JSON.stringify([model.name, name, shape]));
    const report = model.run(child ? (name, shape) => !known(name, shape) : undefined);
    for (const property of report.properties) {
      const examples = [...property.examples];
      const unknown = examples.filter(([shape]) => !known(property.name, shape));
      const findingIds = [...new Set(examples.flatMap(([shape]) => known(property.name, shape) ?? []))];
      const result = property.kind === 'witness' ? examples.length ? 'REACHED' : 'UNREACHED' :
        unknown.length ? 'FAIL' : examples.length ? 'KNOWN ' + findingIds.join(', ') : 'PASS';
      const shortest = (result === 'FAIL' ? unknown : examples).reduce<Example | undefined>(
        (best, [, candidate]) => !best || candidate.depth < best.depth ? candidate : best, undefined);
      rows.push({ model: model.name, property: property.name + ' (' + property.rule + ')', result,
        states: report.states, depth: shortest?.depth ?? report.maxDepth, ms: report.elapsedMs, example: shortest?.trace ?? '',
      });
      if (details) for (const [shape, example] of examples) {
        console.log(JSON.stringify({ model: model.name, property: property.name, shape, ...example }));
      }
    }
    for (const attempt of report.interruptedProbes) rows.push({
      model: model.name, property: 'pinned trace', result: 'FAIL', states: report.states,
      depth: report.maxDepth, ms: report.elapsedMs, example: attempt,
    });
    if (!child) {
      console.log(`${model.name} · ${report.states} BFS states · ${report.transitions} transitions · max depth ${report.maxDepth} · ${report.elapsedMs} ms`);
      for (const item of model.outside) console.log('OUTSIDE ' + item);
    }
  }
  const gate = child || skipQuint ? null : await quintGates();
  if (!child) {
    const { writeImpact } = await import('./impact');
    const { checkSurface, surfacePath } = await import('./completeness/coverage');
    if (gate) rows.push(...gate.rows);
    else console.log('Quint gates: SKIPPED (no modelled unit touched)');
    // The impact index is computed from the models and the spec when a brief or the guard needs it, so it cannot be stale; this row only
    // reports it. `--write-impact` writes the same text to the local, untracked report `models/_generated/impact.json`.
    const impact = writeImpact(process.cwd(), args.has('--write-impact'));
    rows.push({ model: impact.path, property: 'Model impact index (spec unit → models)', result: 'PASS', states: '—', depth: 0, ms: 0,
      example: `${impact.features} features cited by ${impact.models} models, computed from the models and the spec${impact.written ? '; local report written' : ''}` });
    const surface = checkSurface(process.cwd(), args.has('--write-surface'));
    rows.push({ model: surfacePath, property: 'CLI surface named in the spec', result: surface.unknown.length ? 'FAIL' : 'PASS',
      states: surface.surface.length, depth: 0, ms: surface.elapsedMs,
      example: [
        `${surface.surface.length - surface.uncovered.length} named, ${surface.uncovered.length} unnamed, ${surface.unknown.length} unlisted`,
        ...surface.nowNamed.map(({ category, scope, name }) => `now named: remove from the baseline: ${[category, scope, name].filter(Boolean).join(' ')}`),
        ...surface.unknown.map(({ category, scope, name, code }) => `${[category, scope, name].filter(Boolean).join(' ')} (${code[0]?.file ?? '?'}:${code[0]?.line ?? '?'})`),
      ].join('; ') });
  }
  if (!child) rows.push(...(await completenessRows()));
  const failing = new Set(['FAIL', 'UNREACHED', 'VIOLATED', 'ERROR', 'TIMEOUT']);
  const failed = gate?.incomplete === true || rows.some(({ result }) => failing.has(result));
  if (!child) {
    const mutation = readFileSync('models/MUTATION.md', 'utf8');
    const scores = [...mutation.matchAll(/^\| (explorer|vitest) \| (\d+(?:\.\d+)?%) \|/gm)];
    console.log('Published mutation scores (models/MUTATION.md, separate run) · ' +
      (scores.map(([, suite, score]) => `${suite} ${score}`).join(' · ') || 'no scores recorded'));
    console.log('Model | Property | Result | States | Depth | Time (ms) | Shortest example');
    console.log('--- | --- | --- | ---: | ---: | ---: | ---');
    for (const row of rows) console.log(Object.values(row).join(' | '));
  }
  if (gate) printQuintAccounting(gate);
  return failed;
}

function printQuintAccounting(gate: Awaited<ReturnType<typeof quintGates>>): void {
  console.log(gate.accounting.map(terminalLine).join('\n'));
  const stale = gate.rows.filter(({ result }) => result === 'KNOWN-NOW-HOLDS');
  console.log(stale.length
    ? `WARNING ${stale.length} known invariant${stale.length === 1 ? '' : 's'} no longer violated (${stale.map(({ model, property }) => terminalLine(`${model.replace(/ \(.*$/, '')} ${property}`)).join(', ')}): ` +
      'KNOWN-NOW-HOLDS, move each from "known" into a gated run (not a failure)'
    : `Known-invariant staleness: ${gate.knownCompleted} completed, none stale`);
}

async function runIntentOnly(args: readonly string[]): Promise<number> {
  const [mode, baseRef] = args.filter((arg) => arg !== '--intent-only');
  if (args.length !== 3 || mode !== '--guard' || !baseRef || baseRef.startsWith('--')) {
    throw new Error('usage: npm run models -- --guard <base-ref> --intent-only');
  }
  const { compareIntent, readIntent, revision } = await import('./guard');
  const cwd = process.cwd();
  let intent;
  try {
    const base = revision(baseRef, cwd);
    intent = compareIntent(readIntent(cwd, base, false), readIntent(cwd));
  } catch (error) {
    console.error(`Model intent comparison unavailable: ${terminalLine(error instanceof Error ? error.message : String(error))}`);
    return 3;
  }
  for (const line of intent.lines.filter((line) => line.includes('[approval required;'))) {
    console.error(`Model intent FAILED: ${terminalLine(line)}`);
  }
  return intent.failed ? 1 : 0;
}

async function main(args: readonly string[]): Promise<boolean> {
  const flags = new Set(args);
  const protocols = flags.has('--protocols');
  if (protocols && (!flags.has('--guard') || flags.has('--all') || args.length !== 3)) {
    throw new Error('usage: npm run models -- --guard <base-ref> --protocols');
  }
  if (flags.has('--guard') || flags.has('--diff')) {
    const force = flags.has('--all');
    const [mode, baseRef, headRef, ...extra] = args.filter((arg) => arg !== '--all' && arg !== '--protocols');
    if ((mode !== '--guard' && mode !== '--diff') || !baseRef || baseRef.startsWith('--') || extra.length > 0
      || (mode === '--guard' ? headRef !== undefined : force || headRef?.startsWith('--'))) {
      throw new Error('usage: npm run models -- --guard <base-ref> [--all] | --diff <base-ref> [<head-ref>]');
    }
    const { compareIntent, protocolEvidence, readIntent, revision } = await import('./guard');
    if (protocols) checkProtocolGlobs();
    const cwd = process.cwd();
    const base = revision(baseRef, cwd);
    const head = mode === '--diff' ? revision(headRef ?? 'HEAD', cwd) : undefined;
    const scope = protocols ? protocolManifests.flatMap((file) => [file, file.replace(/\.gate\.json$/, '.qnt')]) : undefined;
    const before = readIntent(cwd, base, false, scope);
    const after = readIntent(cwd, head, true, scope);
    const intent = compareIntent(before, after);
    console.log(`Model intent · ${base.slice(0, 8)} → ${head?.slice(0, 8) ?? 'working tree'}`);
    // Review items come first and never fail; the weakenings follow, each with its digest.
    if (intent.review.length) console.log(['Review (no approval needed):', ...intent.review.map((line) => '  ' + terminalLine(line))].join('\n'));
    if (intent.lines.length) console.log(['Weakenings (approved by an accepted ADR that lists the digest):', ...intent.lines.map((line) => '  ' + terminalLine(line))].join('\n'));
    if (!intent.review.length && !intent.lines.length) console.log('No model intent changes.');
    if (mode === '--guard') {
      // An unapproved weakening still runs the models and prints the whole table (with its KNOWN-NOW-HOLDS warnings), then fails.
      const modelsFailed = protocols ? await runProtocols(cwd, base, after, intent.failed, protocolEvidence)
        : await runModels(new Set(), !force && !(await import('./impact')).touchesModelledFeature(cwd, base));
      const unapproved = intent.lines.filter((line) => line.includes('[approval required;')).length;
      if (intent.failed) console.log(`Model intent FAILED: ${unapproved} weakening${unapproved === 1 ? '' : 's'} need${unapproved === 1 ? 's' : ''} approval (see "Weakenings" above; models/APPROVALS.md)`);
      return intent.failed || modelsFailed;
    }
    const { behaviourDiff } = await import('./behaviour-diff');
    for (const line of await behaviourDiff(cwd, base, head ?? revision('HEAD', cwd))) console.log(line);
    return false;
  }
  return flags.has('--mutation') ? mutate() : runModels(flags);
}

async function runProtocols(
  cwd: string, base: string, files: ReadonlyMap<string, string>, intentFailed: boolean,
  evidenceFor: typeof import('./guard').protocolEvidence,
): Promise<boolean> {
  const gate = await quintGates(protocolManifests);
  console.log('Model | Property | Result | States | Depth | Time (ms) | Shortest example');
  console.log('--- | --- | --- | ---: | ---: | ---: | ---');
  for (const row of gate.rows) console.log(terminalLine(Object.values(row).join(' | ')));
  printQuintAccounting(gate);
  const unverified = gate.incomplete || gate.rows.some(({ result }) => ['FAIL', 'ERROR', 'TIMEOUT'].includes(result));
  if (!unverified && !intentFailed && gate.failures.length > 0) {
    const evidence = JSON.stringify(evidenceFor(cwd, base, files, gate.failures))
      .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    console.log(`SPEC_MODEL_FAILURES ${evidence}`);
  }
  return unverified || gate.failures.length > 0;
}

try {
  const args = process.argv.slice(2);
  process.exitCode = args.includes('--intent-only') ? await runIntentOnly(args) : Number(await main(args));
} catch (error) {
  console.error(`Model check: ${terminalLine(error instanceof Error ? error.message : String(error))}`);
  process.exitCode = 1;
}

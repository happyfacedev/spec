import { spawnSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { matchesAny } from '../../src/core/glob';
import { testGitEnv } from '../git-environment';
import { gitFixture, REPO } from '../helpers';
import { gitOk, put, TIMEOUT } from '../cli/stage-selection-fixture';

const protocols = ['concurrency', 'merge-order', 'turns'];
const turns = 'models/workspace/turns.qnt';
const gate = (name: string) => `models/workspace/${name}.gate.json`;
const model = (name: string) => `models/workspace/${name}.qnt`;
const prefix = 'SPEC_MODEL_FAILURES ';
const profile = { step: 'step', samples: 1, steps: 3 };
const invariant = 'val inv_held = n < 2 // CNV-001/S1';
const names = { concurrency: 'locks', 'merge-order': 'order', turns: 'turns', scenarios: 'scenarios' };
type Failure = { id: string; kind: string; added: boolean; cites: string[] };

function quint(main: string, added = '') {
  return `// CNV-001/S1 and CNV-001/S2
module ${main} {
  var n: int
  action init = n' = 0
  action step = n' = n + 1
  val inv_ok = n >= 0
  val w_waiter = n != -1 // CNV-001/S2
  ${added}
}
`;
}

it('PIP-036/S3 Standalone diagnostics still select Quint by diff and support forcing a run', () => {
  const fx = modelProject();
  const guard = ['--guard', fx.base];
  put(fx.repo, 'spec/modules/conversation/features/CNV-999-uncited.md', 'Uncited feature edit\n');
  const skipped = fx.run(guard);
  expect(skipped.output).toContain('SKIPPED (no modelled unit touched)');
  expect(skipped.output).toContain('stage_order fixture explorer');
  expect(skipped.output).toContain('No model intent changes.');

  for (const args of [[], [...guard, '--all']]) {
    const forced = fx.run(args);
    expect(forced.output).toContain('4/4 required checks completed');
    expect(forced.output).toContain(model('scenarios'));
  }
  const feature = 'spec/modules/conversation/features/CNV-001-send-a-message.md';
  put(fx.repo, feature, readFileSync(join(fx.repo, feature), 'utf8') + '\nChanged modelled feature.\n');
  expect(fx.run(guard).output).toContain('4/4 required checks completed');
  gitOk(fx, 'restore', '--', feature);
  put(fx.repo, 'models/workspace/profiles.md', 'Untracked model input\n');
  expect(fx.run(guard).output).toContain('4/4 required checks completed');
}, TIMEOUT);

function manifest(main: string, props: { runs?: object[]; witnesses?: object[] } = {}) {
  return JSON.stringify({
    main,
    runs: props.runs ?? [{ ...profile, invariants: ['inv_ok'] }],
    known: {},
    witnesses: props.witnesses ?? [],
  }, null, 2) + '\n';
}

function modelProject(setup?: (dir: string) => void) {
  const fx = gitFixture('protocol-models', {
    setup(dir) {
      for (const [file, main] of Object.entries(names)) {
        put(dir, model(file), quint(main, file === 'scenarios' ? 'val inv_never = false' : ''));
        put(dir, gate(file), file === 'scenarios'
          ? manifest(main, { runs: [{ ...profile, invariants: ['inv_never'] }] })
          : manifest(main));
      }
      put(dir, 'models/MUTATION.md', '');
      put(dir, 'models/known-gaps.json', '[]\n');
      put(dir, 'models/completeness/known-unspecified.json', '[]\n');
      put(dir, 'models/pipeline/stage_order.explore.ts', `export default {
        name: 'stage_order fixture explorer', outside: [],
        run: () => ({ states: 1, transitions: 0, maxDepth: 0, elapsedMs: 0, properties: [], interruptedProbes: [] }),
      };\n`);
      setup?.(dir);
    },
  });
  const base = gitOk(fx, 'rev-parse', 'main');
  const mode = ['--guard', base, '--protocols'];
  return {
    ...fx,
    base,
    run(args = mode, env: NodeJS.ProcessEnv = {}) {
      const child = spawnSync(process.execPath, [
        join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'models/run.ts'), ...args,
      ], { cwd: fx.repo, encoding: 'utf8', env: testGitEnv({ ...process.env, ...env }), timeout: 60_000 });
      expect(child.error, child.error?.message).toBeUndefined();
      const output = child.stdout + child.stderr;
      return { status: child.status, output, evidence: child.stdout.split('\n').filter((line) => line.startsWith(prefix)) };
    },
  };
}

it('PIP-036/S6 Runs only the three protocol manifests', () => {
  const fx = modelProject();
  // The excluded manifest has a failing invariant. Dropping it from the report alone would still fail.
  const out = fx.run();
  expect(out.status, out.output).toBe(0);
  for (const name of protocols) expect.soft(out.output).toContain(model(name));
  expect.soft(out.output).toContain('3/3 required checks completed');
  expect.soft(out.output).not.toContain(model('scenarios'));
  expect.soft(out.output).not.toMatch(/stage_order fixture explorer|Contract → code map|Exports of src|CLI surface/i);
  expect(out.evidence).toEqual([]);
}, TIMEOUT);

it('PIP-036/S6 Requires a base revision for --protocols', () => {
  const fx = modelProject();
  for (const argv of [['--protocols'], ['--protocols', '--guard'], ['--guard', fx.base, '--protocols', '--all']]) {
    const out = fx.run(argv);
    expect.soft(out.status, out.output).toBe(1);
    expect.soft(out.output).not.toContain('required checks completed');
  }
}, TIMEOUT);

it('PIP-036/S7 Emits one ID per new property even if more than one profile fails it', () => {
  const fx = modelProject();
  put(fx.repo, turns, quint('turns', invariant));
  put(fx.repo, gate('turns'), manifest('turns', {
    runs: [{ ...profile, invariants: ['inv_ok'] },
      { ...profile, invariants: ['inv_held'] }, { ...profile, samples: 2, invariants: ['inv_held'] }],
    witnesses: [{ ...profile, name: 'w_waiter' }],
  }));
  const out = fx.run();
  expect.soft(out.status, out.output).toBe(1);
  expect(out.evidence, out.output).toHaveLength(1);
  const payload = JSON.parse(out.evidence[0]?.slice(prefix.length) ?? '') as Failure[];
  expect(payload).toHaveLength(2);
  const inv = payload.find(({ id }) => id === `${turns}#invariant/inv_held`);
  const witness = payload.find(({ id }) => id === `${turns}#witness/w_waiter`);
  expect(inv).toMatchObject({ kind: 'invariant', added: true });
  expect(witness).toMatchObject({ kind: 'witness', added: true });
  expect(inv?.cites).toContain('CNV-001/S1');
  expect(witness?.cites).toContain('CNV-001/S2');
  for (const item of payload) expect(Object.keys(item).sort()).toEqual(['added', 'cites', 'id', 'kind']);
}, TIMEOUT);

it('PIP-036/S8 A longer run that exposes an existing invariant marks it added false', () => {
  const fx = modelProject((dir) => {
    put(dir, turns, quint('turns', invariant));
    put(dir, gate('turns'), manifest('turns', { runs: [{ ...profile, steps: 1, invariants: ['inv_held'] }] }));
  });
  put(fx.repo, gate('turns'), manifest('turns', { runs: [{ ...profile, invariants: ['inv_held'] }] }));
  const out = fx.run();
  expect.soft(out.status, out.output).toBe(1);
  expect(out.evidence, out.output).toHaveLength(1);
  expect(JSON.parse(out.evidence[0]?.slice(prefix.length) ?? '')).toEqual([
    expect.objectContaining({ id: `${turns}#invariant/inv_held`, added: false }),
  ]);
}, TIMEOUT);

it.each(['tool error', 'timeout', 'unapproved weakening'] as const)(
  'PIP-036/S8 Suppresses failure evidence on a %s',
  (kind) => {
    const fx = modelProject((dir) => {
      put(dir, gate('concurrency'), manifest('locks', { runs: [{ ...profile, samples: 2, invariants: ['inv_ok'] }] }));
    });
    put(fx.repo, turns, quint('turns', invariant));
    put(fx.repo, gate('turns'), manifest('turns', {
      runs: [{ ...profile, invariants: ['inv_ok'] }, { ...profile, invariants: ['inv_held'] }],
      witnesses: [{ ...profile, name: 'w_waiter' }],
    }));
    if (kind === 'tool error') {
      put(fx.repo, gate('merge-order'), manifest('order', {
        runs: [{ ...profile, invariants: ['inv_ok'] }, { ...profile, invariants: ['inv_unknown'] }],
      }));
    }
    if (kind === 'unapproved weakening') put(fx.repo, gate('concurrency'), manifest('locks'));
    const out = fx.run(undefined, kind === 'timeout' ? { QUINT_TIMEOUT_MS: '1' } : {});
    expect.soft(out.status, out.output).toBe(1);
    expect.soft(out.output).toMatch(kind === 'tool error' ? /\bERROR\b/ : kind === 'timeout' ? /\bTIMEOUT\b/ : /approval required|Model intent FAILED/);
    expect(out.evidence).toEqual([]);
  }, TIMEOUT,
);

it('PIP-036/S12 This project config selects all five protocols and the check control files', () => {
  const command = 'npm run --silent models -- --guard "$SPEC_CHECK_BASE" --protocols';
  const control = [
    'spec/config.json', 'package.json', 'package-lock.json', 'tsconfig.json', 'models/run.ts', 'models/guard.ts',
    'models/quint.ts', 'models/approvals.json', 'models/workspace/check.sh', 'models/workspace/check.ts', 'models/workspace/run.sh',
  ];
  const inputs = [
    'models/workspace/concurrency.*', 'models/workspace/merge-order.*', 'models/workspace/turns.*',
    'src/io/lock.ts', 'src/io/test-run-turn.ts', 'src/io/test-load.ts', 'src/io/test-command.ts', 'src/io/test-process-tree.ts',
    'src/core/merge-order.ts', 'src/cli/merge*.ts', 'src/cli/worktree.ts', 'src/io/ticket-state.ts',
    'src/cli/tickets.ts', 'src/cli/sync-renumber.ts', 'src/cli/generated.ts', 'src/io/stash.ts', 'src/io/git*.ts',
  ];
  const features = [
    ...['002', '009'].map((id) => `spec/modules/pipeline/features/PIP-${id}-*.md`),
    ...['001', '002', '006', '007', '008', '009', '010', '011'].map((id) => `spec/modules/workspace/features/WSP-${id}-*.md`),
  ];
  const config = JSON.parse(readFileSync(join(REPO, 'spec/config.json'), 'utf8')) as {
    checkCommands: (string | { command: string; stages: string; protocolGlobs?: string[] })[];
  };
  const entries = config.checkCommands.filter((entry) => typeof entry === 'object').filter((entry) => entry.command === command);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ command, stages: 'protocol' });
  const globs = entries[0]?.protocolGlobs ?? [];
  expect(globs.toSorted()).toEqual([...inputs, ...features, ...control].sort());
  const representative = ['src/io/lock.ts', 'src/io/test-run-turn.ts', 'src/core/merge-order.ts', 'src/cli/worktree.ts', 'src/cli/sync-renumber.ts'];
  const featurePaths = features.flatMap((pattern) => {
    const paths = globSync(pattern, { cwd: REPO });
    expect(paths, pattern).toHaveLength(1);
    return paths;
  });
  for (const path of [...representative, ...protocols.flatMap((p) => [model(p), gate(p)]), ...featurePaths, ...control]) {
    expect(matchesAny(path, globs), path).toBe(true);
  }
}, TIMEOUT);

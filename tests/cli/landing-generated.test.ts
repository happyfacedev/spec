import { chmodSync, existsSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { audit, baseline, bundle, bundleBuild, bundleContents, checkClosure, coordinatorBranch, head,
  landingProject, openBypass, parents, save, secondPath, ticketPath } from './landing-fixture';
import { APP, FIRST, LIMIT, SECOND, g, interceptGit, noCandidate, read, until, type Project } from './merge-candidate-fixture';
import { config, put, quote } from './stage-selection-fixture';

const secondBundle = 'bundle/second.txt';
const obsolete = 'bundle/obsolete.txt';
const generatedFailure = /generat[^\n]*(?:fail|stale|differ|mismatch|could not compare)/i;
const output = ({ stdout, stderr }: { stdout: string; stderr: string }) => stdout + stderr;
const batchState = (f: Project) => ({
  base: head(f), audit: audit(f), tickets: [FIRST, SECOND].map((id) => read(f.repo, ticketPath(id))),
});

function buildTrace(path: string) {
  return existsSync(path) ? readFileSync(path, 'utf8').trimEnd().split('\n') : [];
}

it('WSP-012/S7 Landing requires generated files that match a fresh build', async () => {
  for (const kind of ['match', 'missing', 'extra', 'type', 'bytes with changed config',
    'bytes with removed config', 'executable bit', 'build failure', 'comparison failure']) {
    const f = landingProject({
      setup(root) {
        put(root, bundle, 'previous build\n');
        put(root, secondBundle, 'previous second output\n');
      },
      configure(cfg, { scratch }) {
        const { generated } = bundleBuild(scratch);
        let command = `${generated.command} && printf %s ${quote(bundleContents)} > ${secondBundle}`;
        if (kind === 'match') {
          // The final working bytes match, but the rebuild's staging must stay private.
          command += ` && printf 'intermediate bytes' > ${bundle} && git add -- ${bundle} && printf %s ${quote(bundleContents)} > ${bundle}`;
        }
        if (kind === 'build failure') command += " && echo 'fixture build stopped' >&2 && exit 19";
        cfg.generated = { ...generated, command };
      },
    });
    const { trace } = bundleBuild(f.scratch);
    if (kind === 'match') f.state('action-1.sh', 'git diff --exit-code HEAD -- && git diff --cached --exit-code HEAD --\n');
    const first = coordinatorBranch(f, FIRST, () => {
      if (kind === 'missing') g(f.repo, 'rm', bundle);
      else f.write(bundle, kind.startsWith('bytes') ? 'stale bundle\n' : bundleContents);
      if (kind === 'extra') f.write(obsolete, 'obsolete output\n');
      if (kind === 'type') {
        rmSync(join(f.repo, bundle));
        symlinkSync('second.txt', join(f.repo, bundle));
      }
      if (kind === 'executable bit') chmodSync(join(f.repo, bundle), 0o755);
      if (kind === 'bytes with changed config') {
        config(f.repo, (cfg) => { cfg.generated = { globs: ['unrelated/**'], command: 'exit 47' }; });
      }
      if (kind === 'bytes with removed config') config(f.repo, (cfg) => { delete cfg.generated; });
    });
    const second = coordinatorBranch(f, SECOND, () => { f.write(secondBundle, bundleContents); });
    const bypass = await openBypass(f.repo);
    const before = batchState(f);

    let comparisonFailed = false;
    const git = interceptGit(({ args }) => {
      // WSP-009/R8 compares the before and after Git trees after running the build.
      if (kind !== 'comparison failure' || comparisonFailed || !existsSync(trace)
        || args[0] !== 'diff-tree' || !args.includes('--no-renames')) return undefined;
      comparisonFailed = true;
      return { pid: process.pid, status: 1, signal: null, stdout: '', stderr: 'fixture comparison unavailable\n',
        output: [null, '', 'fixture comparison unavailable\n'] };
    });
    const out = await f.spec(['land', FIRST, SECOND]).finally(() => { git.mockRestore(); });
    const [built, cwd, ...extraRuns] = buildTrace(trace);
    expect.soft(built ?? '', `${kind}: the base command ran`).toMatch(/^[a-f0-9]{40,64}$/);
    expect.soft(cwd, kind).not.toBe(f.repo);
    expect.soft(extraRuns, kind).toEqual([]);
    if (built) expect(parents(f, built), kind).toEqual([before.base, first, second]);

    if (kind === 'match') {
      expect(out.code, output(out)).toBe(0);
      const published = head(f);
      expect.soft(published).toBe(built);
      expect(f.events()).toMatchObject([{ label: 'tests', head: published }]);
      expect(g(f.repo, 'diff', '--exit-code', 'HEAD', '--', 'bundle')).toBe('');
      checkClosure(f, published, FIRST, first);
      checkClosure(f, published, SECOND, second);
    } else {
      expect.soft(out.code, `${kind}: ${output(out)}`).toBe(1);
      expect.soft(output(out), kind).toMatch(generatedFailure);
      if (kind.startsWith('bytes')) expect.soft(output(out), kind).toMatch(/stale[^\n]*bundle\/result\.txt/i);
      const detail = kind === 'extra' ? obsolete : kind === 'build failure' ? 'fixture build stopped'
        : kind === 'comparison failure' ? 'fixture comparison unavailable' : bundle;
      expect.soft(output(out), kind).toContain(detail);
      if (kind === 'comparison failure') expect.soft(comparisonFailed).toBe(true);
      expect.soft(f.events(), kind).toEqual([]);
      expect.soft(batchState(f), kind).toEqual(before);
      expect.soft((await f.spec(['bypass', '--status'])).stdout, kind).toContain(`bypass active: ${bypass}`);
    }
    noCandidate(f);
  }

  const f = landingProject({ setup(root) {
    put(root, bundle, bundleContents);
    put(root, 'replacement/result.txt', 'stale under the next base settings\n');
  }, configure(cfg, { scratch }) { cfg.generated = bundleBuild(scratch).generated; } });
  const firstBuild = bundleBuild(f.scratch);
  const nextBuild = bundleBuild(f.scratch, 'replacement');
  const base = head(f);
  const first = coordinatorBranch(f, FIRST, () => { f.write(APP, 'first change\n'); });
  const second = coordinatorBranch(f, SECOND, () => { f.write(secondPath, 'second change\n'); });
  await openBypass(f.repo);
  f.state('hold-1');
  const running = f.spec(['land', FIRST, SECOND]);
  let moved: ReturnType<typeof batchState>;
  try {
    const gate = await until(() => f.events()[0], running, 'the first candidate reaches the full tests');
    expect.soft(buildTrace(firstBuild.trace)[0]).toBe(gate.head);
    expect(parents(f, gate.head)).toEqual([base, first, second]);
    // The independently advanced base has its own history baseline for its config change.
    config(f.repo, (cfg) => { cfg.generated = nextBuild.generated; cfg.enforceSince = 'replacement-baseline'; });
    save(f, 'Move the base and change its generator');
    g(f.repo, 'tag', 'replacement-baseline');
    moved = batchState(f);
  } finally {
    rmSync(join(f.scratch, 'hold-1'));
    await running;
  }
  const out = await running;
  expect.soft(out.code, output(out)).toBe(1);
  expect.soft(output(out)).toMatch(generatedFailure);
  expect.soft(output(out)).toMatch(/stale[^\n]*replacement\/result\.txt/i);
  expect.soft(buildTrace(firstBuild.trace)).toHaveLength(2);
  const [replacement, , ...extraRuns] = buildTrace(nextBuild.trace);
  expect.soft(replacement ?? '', 'the new base command ran').toMatch(/^[a-f0-9]{40,64}$/);
  expect.soft(extraRuns).toEqual([]);
  if (replacement) expect(parents(f, replacement)).toEqual([moved.base, first, second]);
  expect.soft(f.events()).toHaveLength(1);
  expect.soft(batchState(f)).toEqual(moved);
  noCandidate(f);
}, LIMIT);

it('WSP-012/S8 Landing skips the generated-files check without a base command', async () => {
  for (const baseHasGlobs of [false, true]) {
    const f = landingProject({ configure(cfg) {
      if (baseHasGlobs) cfg.generated = { globs: ['bundle/**'] };
      else delete cfg.generated;
    } });
    const checks = [f.command('check-first'), f.command('check-last')];
    config(f.repo, (cfg) => { cfg.checkCommands = checks; });
    const base = save(f, 'Configure the checks on the base');
    g(f.repo, 'tag', '-f', baseline);
    const marker = join(f.scratch, 'candidate-generator-ran');
    const first = coordinatorBranch(f, FIRST, () => {
      f.write(APP, 'candidate change\n');
      config(f.repo, (cfg) => { cfg.generated = { globs: ['bundle/**'], command: `touch ${quote(marker)}; exit 47` }; });
    });
    await openBypass(f.repo);

    const out = await f.spec(['land', FIRST]);
    expect(out.code, output(out)).toBe(0);
    expect(existsSync(marker)).toBe(false);
    const steps = out.stderr.split('\n').flatMap((line) => /^\[\d+s\] [^:]+: (.*)$/.exec(line)?.[1] ?? []);
    expect(steps).toEqual(['lint', ...checks.map((command) => `check: ${command}`), 'tests']);
    const published = head(f);
    expect(parents(f, published)).toEqual([base, first]);
    expect(f.events()).toMatchObject([
      { label: 'check-first', head: published }, { label: 'check-last', head: published },
      { label: 'tests', head: published, filter: '' },
    ]);
    checkClosure(f, published, FIRST, first);
    noCandidate(f);
  }
}, LIMIT);

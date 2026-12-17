import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitFixture } from '../helpers';
import { TIMEOUT, commit, config, gitOk, put, quote } from './stage-selection-fixture';
import {
  addProperties, evidence, failureIds, failures, failingProtocolStage, invariantId, protocol, protocolStage,
} from './protocol-check-fixture';

const globs = ['locks/**', 'turns/**', 'merge-order/**', 'worktree-setup/**', 'sync/**'];
const mismatch = 'expectedModelFailures must match the verified new protocol model failures';
const ineligible = 'only a done tester before the first implementer may list expectedModelFailures';
const output = (out: { stdout: string; stderr: string }) => out.stdout + out.stderr;
const checked = (out: { stdout: string }) => JSON.parse(out.stdout) as { problems: string[] };

it.each([
  ['outside all globs', 'docs/unrelated', false],
  ['locks', 'locks/state', true],
  ['test turn', 'turns/state', true],
  ['merge order', 'merge-order/state', true],
  ['worktree setup', 'worktree-setup/state', true],
  ['sync', 'sync/state', true],
  ['nested dotfile', 'locks/nested/.state', true],
  ['different case', 'Locks/nested/.state', false],
] as const)('PIP-036/S5 Selects stage checks in order for %s', async (_label, path, selected) => {
  const f = protocolStage({
    checks: (marker) => [marker('legacy'), protocol(marker('protocol'), globs), { command: marker('all'), stages: 'all' }],
  });
  put(f.fx.repo, path, 'changed\n');
  gitOk(f.fx, 'add', '--', path);
  gitOk(f.fx, 'commit', '-qm', 'Commit the selected path');
  const out = await f.check();
  expect.soft(out.code, output(out)).toBe(0);
  const events = f.events().map((event) => event.replace(/^legacy:.*$/, 'legacy'));
  expect(events).toEqual(selected ? ['legacy', `protocol:${f.base}`, `all:${f.base}`] : ['legacy', `all:${f.base}`]);
}, TIMEOUT);

it.each(['deleted', 'renamed out', 'renamed in', 'staged addition', 'unstaged edit', 'untracked', 'ignored'] as const)(
  'PIP-036/S5 Considers the %s path on advance',
  async (change) => {
    const f = protocolStage({
      role: 'implementer',
      checks: (marker) => [protocol(marker('protocol'), globs)],
      setup(dir) {
        put(dir, 'locks/state', Array.from({ length: 10 }, (_, n) => `baseline state ${n}\n`).join(''));
        put(dir, 'locks/.gitignore', 'ignored\n');
        put(dir, 'outside', 'rename source\n');
      },
    });
    const dir = f.fx.repo;
    if (change === 'deleted') rmSync(join(dir, 'locks/state'));
    if (change === 'renamed out') gitOk(f.fx, 'mv', 'locks/state', 'outside-locks');
    if (change === 'renamed in') gitOk(f.fx, 'mv', 'outside', 'locks/from-outside');
    if (change === 'unstaged edit') appendFileSync(join(dir, 'locks/state'), 'edited\n');
    if (change === 'untracked') put(dir, 'locks/untracked', 'new\n');
    if (change === 'ignored') put(dir, 'locks/ignored', 'ignored\n');
    if (change === 'staged addition') {
      put(dir, 'locks/staged', 'new\n');
      gitOk(f.fx, 'add', 'locks/staged');
    }
    const out = await f.advance();
    expect.soft(out.code, output(out)).toBe(0);
    expect(f.events()).toEqual(change === 'ignored' ? [] : [`protocol:${f.base}`]);
  }, TIMEOUT,
);

it.each(['spec-writer', 'spec-review', 'reviewer'] as const)(
  'PIP-036/S5 Skips the protocol command for a done %s',
  async (role) => {
    const f = protocolStage({
      role, checks: (marker) => [protocol(marker('protocol'), globs), { command: marker('all'), stages: 'all' }],
    });
    put(f.fx.repo, 'locks/selected', 'new\n');
    commit(f.fx, 'Record the protocol input before checking the report');
    const out = await f.check();
    expect.soft(out.code, output(out)).toBe(0);
    expect(f.events()).toEqual([`all:${f.base}`]);
  }, TIMEOUT,
);

it.each(['narrows globs', 'expands globs', 'replaces command'] as const)(
  'PIP-036/S5 Uses the base configuration when the ticket %s',
  async (change) => {
    const f = protocolStage({ checks: (marker) => [protocol(marker('base'), ['locks/**'])] });
    config(f.fx.repo, (cfg) => {
      const [check] = cfg.checkCommands as ReturnType<typeof protocol>[];
      if (!check) throw new Error('fixture protocol check is missing');
      if (change === 'narrows globs') check.protocolGlobs = ['outside/**'];
      if (change === 'expands globs') check.protocolGlobs.push('outside/**');
      if (change === 'replaces command') check.command = 'exit 44';
    });
    put(f.fx.repo, change === 'expands globs' ? 'outside/changed' : 'locks/changed', 'changed\n');
    commit(f.fx, 'Record the ticket config and protocol input before the tester stage');
    const out = await f.check();
    expect.soft(out.code, output(out)).toBe(0);
    expect(f.events()).toEqual(change === 'expands globs' ? [] : [`base:${f.base}`]);
  }, TIMEOUT,
);

it('PIP-036/S5 Selects each protocol entry by its own globs', async () => {
  const f = protocolStage({
    checks: (marker) => [protocol(marker('locks'), ['locks/**']), protocol(marker('turns'), ['turns/**'])],
  });
  put(f.fx.repo, 'turns/nested/state', 'turn state\n');
  commit(f.fx, 'Record the turn input before the tester stage');
  const out = await f.check();
  expect.soft(out.code, output(out)).toBe(0);
  expect(f.events()).toEqual([`turns:${f.base}`]);
}, TIMEOUT);

it.each(['spec-writer', 'reviewer'] as const)(
  'PIP-006/S22 A done %s with only string checks starts none',
  async (role) => {
    const f = protocolStage({ role, checks: (marker) => [marker('legacy')] });
    const out = await f.check();
    expect(out.code, output(out)).toBe(0);
    expect(f.events()).toEqual([]);
  }, TIMEOUT,
);

it('PIP-036/S7 Reports and records verified failures in report order and keeps the model edits', async () => {
  const f = failingProtocolStage();
  const plain = await f.fx.spec(f.message(failureIds), 'check-report', 'tester', f.ticket);
  expect.soft(plain.code, output(plain)).toBe(0);
  expect.soft(plain.stdout).toContain('report ok');
  const json = await f.check(failureIds);
  expect.soft(json.code, output(json)).toBe(0);
  expect.soft(JSON.parse(json.stdout)).toMatchObject({ ok: true, report: { expectedModelFailures: failureIds } });

  const advanced = await f.advance(failureIds);
  expect.soft(advanced.code, output(advanced)).toBe(0);
  expect.soft(f.fx.ticket(f.ticket)?.history.at(-1)).toMatchObject({ role: 'tester', result: 'done', expectedModelFailures: failureIds });
  expect.soft(gitOk(f.fx, 'show', 'HEAD:models/workspace/turns.qnt')).toContain('val inv_held');
  expect(gitOk(f.fx, 'show', 'HEAD:models/workspace/turns.gate.json')).toContain('"name": "w_waiter"');
}, TIMEOUT);

it('PIP-006/S22 A protocol failure uses the tester exception and still runs the all-stage check', async () => {
  const f = protocolStage({
    checks: (marker) => [
      protocol(`${marker('protocol')}; printf '%s\\n' ${quote(evidence())}; exit 1`),
      { command: marker('all'), stages: 'all' },
    ],
  });
  addProperties(f.fx.repo);
  const out = await f.check(failureIds);
  expect.soft(out.code, output(out)).toBe(0);
  expect(f.events()).toEqual([`protocol:${f.base}`, `all:${f.base}`]);
}, TIMEOUT);

it('PIP-036/S7 A nonzero protocol result moves a tests-lane ticket to the implementer', async () => {
  const f = failingProtocolStage({ lane: 'tests' });
  put(f.fx.repo, 'tests/CNV-001-protocol.test.ts', '// regression test\n');
  const out = await f.advance(failureIds);
  expect.soft(out.code, output(out)).toBe(0);
  expect.soft(checked(out)).toMatchObject({ next: 'implementer' });
  expect(f.fx.ticket(f.ticket)?.history.at(-1)).toMatchObject({ role: 'tester', lane: 'full', expectedModelFailures: failureIds });
}, TIMEOUT);

const refusedEvidence = [
  ['unchanged name line', evidence([{ ...failures[0], added: false }, failures[1]]), 1],
  ['out-of-scope citation', evidence([{ ...failures[0], cites: ['SET-001/S1'] }, failures[1]]), 1],
  ['nonexistent citation', evidence([{ ...failures[0], cites: ['CNV-001/S999'] }, failures[1]]), 1],
  ['no evidence', 'a tool error prevented the protocol check', 1],
  ['malformed evidence', 'SPEC_MODEL_FAILURES {', 1],
  ['repeated evidence line', evidence() + '\n' + evidence(), 1],
  ['duplicate ID in evidence', evidence([...failures, failures[0]]), 1],
  ['exit other than 1', evidence(), 2],
] as const;

it.each(refusedEvidence)('PIP-036/S8 Refuses %s', async (_name, text, exit) => {
  const f = failingProtocolStage();
  put(f.fx.repo, 'protocol-fixture.sh', `printf '%s\\n' ${quote(text)}\nexit ${exit}\n`);
  const out = await f.check(failureIds);
  expect.soft(out.code, output(out)).toBe(1);
  expect.soft(checked(out).problems).toContainEqual(expect.stringContaining(`${f.command} fails (exit ${exit})`));
  const advanced = await f.advance(failureIds);
  expect.soft(advanced.code, output(advanced)).toBe(1);
  expect.soft(checked(advanced).problems).toContainEqual(expect.stringContaining(f.command));
  expect(f.fx.ticket(f.ticket)?.history).not.toContainEqual(expect.objectContaining({ role: 'tester', result: 'done' }));
}, TIMEOUT);

it('PIP-036/S8 An unresolved merge base refuses selection without starting the command', async () => {
  const f = failingProtocolStage();
  const orphan = gitOk(f.fx, 'commit-tree', 'main^{tree}', '-m', 'Unrelated base');
  gitOk(f.fx, 'branch', '-f', 'main', orphan);
  const out = await f.check(failureIds);
  expect.soft(out.code, output(out)).toBe(1);
  expect.soft(checked(out).problems).toEqual([`${f.command} cannot select protocol changes: no usable base or diff`]);
  expect(f.events()).toEqual([]);
}, TIMEOUT);

it.each(['missing', 'duplicate', 'extra', 'omitted', 'empty', 'passing', 'skipped'] as const)(
  'PIP-036/S9 Refuses a %s failure list',
  async (mode) => {
    const f = failingProtocolStage();
    const lists = {
      missing: [invariantId], duplicate: [...failureIds, invariantId],
      extra: [...failureIds, 'models/workspace/turns.qnt#invariant/inv_extra'],
      omitted: undefined, empty: [], passing: failureIds, skipped: failureIds,
    };
    if (mode === 'passing') put(f.fx.repo, 'protocol-fixture.sh', `printf '%s\\n' ${quote(evidence())}\nexit 0\n`);
    if (mode === 'skipped') gitOk(f.fx, 'restore', 'models/workspace/turns.qnt', 'models/workspace/turns.gate.json');
    const out = await f.check(lists[mode]);
    expect.soft(out.code, output(out)).toBe(1);
    expect.soft(checked(out).problems).toContain(mismatch);
    expect(f.events()).toEqual(mode === 'skipped' ? [] : [`protocol:${f.base}`]);
  }, TIMEOUT,
);

it.each(['implementer', 'build', 'later tester', 'blocked tester'] as const)(
  'PIP-036/S9 Earlier expected failures cannot waive a %s check',
  async (kind) => {
    const f = failingProtocolStage({
      role: kind === 'implementer' || kind === 'build' ? 'implementer' : 'tester',
      ...(kind === 'build' ? { lane: 'build' } : {}),
      afterImplementer: kind === 'later tester',
    });
    const blocked = kind === 'blocked tester';
    const carrying = await f.check(failureIds, blocked);
    expect.soft(carrying.code, output(carrying)).toBe(1);
    expect.soft(checked(carrying).problems).toContain(ineligible);
    expect(f.events()).toEqual([]);
    if (!blocked) {
      const strict = await f.check();
      expect.soft(strict.code, output(strict)).toBe(1);
      expect.soft(checked(strict).problems).toContainEqual(expect.stringContaining(`${f.command} fails (exit 1)`));
      expect(f.events()).toEqual([`protocol:${f.base}`]);
    }
  }, TIMEOUT,
);

it('PIP-036/S9 Does not cache an accepted nonzero result as a success', async () => {
  const f = failingProtocolStage();
  const accepted = await f.check(failureIds);
  expect.soft(accepted.code, output(accepted)).toBe(0);
  const strict = await f.check();
  expect.soft(strict.code, output(strict)).toBe(1);
  expect.soft(checked(strict).problems).toContain(mismatch);
  expect(f.events()).toEqual([`protocol:${f.base}`, `protocol:${f.base}`]);
}, TIMEOUT);

it.each(['untracked runner', 'tracked package file', 'renamed control file'] as const)(
  'PIP-036/S13 Blocks the exception for a %s change',
  async (change) => {
    const f = failingProtocolStage();
    if (change === 'untracked runner') put(f.fx.repo, 'models/run.ts', '// changed control file\n');
    if (change === 'tracked package file') appendFileSync(join(f.fx.repo, 'package.json'), '\n');
    if (change === 'renamed control file') {
      // Lean on Git for both sides of the comparison. The destination itself is not a control file.
      gitOk(f.fx, 'mv', 'package.json', 'moved-package.json');
    }
    const out = await f.check(failureIds);
    expect.soft(out.code, output(out)).toBe(1);
    expect.soft(checked(out).problems).toContainEqual(expect.stringContaining(`${f.command} fails (exit 1)`));
    const advanced = await f.advance(failureIds);
    expect.soft(advanced.code, output(advanced)).toBe(1);
    expect.soft(checked(advanced).problems).toContainEqual(expect.stringContaining(f.command));
    expect(f.fx.ticket(f.ticket)?.history).not.toContainEqual(expect.objectContaining({ role: 'tester', result: 'done' }));
  }, TIMEOUT,
);

it.each([false, true])('PIP-036/S14 Checks both commands in order, duplicate ID = %s', async (duplicate) => {
  const f = protocolStage({
    checks(marker) {
      return [failures[0], duplicate ? failures[0] : failures[1]].map((row, i) =>
        protocol(`${marker(`protocol-${i}`)}; printf '%s\\n' ${quote(evidence([row]))}; exit 1`));
    },
  });
  addProperties(f.fx.repo);
  const out = await f.check(duplicate ? [invariantId] : failureIds);
  expect.soft(out.code, output(out)).toBe(duplicate ? 1 : 0);
  if (duplicate) expect.soft(checked(out).problems).toContain(mismatch);
  expect(f.events()).toEqual([`protocol-0:${f.base}`, `protocol-1:${f.base}`]);
}, TIMEOUT);

it.each([
  ['protocol', protocol('run-protocols', ['locks/**']), true],
  ['all', { command: 'run-all', stages: 'all' }, true],
  ['omitted', { command: 'run-protocols', stages: 'protocol' }, false],
  ['empty list', protocol('run-protocols', []), false],
  ['non-list', { ...protocol('run-protocols'), protocolGlobs: 'locks/**' }, false],
  ['empty glob', protocol('run-protocols', ['']), false],
  ['out-of-project glob', protocol('run-protocols', ['../locks/**']), false],
  ['all with globs', { ...protocol('run-all'), stages: 'all' }, false],
] as const)('PIP-036/S11 Lints a config with %s', async (_kind, command, valid) => {
  const fx = gitFixture('protocol-config', { setup(dir) { config(dir, (cfg) => { cfg.checkCommands = [command]; }); } });
  const out = await fx.spec('', 'lint', '--format', 'json');
  expect(out.code, output(out)).toBe(valid ? 0 : 1);
  if (!valid) {
    const { findings } = JSON.parse(out.stdout) as { findings: { rule: string; message: string }[] };
    expect(findings.filter(({ rule, message }) => rule === 'L001' && message.includes('protocolGlobs'))).not.toEqual([]);
  }
}, TIMEOUT);

it.each(['src/io/test-run-turn.ts', 'models/workspace/turns.gate.json', 'archive only'] as const)(
  'PIP-036/S6 Selects the project model command for %s',
  async (change) => {
    const repositoryConfig = JSON.parse(readFileSync(new URL('../../spec/config.json', import.meta.url), 'utf8')) as {
      checkCommands: { command: string }[];
    };
    const f = protocolStage({
      checks: () => repositoryConfig.checkCommands.filter((entry) => typeof entry === 'object' && entry.command.includes(' models ')),
      setup(dir) {
        const path = join(dir, 'package.json');
        const pkg = JSON.parse(readFileSync(path, 'utf8')) as { scripts: Record<string, string> };
        pkg.scripts.models = 'node protocol-args.cjs';
        put(dir, 'package.json', JSON.stringify(pkg));
        put(dir, 'protocol-args.cjs', "require('node:fs').appendFileSync('.git/model-args', JSON.stringify(process.argv.slice(2)) + '\\n');\n");
      },
    });
    if (change === 'archive only') {
      put(f.fx.repo, 'models/pipeline/stage_order.faults.ts', 'export {};\n');
      put(f.fx.repo, 'models/completeness/exports.ts', 'export {};\n');
    } else {
      put(f.fx.repo, change, change.endsWith('.ts')
        ? 'export function turn() { throw new Error("SPEC-STUB PROP-205"); }\n'
        : '{}\n');
    }
    const out = await f.check();
    expect.soft(out.code, output(out)).toBe(0);
    const path = join(f.fx.repo, '.git/model-args');
    const calls = existsSync(path) ? readFileSync(path, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line) as string[]) : [];
    expect(calls).toEqual(change === 'archive only' ? [] : [['--guard', f.base, '--protocols']]);
  }, TIMEOUT,
);

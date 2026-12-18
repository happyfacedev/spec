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
] as const)('PIP-036/S5 Protocol checks follow the changed paths and the stage (%s)', async (_label, path, selected) => {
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
  'PIP-036/S5 Protocol checks follow the changed paths and the stage (%s on advance)',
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
  'PIP-036/S5 Protocol checks follow the changed paths and the stage (done %s)',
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

it('PIP-036/S5 Protocol checks follow the changed paths and the stage (base configuration)', async () => {
  for (const role of ['tester', 'implementer'] as const) {
    for (const ticketProtocolConfigEdit of ['narrows globs', 'expands globs', 'replaces command'] as const) {
      const f = protocolStage({ role, checks: (marker) => [
        marker('legacy'), protocol(marker('base'), globs), { command: marker('all'), stages: 'all' },
      ] });
      config(f.fx.repo, (cfg) => {
        const check = (cfg.checkCommands as [string, ReturnType<typeof protocol>])[1];
        if (ticketProtocolConfigEdit === 'narrows globs') check.protocolGlobs = ['outside/**'];
        if (ticketProtocolConfigEdit === 'expands globs') check.protocolGlobs.push('outside/**');
        if (ticketProtocolConfigEdit === 'replaces command') check.command = 'exit 44';
      });
      const path = ticketProtocolConfigEdit === 'expands globs' ? 'outside/changed' : 'locks/changed';
      put(f.fx.repo, path, 'changed\n');
      commit(f.fx, 'Record the ticket config and protocol input before the stage');
      const out = await f.check();
      const label = `${role} when ticket ${ticketProtocolConfigEdit}`;
      expect.soft(out.code, `${label}: ${output(out)}`).toBe(0);
      expect.soft(f.events().map((event) => event.replace(/^legacy:.*$/, 'legacy')), label).toEqual([
        'legacy', ...(ticketProtocolConfigEdit === 'expands globs' ? [] : [`base:${f.base}`]), `all:${f.base}`,
      ]);
    }
  }
}, TIMEOUT);

it('PIP-036/S5 Protocol checks follow the changed paths and the stage (separate protocol entries)', async () => {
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

it('PIP-036/S8 The tester cannot waive an unrelated or unverifiable failure (no merge base)', async () => {
  const f = failingProtocolStage();
  // Keep the valid committed config at the new base tip, but give it no parents.
  const orphan = gitOk(f.fx, 'commit-tree', 'main^{tree}', '-m', 'Unrelated base');
  gitOk(f.fx, 'branch', '-f', 'main', orphan);
  const problem = `${f.command} cannot select protocol changes: no usable base or diff`;
  const out = await f.check(failureIds);
  expect.soft(out.code, output(out)).toBe(1);
  expect.soft(checked(out)).toMatchObject({ ok: false, problems: [problem] });
  expect.soft(f.events()).toEqual([]);

  const advanced = await f.advance(failureIds);
  expect.soft(advanced.code, output(advanced)).toBe(1);
  expect.soft(checked(advanced).problems).toContain(problem);
  expect.soft(f.fx.ticket(f.ticket)?.history).not.toContainEqual(expect.objectContaining({ role: 'tester', result: 'done' }));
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

const completeness = 'models/completeness/exports.ts';
const nestedCompleteness = 'models/completeness/nested/check.ts';
const outsideCompleteness = 'tests/outside-completeness.ts';
const transitiveImport = 'src/io/model-impact.ts';

it.each([
  ['untracked runner', (f) => { put(f.repo, 'models/run.ts', '// changed control file\n'); }],
  ['tracked package file', (f) => { appendFileSync(join(f.repo, 'package.json'), '\n'); }],
  ['renamed control file', (f) => gitOk(f, 'mv', 'package.json', 'moved-package.json')],
  ['tracked completeness file', (f) => { appendFileSync(join(f.repo, completeness), '\n'); }],
  ['untracked completeness file', (f) => { put(f.repo, 'models/completeness/untracked.ts', 'export {};\n'); }],
  ['deleted nested completeness file', (f) => { rmSync(join(f.repo, nestedCompleteness)); }],
  ['rename into completeness', (f) => gitOk(f, 'mv', outsideCompleteness, 'models/completeness/moved.ts')],
  ['rename out of completeness', (f) => gitOk(f, 'mv', completeness, 'tests/moved-exports.ts')],
  ['transitive import', (f) => { appendFileSync(join(f.repo, transitiveImport), '\n'); }],
] satisfies [string, (f: ReturnType<typeof gitFixture>) => void][])(
  'PIP-036/S13 Editing the check removes eligibility for the tester exception (%s)',
  async (_change, edit) => {
    const command = 'sh protocol-fixture.sh';
    const f = protocolStage({ checks: () => [protocol(command)], setup(dir) {
      put(dir, 'protocol-fixture.sh', `printf '%s\\n' ${quote(evidence())}\nexit 1\n`);
      for (const path of [completeness, nestedCompleteness, transitiveImport, outsideCompleteness]) {
        put(dir, path, 'export {};\n');
      }
    } });
    addProperties(f.fx.repo);
    edit(f.fx);
    const out = await f.check(failureIds);
    expect.soft(out.code, output(out)).toBe(1);
    expect.soft(checked(out).problems).toContainEqual(expect.stringContaining(`${command} fails (exit 1)`));
    const advanced = await f.advance(failureIds);
    expect.soft(advanced.code, output(advanced)).toBe(1);
    expect.soft(checked(advanced).problems).toContainEqual(expect.stringContaining(`${command} fails (exit 1)`));
    expect(f.fx.ticket(f.ticket)?.history).not.toContainEqual(expect.objectContaining({ role: 'tester', result: 'done' }));
  }, TIMEOUT,
);

it.each([
  ['tester', 'check'],
  ['tester', 'advance'],
  ['implementer', 'check'],
  ['implementer', 'advance'],
] as const)('PIP-036/S20 The base fixes the stage check commands and their order (%s %s)', async (role, operation) => {
  for (const baseHasProtocol of [true, false]) {
    for (const edit of ['remove protocol', 'reorder protocol', 'replace string', 'remove string',
      'replace all-stage', 'remove all-stage', 'add protocol'] as const) {
      if (baseHasProtocol ? edit === 'add protocol' : edit === 'remove protocol' || edit === 'reorder protocol') continue;
      let ticketOnlyCommand = '';
      let baseCommands: unknown[] = [];
      const f = protocolStage({ role, checks(marker) {
        ticketOnlyCommand = marker('ticket-only');
        baseCommands = [marker('string'), ...(baseHasProtocol ? [protocol(marker('protocol'), globs)] : []),
          { command: marker('all'), stages: 'all' }];
        return [marker('old-base')];
      } });
      gitOk(f.fx, 'switch', 'main');
      config(f.fx.repo, (cfg) => { cfg.checkCommands = baseCommands; });
      commit(f.fx, 'Update check commands at the base branch tip');
      gitOk(f.fx, 'switch', 'ticket/' + f.ticket);
      config(f.fx.repo, (cfg) => {
        const entries = [...baseCommands];
        cfg.checkCommands = entries;
        const allIndex = entries.length - 1;
        if (edit === 'remove protocol') entries.splice(1, 1);
        if (edit === 'reorder protocol') entries.push(...entries.splice(1, 1));
        if (edit === 'replace string') entries[0] = ticketOnlyCommand;
        if (edit === 'remove string') entries.shift();
        if (edit === 'replace all-stage') entries[allIndex] = { command: ticketOnlyCommand, stages: 'all' };
        if (edit === 'remove all-stage') entries.pop();
        if (edit === 'add protocol') entries.splice(1, 0, protocol(ticketOnlyCommand, globs));
      });
      put(f.fx.repo, 'locks/state', 'changed\n');
      commit(f.fx, 'Record the ticket check configuration');
      const out = await f[operation]();
      const label = `${baseHasProtocol ? 'base with protocol' : 'base without protocol'}, ${edit}`;
      expect.soft(out.code, `${label}: ${output(out)}`).toBe(0);
      expect.soft(f.events().map((event) => event.split(':')[0]), label).toEqual(
        baseHasProtocol ? ['string', 'protocol', 'all'] : ['string', 'all'],
      );
    }
  }
}, TIMEOUT);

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

const intentConfig = { command: 'run-intent', stages: 'intent' };
it.each([
  ['valid', { ...intentConfig, protocolGlobs: ['locks/**'] }, true],
  ['omitted', intentConfig, false],
  ['empty list', { ...intentConfig, protocolGlobs: [] }, false],
  ['non-list', { ...intentConfig, protocolGlobs: 'locks/**' }, false],
  ['empty glob', { ...intentConfig, protocolGlobs: [''] }, false],
  ['out-of-project glob', { ...intentConfig, protocolGlobs: ['../locks/**'] }, false],
] as const)('PIP-036/R4 Intent entries require valid project-relative globs (%s)', async (_kind, command, valid) => {
  const fx = gitFixture('intent-config', { setup(dir) { config(dir, (cfg) => { cfg.checkCommands = [command]; }); } });
  const out = await fx.spec('', 'lint', '--format', 'json');
  const { findings } = JSON.parse(out.stdout) as { findings: { rule: string; message: string }[] };
  expect.soft(out.code, output(out)).toBe(valid ? 0 : 1);
  if (!valid) expect(findings.some(({ rule, message }) => rule === 'L001' && message.includes('protocolGlobs'))).toBe(true);
}, TIMEOUT);

it.each(['src/io/test-run-turn.ts', 'models/workspace/turns.gate.json', completeness, 'models/pipeline/stage_order.faults.ts'] as const)(
  'PIP-036/S6 The automatic model command checks three protocol manifests (%s)',
  async (change) => {
    const repositoryConfig = JSON.parse(readFileSync(new URL('../../spec/config.json', import.meta.url), 'utf8')) as {
      checkCommands: (string | { command: string; stages: string })[];
    };
    const f = protocolStage({
      checks: () => repositoryConfig.checkCommands.filter((entry) => typeof entry === 'object' && entry.stages === 'protocol'),
      setup(dir) {
        const path = join(dir, 'package.json');
        const pkg = JSON.parse(readFileSync(path, 'utf8')) as { scripts: Record<string, string> };
        pkg.scripts.models = 'node protocol-args.cjs';
        put(dir, 'package.json', JSON.stringify(pkg));
        put(dir, 'protocol-args.cjs', "require('node:fs').appendFileSync('.git/model-args', JSON.stringify(process.argv.slice(2)) + '\\n');\n");
      },
    });
    put(f.fx.repo, change, change.endsWith('.ts') ? 'export {};\n' : '{}\n');
    commit(f.fx, 'Record the input change before the tester stage');
    const out = await f.check();
    expect.soft(out.code, output(out)).toBe(0);
    const path = join(f.fx.repo, '.git/model-args');
    const calls = existsSync(path) ? readFileSync(path, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line) as string[]) : [];
    expect(calls).toEqual(change === 'models/pipeline/stage_order.faults.ts' ? [] : [['--guard', f.base, '--protocols']]);
  }, TIMEOUT,
);

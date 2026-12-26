// PIP-014/R9: a scenario or rule the branch moved with `spec split` is removed under its old ID and
// added under its new one, in the later briefs and in the checks of the stage that writes the tests.
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { approveSpecReview, gitFixture, report, tempDir, validSpecWriterChecklist, validTesterMutations } from '../helpers';
import { ticketText } from './build-lane-fixture';

const ID = 'PROP-215';
const MOVED = 'SET-003/S1 Enable without a key';
const cleanups: (() => void)[] = [];
afterAll(() => { for (const cleanup of cleanups) cleanup(); });

/** A proposal whose approved spec stage moved SET-001/S3 to SET-003/S1, with R1 when `more`, and a scenario the branch had just added. */
async function split(prefix: string, lane: 'build' | null, more = false) {
  const scratch = tempDir(`${prefix}-scratch-`);
  // The runner reports the stage tree once the build has written code, else the tree without it.
  writeFileSync(join(scratch, 'run.sh'), 'if grep -q "// built" src/app.ts; then cp "$1/built.json" "$2"; else cp "$1/before.json" "$2"; fi\n');
  const fx = gitFixture(prefix, {
    setup: (dir) => {
      const config = join(dir, 'spec/config.json');
      const value = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
      value.testCommand = `sh '${join(scratch, 'run.sh')}' '${scratch}' "{report}"`;
      writeFileSync(config, `${JSON.stringify(value, null, 2)}\n`);
      writeFileSync(join(dir, 'tickets', `${ID}.md`), ticketText(ID, lane).replace(/^touches: .*$/m, 'touches: [SET-001]'));
    },
  });
  cleanups.push(() => { fx.cleanup(); rmSync(scratch, { recursive: true, force: true }); });
  const ok = async (stdin: string, ...argv: string[]) => {
    const out = await fx.spec(stdin, ...argv);
    expect(out.code, out.stdout + out.stderr).toBe(0);
    return out.stdout;
  };
  await ok('', 'ticket', 'start', ID, 'spec-writer');
  if (more) {
    const file = join(fx.repo, 'spec/modules/settings/features/SET-001-enable-providers.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace('\n## Rules\n', '\n### S4: Enable twice\nGiven settings.ApiKey exists for "gpt"\nWhen the user enables "gpt" twice\nThen providers.ProviderConfig lists "gpt" once (R1)\n\n## Rules\n'));
  }
  await ok('', 'split', 'SET-001', 'SET-001/S3', ...(more ? ['SET-001/S4', 'SET-001/R1'] : []), '--into', 'Refuse a missing key');
  await ok(report(`role: spec-writer\nticket: ${ID}\nresult: done\nsummary: Split\nchanged: [SET-003]\n${validSpecWriterChecklist('SET-001/S1')}`), 'ticket', 'advance', ID);
  expect(await approveSpecReview(fx, ID)).toMatchObject({ problems: [] });
  const results = (name: string, moved: 'passed' | 'failed' | null) => {
    const names = ['SET-001/S1 Enable', 'SET-001/S2 Disable stops new messages to it'].map((title) => ({ title, status: 'passed' }));
    const own = moved === null ? [] : [{ title: MOVED, status: moved, ...(moved === 'failed' ? { failureDetails: [{ name: 'AssertionError' }], failureMessages: ['AssertionError: expected 1 to be 2'] } : {}) }];
    writeFileSync(join(scratch, name), JSON.stringify({ testResults: [{ assertionResults: [...names, ...own] }] }));
  };
  const check = async (role: string, fields: string, fresh = false) => {
    const out = await fx.spec(report(`role: ${role}\nticket: ${ID}\nresult: done\nsummary: Renamed the test\n${fields}`), 'check-report', role, ID, ...(fresh ? ['--fresh'] : []), '--format', 'json');
    expect(out.code, out.stderr).not.toBe(2);
    return JSON.parse(out.stdout) as { ok: boolean; problems: string[] };
  };
  return { fx, ok, results, check };
}

describe('PIP-014/R9 a unit the branch moved', () => {
  it('PIP-014/S16 A moved scenario is listed as removed, under its new ID as added', async () => {
    const { ok } = await split('moved-brief', null, true);
    const removed = {
      tester: 'Delete their tests: a test must name a scenario the spec has.',
      implementer: 'Remove the behaviour they described, unless another scenario still needs it.',
      reviewer: 'Check that their tests are gone and that no other scenario depended on them.',
    };
    for (const [role, line] of Object.entries(removed)) {
      const group = /## New in the spec\n([\s\S]*?)(?=\n## |$)/.exec(await ok('', 'brief', role, ID))?.[1] ?? '';
      const listed = group.split('\n').filter((l) => l.startsWith('- '));
      expect(listed.map((l) => `${l.split(' ')[1]} ${/\((\w+)\)$/.exec(l)?.[1]}`), role).toEqual(['SET-003/R1 added', 'SET-003/S1 added', 'SET-003/S2 added']);
      expect(group.trimEnd().endsWith(`Removed from the spec: SET-001/S3. ${line}`), group).toBe(true);
    }
  }, 120_000);

  it.each([['tester', null], ['implementer', 'build']] as const)('PIP-019/S8 A moved scenario needs no mutation and no test under its old ID (%s)', async (role, lane) => {
    const { fx, ok, results, check } = await split(`moved-${role}`, lane);
    await ok('', 'ticket', 'start', ID, role);
    const tests = join(fx.repo, 'tests/SET-001.test.ts');
    writeFileSync(tests, readFileSync(tests, 'utf8').replace('SET-001/S3', 'SET-003/S1'));
    if (role === 'implementer') appendFileSync(join(fx.repo, 'src/app.ts'), '// built\n');
    results('before.json', 'failed');
    results('built.json', 'passed');

    expect(await check(role, validTesterMutations('SET-003/S1'))).toMatchObject({ ok: true, problems: [] });
    expect((await check(role, '')).problems).toEqual([
      'the report names no wrong implementation for SET-003/S1; add { scenario: SET-003/S1, wrong: "<a plausible wrong implementation its test fails against>" } under mutations',
    ]);
    results('before.json', null);
    results('built.json', null);
    const { problems } = await check(role, validTesterMutations('SET-003/S1'), true);
    expect(problems).toContain('no test covers SET-003/S1; name it "SET-003/S1 <scenario title>"');
    expect(problems.join('\n')).not.toContain('SET-001/S3');
  }, 120_000);
});

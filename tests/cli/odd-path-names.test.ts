// PIP-004/S3, PIP-005/S2 and S3: every path list spec reads from git survives a name with a quote, a tab, a newline or a
// space. Path lists are read NUL-delimited; a unified diff cannot be, so its quoted headers are decoded.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { matchesGlob } from '../../src/core/glob';
import { parseUnifiedDiff } from '../../src/core/stubs';
import { gitFixture, report, validTesterMutations } from '../helpers';

type Fx = ReturnType<typeof gitFixture>;
const open: Fx[] = [];
afterEach(() => {
  for (const fx of open.splice(0)) fx.cleanup();
});

const TRACKED = ['src/we"ird.ts', 'src/ta\tb.ts', 'src/nl\nx.ts', 'src/sp ace.ts', 'src/back\\slash.ts'];
const UNTRACKED = 'src/new"q\t\nz.ts';

/** PROP-201 in `role`, with the odd-named code files tracked, each changed and one more added. */
function fixture(role: string): Fx {
  const fx = gitFixture('spec-odd-paths', {
    setup: (dir) => {
      const file = join(dir, 'tickets/PROP-201.md');
      writeFileSync(file, readFileSync(file, 'utf8').replace(/^status: .*$/m, 'status: in_progress').replace(/^stage: .*$/m, `stage: ${role}`));
      for (const path of TRACKED) writeFileSync(join(dir, path), 'export const a = 1;\n');
    },
  });
  open.push(fx);
  for (const path of TRACKED) appendFileSync(join(fx.repo, path), 'export const b = 2;\n');
  writeFileSync(join(fx.repo, UNTRACKED), 'export const c = 3;\n');
  return fx;
}

const check = async (fx: Fx, role: string, fields: string) => {
  const out = await fx.spec(report(`role: ${role}\nticket: PROP-201\nresult: done\nsummary: x\n${fields}`), 'check-report', role, 'PROP-201', '--format', 'json');
  expect(out.stderr).not.toContain('internal error');
  return (JSON.parse(out.stdout) as { problems: string[] }).problems;
};

describe('a changed file whose name git quotes', () => {
  it('PIP-005/S7 The reviewer edits no files: every changed path is named as it is', async () => {
    const problems = await check(fixture('reviewer'), 'reviewer', 'verdict: approve');
    const listed = [...TRACKED, UNTRACKED].sort().join(', ');
    expect(problems).toContain(`the reviewer edits no files; revert ${listed}`);
  }, 60_000);

  it('PIP-006/S12 The tester changes code without the marker: each hunk is read under its own name', async () => {
    const problems = await check(fixture('tester'), 'tester', `changed: [PRV-001/S4]\n${validTesterMutations('PRV-001/S4')}`);
    for (const path of [...TRACKED, UNTRACKED]) {
      expect(problems.filter((p) => p.startsWith(`${path} changes code without the SPEC-STUB marker`)), path).toHaveLength(1);
    }
    expect(problems.filter((p) => p.startsWith('the tester changes test files only'))).toEqual([]);
  }, 120_000);
});

describe('a diff header that git quotes', () => {
  const hunk = '@@ -1,0 +2 @@\n+x';
  const diff = (header: string) => `diff --git a/x b/x\n--- a/x\n${header}\n${hunk}\n`;

  it('PIP-006/S12 is read back to the file name', () => {
    expect(parseUnifiedDiff(diff('+++ b/plain.ts'))[0]?.path).toBe('plain.ts');
    expect(parseUnifiedDiff(diff('+++ b/sp ace.ts\t'))[0]?.path).toBe('sp ace.ts');
    expect(parseUnifiedDiff(diff('+++ "b/q\\"t\\tn\\nz\\\\.ts"'))[0]?.path).toBe('q"t\tn\nz\\.ts');
    expect(parseUnifiedDiff(diff('+++ "b/caf\\303\\251.ts"'))[0]?.path).toBe('café.ts');
    expect(parseUnifiedDiff(diff('+++ /dev/null'))).toEqual([]);
  });
});

describe('a path with a newline', () => {
  it('PIP-005/S7 is matched by a glob that ends in **', () => {
    expect(matchesGlob('src/nl\nx.ts', 'src/**')).toBe(true);
    expect(matchesGlob('tests/a\nb.test.ts', 'tests/**/*.test.ts')).toBe(true);
  });
});

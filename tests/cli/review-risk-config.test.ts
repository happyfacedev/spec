import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitFixture, LINT_BASE } from '../helpers';
import { safeJson } from './build-lane-fixture';
import { advance, commit, config, gitOk, put, selectionFixture, start, TIMEOUT } from './stage-selection-fixture';

const RISK = ['src/gate/**', 'src/cli/next.ts'];
const WARNING = {
  rule: 'L041', severity: 'warning', file: 'config.json', line: 1, id: null,
  message: 'reviewRiskGlobs is empty; no path matches the final-review risk list',
  fix: "list the project's gate and pipeline paths in reviewRiskGlobs",
};

async function lint(fx: ReturnType<typeof gitFixture>, ...flags: string[]) {
  const out = await fx.spec('', 'lint', '--format', 'json', ...flags);
  return { ...out, findings: safeJson<{ findings: { rule: string; message: string }[] }>(out.stdout)?.findings };
}

it('FMT-002/S31 Final review path patterns are an optional shared setting', async () => {
  const fx = gitFixture('review-risk-config', { fixture: LINT_BASE });
  for (const [label, value, valid] of [
    ['omitted', undefined, true], ['empty', [], true], ['present', RISK, true],
    ['string', 'src/gate/**', false], ['empty glob', [''], false], ['absolute', ['/src/**'], false],
    ['backslash', ['src\\gate/**'], false], ['dot', ['src/./gate/**'], false], ['parent', ['src/../gate/**'], false],
  ] as const) {
    config(fx.repo, (cfg) => { cfg.reviewRiskGlobs = value; });
    const result = await lint(fx);
    expect.soft(result.code, label).toBe(valid ? 0 : 1);
    const errors = result.findings?.filter(({ rule }) => rule === 'L001');
    if (valid) {
      expect.soft(errors, label).toEqual([]);
      expect.soft(result.findings?.filter(({ rule }) => rule === 'L041')).toEqual(label === 'present' ? [] : [WARNING]);
    } else {
      expect.soft(errors?.map(({ message }) => message).join('\n'), label).toContain('reviewRiskGlobs');
      expect.soft(result.findings?.filter(({ rule }) => rule === 'L041')).toEqual([]);
    }
  }
  const stage = selectionFixture({ select: false, configure(cfg) { cfg.reviewRiskGlobs = []; } });
  await start(stage, 'implementer');
  const base = join(stage.scratch, 'base');
  gitOk(stage.fx, 'worktree', 'add', '-q', base, 'main');
  config(base, (cfg) => { cfg.reviewRiskGlobs = RISK; cfg.codeGlobs = ['src/**']; });
  commit(stage.fx, 'The resolved base begins requiring gate review', base);
  put(stage.fx.repo, 'src/gate/check.ts', 'export const gate = true;\n');
  const out = await advance(stage);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  expect(out.stdout).toContain('next: reviewer');
}, TIMEOUT);

it('LNT-004/S33 An empty list of final-review risk paths warns', async () => {
  const fx = gitFixture('review-risk-warning', { fixture: LINT_BASE });
  const built = await fx.spec('', 'build');
  expect(built.code, built.stdout + built.stderr).toBe(0);
  for (const value of [undefined, []]) {
    config(fx.repo, (cfg) => { cfg.reviewRiskGlobs = value; });
    for (const flags of [[], ['--ci'], ['--files', 'spec/config.json']]) {
      const out = await lint(fx, ...flags);
      expect.soft(out.code, flags.join(' ') || 'unfiltered').toBe(0);
      expect.soft(out.findings?.filter(({ rule }) => rule === 'L041')).toEqual([WARNING]);
    }
    expect.soft((await lint(fx, '--files', 'spec/core/overview.md')).findings?.filter(({ rule }) => rule === 'L041')).toEqual([]);
  }
  for (const value of [RISK, 'invalid']) {
    config(fx.repo, (cfg) => { cfg.reviewRiskGlobs = value; });
    expect.soft((await lint(fx)).findings?.filter(({ rule }) => rule === 'L041')).toEqual([]);
  }
}, TIMEOUT);

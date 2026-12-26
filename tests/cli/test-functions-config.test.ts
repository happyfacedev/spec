import { expect, it } from 'vitest';
import { gitFixture, LINT_BASE } from '../helpers';
import { safeJson } from './build-lane-fixture';
import { config, TIMEOUT } from './stage-selection-fixture';

type Finding = { rule: string; severity: string; message: string };

it('FMT-002/S35 A project can name its own test functions', async () => {
  const fx = gitFixture('test-functions-config', { fixture: LINT_BASE });
  config(fx.repo, (cfg) => { cfg.reviewRiskGlobs = ['src/gate/**']; });
  // R22 also allows "_", "$" and a digit after the first character.
  for (const value of [undefined, [], ['testUi'], ['_test_ui', '$testUi2']]) {
    config(fx.repo, (cfg) => { cfg.testFunctions = value; });
    const out = await fx.spec('', 'lint');
    expect.soft(out.code, JSON.stringify(value) + out.stdout + out.stderr).toBe(0);
    expect.soft(out.stdout, JSON.stringify(value)).toBe('lint clean\n');
  }
  for (const value of [
    'testUi', ['testUi', ''], ['testUi', 'test ui'], ['testUi', 'support.testUi'], ['testUi', 5], ['testUi', '1testUi'],
  ]) {
    const label = JSON.stringify(value);
    config(fx.repo, (cfg) => { cfg.testFunctions = value; });
    const out = await fx.spec('', 'lint', '--format', 'json');
    expect.soft(out.code, label).toBe(1);
    const errors = safeJson<{ findings: Finding[] }>(out.stdout)?.findings.filter(({ rule }) => rule === 'L001') ?? [];
    expect.soft(errors.map(({ severity }) => severity), label).toContain('error');
    expect.soft(errors.map(({ message }) => message).join('\n'), label).toContain('testFunctions');
  }
}, TIMEOUT);

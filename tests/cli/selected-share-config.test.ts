import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseConfig } from '../../src/core/parse/tickets';
import { gitFixture } from '../helpers';
import { SHARED } from './config-set-helpers';
import { callsSince, file, FIRST, OTHER, scenarioFixture, seed } from './scenario-selection-fixture';
import { append, check, checkJson, config, passed, start, TIMEOUT } from './stage-selection-fixture';

it('FMT-002/S34 Set and validate the selected run\'s share limit', async () => {
  const fx = gitFixture('selected-share-config');
  const path = join(fx.repo, SHARED);
  const omitted = await fx.spec('', 'lint');
  expect(omitted.code, omitted.stdout + omitted.stderr).toBe(0);

  for (const share of [0.5, 1]) {
    config(fx.repo, (cfg) => { cfg.maxSelectedShare = share; });
    const accepted = await fx.spec('', 'lint');
    expect.soft(accepted.code, `${share}: ${accepted.stdout}${accepted.stderr}`).toBe(0);
  }

  for (const invalid of [0, -0.5, 1.01, '0.8', false, null]) {
    const label = `value ${JSON.stringify(invalid)}`;
    config(fx.repo, (cfg) => { cfg.maxSelectedShare = invalid; });
    const lint = await fx.spec('', 'lint', '--format', 'json');
    expect.soft(lint.code, label).toBe(1);
    const { findings } = JSON.parse(lint.stdout) as { findings: { rule: string; severity: string; message: string }[] };
    const error = findings.find(({ rule, severity }) => rule === 'L001' && severity === 'error');
    expect.soft(error?.message, label).toContain('maxSelectedShare');
    expect.soft(parseConfig('config.json', readFileSync(path, 'utf8')).config, label).toBeNull();
  }

  // The omitted key's effective limit is 0.8: a selection at that share runs, one just above it does not.
  for (const [selected, mode] of [[80000, 'scenario'], [80001, 'full']] as const) {
    const f = scenarioFixture();
    f.results('full', [], { files: [file(FIRST, f.rows, selected), file(OTHER, [passed('Unrelated')], 100000 - selected)] });
    await seed(f);
    await start(f, 'implementer');
    append(f.fx.repo, 'src/app.ts', '\n// Stage change.\n');
    const before = f.calls().length;
    const out = await check(f);
    expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
    callsSince(f, before, [mode]);
  }
}, TIMEOUT);

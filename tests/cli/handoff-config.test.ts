import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseConfig } from '../../src/core/parse/tickets';
import { gitFixture } from '../helpers';
import { readConfig, SHARED } from './config-set-helpers';
import { config, entry, gitOk, setTicket, withHistory } from './stage-selection-fixture';

it('FMT-002/S33 Set and validate the hand-off limit', async () => {
  for (const formatVersion of [2, 3]) {
    const fx = gitFixture('handoff-config', { setup(dir) {
      config(dir, (cfg) => { cfg.formatVersion = formatVersion; });
      setTicket(dir, 'PROP-201', (source) => withHistory(source, [
        entry('spec-writer'), entry('spec-review', { verdict: 'approve' }), entry('tester'),
      ]));
    } });
    gitOk(fx, 'switch', '-qc', 'ticket/PROP-201');
    const path = join(fx.repo, SHARED);
    const omitted = await fx.spec('', 'lint');
    expect(omitted.code, omitted.stdout + omitted.stderr).toBe(0);
    const brief = await fx.spec('', 'brief', 'implementer', 'PROP-201');
    expect(brief.code, brief.stderr).toBe(0);
    expect.soft(brief.stdout.includes('hand-off 1 of 4'), `format ${formatVersion} defaults to four hand-offs`).toBe(true);

    for (const limit of [1, 10]) {
      const set = await fx.spec('', 'config', 'set', 'maxHandoffs', String(limit));
      expect.soft(set.code, set.stderr.split('\n')[0]).toBe(0);
      expect.soft(readConfig(fx.repo).maxHandoffs).toBe(limit);
    }
    const before = readFileSync(path, 'utf8');
    const refused = await fx.spec('', 'config', 'set', 'maxHandoffs', '11');
    expect(refused.code, refused.stderr).toBe(2);
    expect.soft(refused.stderr.split('\n')[0]).toContain('config.json maxHandoffs:');
    expect(readFileSync(path, 'utf8')).toBe(before);

    for (const invalid of [0, 11, 1.5, '4', false, null]) {
      const label = `format ${formatVersion}, value ${JSON.stringify(invalid)}`;
      config(fx.repo, (cfg) => { cfg.maxHandoffs = invalid; });
      const lint = await fx.spec('', 'lint', '--format', 'json');
      expect.soft(lint.code, label).toBe(1);
      const { findings } = JSON.parse(lint.stdout) as { findings: { rule: string; severity: string; message: string }[] };
      const error = findings.find(({ rule, severity }) => rule === 'L001' && severity === 'error');
      expect.soft(error?.message, label).toContain('maxHandoffs');
      expect.soft(parseConfig('config.json', readFileSync(path, 'utf8')).config, label).toBeNull();
    }
  }
}, 60_000);

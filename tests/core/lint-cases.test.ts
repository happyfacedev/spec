// Every lint rule has a case under lint-cases/<rule>/: a one-change overlay on _base and the
// reviewed findings it must produce (expected.json, a file snapshot).
import { copyFileSync, cpSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { run } from '../../src/cli/run';
import { RULES, type Finding, type RuleId } from '../../src/core/findings';
import { toJson } from '../../src/core/graph';
import { lintSpec } from '../../src/core/lint';
import { parseSpec } from '../../src/core/parse/spec';
import { parseTickets } from '../../src/core/parse/tickets';
import type { SourceFile } from '../../src/core/source';
import { loadDir } from '../../src/io/fs';
import { tempDir } from '../tmp';

const DIR = join(import.meta.dirname, 'lint-cases');
const BASE = join(DIR, '_base');

/** Rules checked at the CLI level, where the harness's files live, and where their tests are. */
const PENDING: Partial<Record<string, string>> = {
  L024: 'CLI level: tests/cli/cli.test.ts',
  L028: 'CLI level: tests/cli/lint-scenarios.test.ts',
  L029: 'CLI level: tests/cli/delegation-config.test.ts',
  L030: 'CLI level: tests/cli/delegation-config.test.ts',
  L031: 'CLI level: tests/cli/delegation-config.test.ts',
  L032: 'CLI level: tests/cli/delegation-config.test.ts',
  L033: 'CLI level: tests/cli/lint-scenarios.test.ts',
  L034: 'CLI level: tests/cli/lint-scenarios.test.ts',
  L035: 'CLI level: tests/cli/lint-base.test.ts',
  L036: 'CLI level: tests/cli/lint-scenarios.test.ts',
  L037: 'CLI level: tests/cli/lint-unreadable-scenarios.test.ts',
  L039: 'CLI level: tests/cli/ticket-storage.test.ts',
  L041: 'CLI level: tests/cli/review-risk-config.test.ts',
  L042: 'CLI level: tests/cli/reserve.test.ts',
};

const CaseFile = z.strictObject({
  description: z.string(),
  ci: z.boolean().default(false),
  /** Paths to drop from the base, prefixed spec/ or tickets/. */
  remove: z.array(z.string()).default([]),
  budgets: z.record(z.string(), z.number()).default({}),
});

function overlay(base: SourceFile[], extra: SourceFile[], remove: string[]): SourceFile[] {
  const byPath = new Map(base.filter((f) => !remove.includes(f.path)).map((f) => [f.path, f]));
  for (const f of extra) byPath.set(f.path, f);
  return [...byPath.values()];
}

export function loadCase(dir: string | null) {
  const c = dir ? CaseFile.parse(JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8'))) : CaseFile.parse({ description: 'base' });
  const strip = (prefix: string) => c.remove.filter((r) => r.startsWith(prefix)).map((r) => r.slice(prefix.length));
  const spec = overlay(loadDir(join(BASE, 'spec')), dir ? loadDir(join(dir, 'spec')) : [], strip('spec/'));
  const tickets = overlay(loadDir(join(BASE, 'tickets'), BASE), dir ? loadDir(join(dir, 'tickets'), dir) : [], c.remove);
  return { c, findings: lintSpec(parseSpec(spec), { tickets: parseTickets(tickets), ci: c.ci, budgets: c.budgets }) };
}

async function loadCliConfigFindings(dir: string): Promise<Finding[]> {
  const cwd = tempDir('spec-lint-case-');
  cpSync(BASE, cwd, { recursive: true });
  copyFileSync(join(dir, 'spec/config.json'), join(cwd, 'spec/config.json'));
  const out = await run({ argv: ['lint', '--format', 'json', '--root', join(cwd, 'spec')], env: {}, cwd, scriptPath: undefined });
  expect(out.code, out.stdout + out.stderr).toBe(0);
  return (JSON.parse(out.stdout) as { findings: Finding[] }).findings;
}

describe('lint cases', () => {
  it('the base spec lints with no findings at all', () => {
    expect(loadCase(null).findings).toEqual([]);
  });

  for (const rule of Object.keys(RULES) as RuleId[]) {
    const dir = join(DIR, rule);
    const pending = PENDING[rule];
    if (pending) {
      it(`${rule} ${RULES[rule]} is covered at the ${pending}`, () => {
        expect(pending).toMatch(/tests\/cli\//);
      });
      continue;
    }
    it(rule === 'L002' ? 'LNT-006/S1 A feature file not named after its ID' : rule === 'L006' ? 'LNT-010/S1 Sections out of order; LNT-010/S2 empty section that may say None' : `${rule} ${RULES[rule]}`, async () => {
      expect(existsSync(join(dir, 'case.json')), `missing lint case for ${rule}`).toBe(true);
      // L040 reads the workspace config in the CLI lint command.
      const findings = rule === 'L040' ? await loadCliConfigFindings(dir) : loadCase(dir).findings;
      expect(findings.some((f) => f.rule === rule), `no ${rule} finding`).toBe(true);
      await expect(toJson(findings)).toMatchFileSnapshot(join(dir, 'expected.json'));
    });
  }

  it('LNT-010/S2 An empty section that may say None', () => {
    const { findings } = loadCase(join(DIR, 'L006'));
    expect(findings).toContainEqual({
      rule: 'L006',
      severity: 'error',
      file: 'modules/alpha/features/ALP-001-make-a-widget.md',
      line: 25,
      id: 'ALP-001',
      message: 'section "## Out of scope" is empty',
      fix: 'write None under it',
    });
  });
});

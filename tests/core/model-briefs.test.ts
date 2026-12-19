// PIP-036: the models a ticket touches, named in every role's brief with that role's instruction.
// Run on chat-mini: PROP-201 touches providers.ProviderId, PRV-001 and SET-001 (and not CNV-003, a neighbour).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type BriefInput, type ModelImpact, buildBrief, estimateTokens } from '../../src/core/brief';
import { readModelImpact } from '../../src/io/model-impact';
import { gitFixture, loadFixture } from '../helpers';
import { config, put } from '../cli/stage-selection-fixture';
import { tempDir } from '../tmp';

const fx = loadFixture();
const index: ModelImpact = {
  units: {
    'PRV-001': ['models/workspace/lock.qnt'],
    'PRV-001/S1': ['models/workspace/lock.qnt'],
    'PRV-001/S2': ['models/workspace/lock.qnt'],
    'SET-001': ['models/workspace/lock.qnt'],
    'CNV-003': ['models/order.invariants.ts'],
    'CNV-003/R2': ['models/order.invariants.ts'],
  },
  models: { 'models/workspace/lock.qnt': { gate: 'models/workspace/lock.gate.json' }, 'models/order.invariants.ts': {} },
};
const brief = (role: string, id: string, extra: Partial<BriefInput> = {}) => buildBrief({ ...fx, role, id, ...extra });
const groupsOf = (text: string) => text.split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3));
const group = (text: string, name: string) => new RegExp(`(?:^|\\n)## ${name}\\n([\\s\\S]*?)(?=\\n## |$)`).exec(text)?.[1] ?? '';
const LINE = '- models/workspace/lock.qnt (gate models/workspace/lock.gate.json): PRV-001/S1, S2; SET-001';

it('PIP-036/S26 A tester sends a manifest weakening back for approval', async () => {
  const manifest = 'models/workspace/scenarios.gate.json';
  const project = gitFixture('manifest-approval-brief', {
    setup(dir) {
      put(dir, 'models/workspace/scenarios.qnt', '// PRV-001/S1\nmodule scenarios {}\n');
      put(dir, manifest, '{}\n');
    },
  });
  const out = await project.spec('', 'brief', 'tester', 'PROP-201');
  expect(out.code, out.stdout + out.stderr).toBe(0);
  const models = group(out.stdout, 'Executable models');
  expect(models).toContain(`models/workspace/scenarios.qnt (gate ${manifest}): PRV-001/S1`);
  const guidance = models.split('\n').filter((line) => !line.startsWith('- ')).join(' ');
  expect.soft(guidance).toMatch(/intent(?:-only)? (?:check|guard)/i);
  expect.soft(guidance).toMatch(/(?:refus|reject|fail)\w*/i);
  expect.soft(guidance).toMatch(/unapproved weaken\w*|weaken\w*[^.]*without approval/i);
  expect.soft(guidance).toMatch(/(?:report|raise|send)\w*[^.]*blocker[^.]*spec-writer/i);
  expect.soft(guidance).toMatch(/(?:nam|identif)\w*[^.]*manifest[^.]*weaken\w*|(?:nam|identif)\w*[^.]*weaken\w*[^.]*manifest/i);
  const approvalOwner = [
    /spec-writer[\s,*`]+(?:who )?(?:owns?|grants?|handles?) (?:the |manifest )?approvals?\b/i,
    /spec-writer[\s,*`]+(?:(?:may|can|must) )?approves?\b|spec-writer[\s,*`]+for approval/i,
    /approval (?:belongs to|comes from|is (?:owned|granted|handled) by) (?:the )?[*`]*spec-writer/i,
  ];
  expect(approvalOwner.some((pattern) => pattern.test(guidance)), guidance).toBe(true);
});

describe('PIP-036 executable models in a brief', () => {
  it('PIP-036/S1 A ticket that touches a modelled feature is told which models to update, in the words of each role', async () => {
    const project = gitFixture('model-brief-roles', {
      setup(dir) {
        put(dir, 'models/workspace/lock.qnt', '// PRV-001/S1, S2 and SET-001\nmodule lock {}\n');
        put(dir, 'models/workspace/lock.gate.json', '{}\n');
        put(dir, 'models/order.invariants.ts', "export const invariants = [check('a', 'CNV-003/R2', () => true)];\n");
      },
    });
    const fullBriefs = new Map<string, string>();
    const lines = new Map<string, string>();
    for (const role of ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer']) {
      const out = await project.spec('', 'brief', role, 'PROP-201');
      expect(out.code, out.stdout + out.stderr).toBe(0);
      const text = out.stdout;
      fullBriefs.set(role, text);
      const groups = groupsOf(text);
      const position = groups.indexOf('Executable models');
      expect(groups.slice(position, position + 2), role).toEqual(['Executable models', 'Neighbours']);
      const models = group(text, 'Executable models');
      const [instruction = '', ...entries] = models.trimEnd().split('\n');
      expect(instruction, role).toMatch(/^These models cite features this ticket touches\./);
      expect(entries, role).toEqual([LINE]);
      lines.set(role, instruction);
    }

    const specWriter = lines.get('spec-writer');
    expect.soft(specWriter).toMatch(/spec-owned.*(?:model|intent)/i);
    expect.soft(specWriter).toMatch(/Quint.*definitions?/i);
    expect.soft(specWriter).toMatch(/\*\.invariants\.ts/);
    expect.soft(specWriter).toMatch(/predicates|invariants and witnesses/i);
    expect.soft(specWriter).toMatch(/report.*behaviour the models must follow/i);

    const tester = lines.get('tester');
    expect.soft(tester).toMatch(/test-owned.*inputs?/i);
    expect.soft(tester).toMatch(/gate manifests?/i);
    expect.soft(tester).toMatch(/witness fixtures?/i);
    expect.soft(tester).toMatch(/\brun\b.*(?:applicable|selected).*protocol/i);
    expect.soft(tester).toMatch(/verified.*expectedModelFailures/i);
    expect.soft(tester).not.toMatch(/in the Quint model/i);

    const implementer = lines.get('implementer');
    expect.soft(implementer).toMatch(/(?:code-owned.*tools|model tools.*owned as code)/i);
    expect.soft(implementer).toMatch(/\bpass\b.*(?:applicable|selected).*protocol/i);
    expect.soft(implementer).toMatch(/(?:mismatch|no longer matches)/i);
    expect.soft(implementer).toMatch(/(?:another role|spec-owned)/i);
    for (const [role, line] of [['tester', tester], ['implementer', implementer]]) {
      expect.soft(line, role).toContain('*.qnt');
      expect.soft(line, role).toContain('*.invariants.ts');
      expect.soft(line, role).toMatch(/blocker/i);
      expect.soft(line, role).toMatch(/nam(?:e|es|ing).*model file/i);
      expect.soft(line, role).toMatch(/cit(?:e|es|ing).*rule/i);
      expect.soft(line, role).toContain('spec ticket answer <TICKET> <Q> <text> --back spec-writer');
    }

    for (const role of ['spec-review', 'reviewer']) {
      expect(lines.get(role), role).toMatch(/check that the model change matches the spec change/i);
      expect(lines.get(role), role).toMatch(/read the guard's Review list.*npm run models -- --guard <base>/i);
      // R1, R2: the line gives the standalone diagnostic command, whole and in code quotes.
      expect(lines.get(role), role).toContain('`npm run models -- --guard <base>`');
      expect(lines.get(role), role).toMatch(/Review list: `npm run models -- --guard <base>`\.$/);
    }

    // A brief over its budget keeps the group whole: no step of PIP-013 touches it.
    for (const role of ['implementer', 'tester']) {
      const full = fullBriefs.get(role) ?? '';
      config(project.repo, (cfg) => { cfg.budgets = { [`brief.${role}`]: estimateTokens(full) - 400 }; });
      const out = await project.spec('', 'brief', role, 'PROP-201');
      expect(out.code, out.stdout + out.stderr).toBe(0);
      const cut = out.stdout;
      expect(cut.length, role).toBeLessThan(full.length);
      expect(group(cut, 'Executable models'), role).toBe(group(full, 'Executable models'));
    }
  });

  it('PIP-036/S1 gives each role its own line', () => {
    const lines = ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer']
      .map((role) => group(brief(role, 'PROP-201', { models: index }), 'Executable models').split('\n')[0]);
    // Each of the five roles reads a different line.
    expect(new Set(lines).size).toBe(5);
    expect(lines[2]).toContain('expectedModelFailures');
    expect(lines[0]).toContain('*.invariants.ts');
    expect(lines[3]).toContain('blocker');
    expect(lines[1]).toContain("guard's Review list");
    expect(lines[4]).toContain("guard's Review list");
    // R1, R2: both give the standalone diagnostic command for the Review list; the other roles do not.
    expect(lines[1]).toContain('`npm run models -- --guard <base>`');
    expect(lines[4]).toContain('`npm run models -- --guard <base>`');
    for (const i of [0, 2, 3]) expect(lines[i]).not.toContain('--guard');
  });

  it('PIP-036/S1 lists the models in file order, eight at most, with a gate part only when a model has one', () => {
    const many: ModelImpact = {
      units: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`PRV-001/S${i + 1}`, [`models/m${String.fromCharCode(106 - i)}.qnt`]])),
      models: {},
    };
    const lines = group(brief('spec-writer', 'PROP-201', { models: many }), 'Executable models').split('\n').slice(1).filter((l) => l !== '');
    expect(lines).toHaveLength(9);
    expect(lines[0]).toBe('- models/ma.qnt: PRV-001/S10');
    expect(lines[7]).toBe('- models/mh.qnt: PRV-001/S3');
    expect(lines[8]).toBe('- and 2 more: see models/_generated/impact.json');
  });

  it('PIP-036/S2 No index, no group', () => {
    const none = brief('spec-writer', 'PROP-201');
    expect(groupsOf(none)).not.toContain('Executable models');
    // A model that cites only a feature outside the ticket's scope adds nothing.
    const elsewhere: ModelImpact = { units: { 'CNV-003': ['models/order.invariants.ts'] }, models: {} };
    for (const role of ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer']) {
      expect(brief(role, 'PROP-201', { models: elsewhere })).toBe(brief(role, 'PROP-201'));
      expect(groupsOf(brief(role, 'PROP-201', { models: { units: {}, models: {} } }))).not.toContain('Executable models');
    }
    // A brief for a unit has no ticket, so it holds no such group, whatever the index lists.
    for (const role of ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer']) {
      expect(groupsOf(brief(role, 'PRV-001', { models: index }))).not.toContain('Executable models');
    }
  });

  it('PIP-036/S2 computes the index from the models and the spec of the project root, and ignores a report file that is stale or does not read', () => {
    const root = tempDir('model-index-');
    const put = (path: string, text: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    expect(readModelImpact(root)).toBeNull();
    put('spec/modules/providers/features/PRV-001-lock.md', '');
    put('spec/modules/settings/features/SET-001-settings.md', '');
    put('models/workspace/lock.qnt', '// PRV-001/S1, S2 and SET-001\nmodule lock {}\n');
    put('models/workspace/lock.gate.json', '{}');
    put('models/order.invariants.ts', "export const invariants = [check('a', 'CNV-003/R2', () => true)];\n");
    const computed = readModelImpact(root);
    expect(computed).toMatchObject({
      units: { 'PRV-001': ['models/workspace/lock.qnt'], 'PRV-001/S1': ['models/workspace/lock.qnt'], 'PRV-001/S2': ['models/workspace/lock.qnt'], 'SET-001': ['models/workspace/lock.qnt'] },
      models: { 'models/workspace/lock.qnt': { gate: 'models/workspace/lock.gate.json' } },
    });
    // CNV-003 has no feature file here, so the intent file cites nothing the spec has.
    expect(Object.keys(computed?.models ?? {})).toEqual(['models/workspace/lock.qnt']);
    // The local report is never read: a missing, unreadable or stale one changes nothing.
    for (const report of ['not json', '{"units": [], "models": {}}', JSON.stringify({ formatVersion: 1, ...index })]) {
      put('models/_generated/impact.json', report);
      expect(readModelImpact(root)).toEqual(computed);
    }
  });

  it('PIP-036/S1 a citation added to an invariants file is in the next brief, with nothing regenerated', () => {
    const root = tempDir('model-index-live-');
    const put = (path: string, text: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    put('spec/modules/providers/features/PRV-001-lock.md', '');
    put('models/order.invariants.ts', "export const invariants = [check('a', 'PRV-001/R1', () => true)];\n");
    const before = readModelImpact(root);
    const text = (models: ModelImpact | null) => group(brief('spec-writer', 'PROP-201', { models }), 'Executable models');
    expect(text(before)).toContain('- models/order.invariants.ts: PRV-001/R1');
    put('models/order.invariants.ts', "export const invariants = [check('a', 'PRV-001/R1', () => true)];\n// PRV-001/S2 is also checked here\n");
    expect(text(readModelImpact(root))).toContain('- models/order.invariants.ts: PRV-001/R1, S2');
  });
});

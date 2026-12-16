import { expect, it } from 'vitest';
import { baseWith } from '../helpers';
import { ALP, INV, append, backlinks, baseFile, citationProject } from './citation-fixture';

it('FMT-009/S1 A heading makes an invariant', async () => {
  const project = citationProject();

  expect(await project.showJson('INV-001')).toMatchObject({ type: 'invariant', line: 3 });
  const { spec } = baseWith();
  expect(spec.invariants.find((invariant) => invariant.id === 'INV-001')?.title).toBe('A widget always has a size');
});

it('FMT-009/S2 Group headings are only groups', async () => {
  const project = citationProject({
    [INV]: append(baseFile(INV), '## Security\n\n### INV-002: Sizes are never negative\nA size is zero or larger.'),
  });

  expect((await project.showJson('INV-002')).type).toBe('invariant');
});

it('FMT-009/S3 Applies to links the contracts it constrains', async () => {
  const files = { [INV]: append(baseFile(INV), 'Applies to: alpha.Widget.size') };
  const project = citationProject(files);

  expect(backlinks(await project.show('alpha.Widget.size'), 'Used by')).toContain('- INV-001 applies — A widget always has a size');
  const { spec } = baseWith(files);
  expect(spec.invariants.find((invariant) => invariant.id === 'INV-001')?.applies.map((ref) => ref.id)).toEqual(['alpha.Widget.size']);
});

it('FMT-009/S5 A Decisions line links the decisions behind it', async () => {
  const project = citationProject();

  expect(backlinks(await project.show('ADR-001'), 'Used by')).toContain('- INV-001 decisions — A widget always has a size');
  const { spec } = baseWith();
  expect(spec.invariants.find((invariant) => invariant.id === 'INV-001')?.decisions.map((ref) => ref.id)).toEqual(['ADR-001']);
});

it('FMT-009/S7 A step shows an invariant by citing it', async () => {
  const scenario = [
    '### S2: Size zero refused',
    'Given no widget exists',
    'When the user makes a widget of size 0',
    'Then no alpha.Widget is stored (INV-001)',
  ].join('\n');
  const files = { [ALP]: baseFile(ALP).replace('\n## Rules', `\n${scenario}\n\n## Rules`) };
  const project = citationProject(files);

  expect(backlinks(await project.show('INV-001'), 'Cited by')).toContain('- ALP-001/S2 — Size zero refused');
});

it('FMT-009/S9 Shown by says how an invariant no scenario shows is checked', async () => {
  const invariant = '### INV-002: The order benchmark passes\nShown by: the load benchmark in CI\nOrder handling stays within the load budget.';
  const files = { [INV]: append(baseFile(INV), invariant) };
  const project = citationProject(files);

  const { findings } = await project.lint();
  expect(findings.filter((finding) => finding.rule === 'L025' && finding.id === 'INV-002')).toEqual([]);
  const { spec } = baseWith(files);
  expect(spec.invariants.find((entry) => entry.id === 'INV-002')?.shownBy).toBe('the load benchmark in CI');
});

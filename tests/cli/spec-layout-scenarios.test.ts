import { expect, it } from 'vitest';
import { baseFile, citationProject } from './citation-fixture';

it('FMT-001/S1 Contracts split into a folder', async () => {
  const file = 'modules/alpha/contracts/gadgets.md';
  const project = citationProject({
    [file]: '# Gadgets\n\n### alpha.Gadget\nKind: entity · Status: active\nA gadget.\n',
  });

  expect(await project.showJson('alpha.Gadget')).toMatchObject({ file, line: 3 });
});

it('FMT-001/S2 Invariants split into files', async () => {
  const file = 'core/invariants/security.md';
  const project = citationProject({
    [file]: '# Security\n\n### INV-1000: Gadgets stay private\nA private gadget never appears in public.\n',
  });

  expect(await project.showJson('INV-1000')).toMatchObject({ type: 'invariant', file });
});

it('FMT-001/S3 Glossary split into files', async () => {
  const file = 'core/glossary/widgets.md';
  const project = citationProject({ [file]: '# Widgets\n\n### Gizmo\nA small gadget.\n' });

  expect((await project.show('Gizmo')).split('\n')[0]).toBe(`${file}:3`);
});

it('FMT-001/S5 Generated and hidden files are not read', async () => {
  const project = citationProject({
    '_generated/old.md': '# Old generated output\n',
    '.drafts/x.md': '# Unpublished draft\n',
    'index.md': '# Generated index\n',
  });

  const { findings } = await project.lint();
  expect(findings.map((finding) => finding.file)).not.toContain('_generated/old.md');
  expect(findings.map((finding) => finding.file)).not.toContain('.drafts/x.md');
  expect(findings.map((finding) => finding.file)).not.toContain('index.md');
});

it('FMT-001/S6 Images and other non-Markdown files', async () => {
  const project = citationProject({ 'ui/card.png': 'Card image data' });

  const { findings } = await project.lint();
  expect(findings.map((finding) => finding.file)).not.toContain('ui/card.png');
});

it('FMT-001/S7 Role prompts are not units', async () => {
  const project = citationProject({ 'roles/tester.md': '# Tester\nWrite tests for the assigned scenarios.\n' });

  const { findings } = await project.lint();
  expect(findings.map((finding) => finding.file)).not.toContain('roles/tester.md');
});

it('FMT-001/S8 The spec version names the authored files', async () => {
  const project = citationProject({
    'roles/tester.md': '# Tester\nOriginal role prompt.\n',
    'index.md': '# Original index\n',
    '_generated/graph.json': '{"nodes":[],"edges":[]}\n',
  });
  const { spec: original } = await project.showJson('alpha');
  expect(original).toMatch(/^spec@[0-9a-f]{8}$/);

  for (const [file, text] of [
    ['roles/tester.md', '# Tester\nRevised role prompt.\n'],
    ['index.md', '# Rebuilt index\n'],
    ['_generated/graph.json', '{"nodes":[{"id":"alpha"}],"edges":[]}\n'],
  ] as const) {
    project.write(file, text);
    expect((await project.showJson('alpha')).spec, file).toBe(original);
  }

  const moduleFile = 'modules/alpha/_module.md';
  project.write(moduleFile, `${baseFile(moduleFile).trimEnd()}\n\nThe module also maintains gadgets.\n`);
  expect((await project.showJson('alpha')).spec).not.toBe(original);
});

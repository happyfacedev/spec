import { expect, it } from 'vitest';
import { baseWith } from '../helpers';
import { ALPHA_CONTRACTS, UI, append, backlinks, baseFile, citationProject, makeWidget } from './citation-fixture';

it('FMT-011/S1 A screen names what it shows', async () => {
  const files = { [UI]: baseFile(UI).replace('status: active\n', 'status: active\nshows: [alpha.Widget.size]\n') };
  const project = citationProject(files);

  expect(backlinks(await project.show('alpha.Widget.size'), 'Used by')).toContain('- UI-001 shows — Widget card');
  const { spec } = baseWith(files);
  expect(spec.screens.find((screen) => screen.id === 'UI-001')?.shows.map((ref) => ref.id)).toEqual(['alpha.Widget.size']);
});

it('FMT-011/S2 A screen names what its controls call', async () => {
  const files = {
    [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), makeWidget),
    [UI]: baseFile(UI).replace('status: active\n', 'status: active\ncalls: [alpha.MakeWidget]\n'),
  };
  const project = citationProject(files);

  expect(backlinks(await project.show('alpha.MakeWidget'), 'Used by')).toContain('- UI-001 calls — Widget card');
  const { spec } = baseWith(files);
  expect(spec.screens.find((screen) => screen.id === 'UI-001')?.calls.map((ref) => ref.id)).toEqual(['alpha.MakeWidget']);
});

it('FMT-011/S4 A scenario shows a screen by citing it', async () => {
  const shown = await citationProject().show('UI-001');

  expect(backlinks(shown, 'Used by')).toContain('- ALP-001 ui — Make a widget');
  expect(backlinks(shown, 'Cited by')).toContain('- ALP-001/S1 — Widget made');
});

it('FMT-011/S5 Copy is optional', async () => {
  const project = citationProject({
    [UI]: [
      '---', 'id: UI-001', 'title: Widget card', 'status: active', '---',
      '## Layout', 'A card with the widget size.', '',
      '## States', 'None', '',
    ].join('\n'),
  });

  const { findings } = await project.lint();
  expect(findings.map((finding) => finding.file)).not.toContain(UI);
});

it('FMT-011/S6 An image is a file under ui', async () => {
  const project = citationProject({
    [UI]: baseFile(UI).replace('status: active\n', 'status: active\nimage: card.png\n'),
  });
  const card = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAADUlEQVR4AQECAP3/AMQAxgDFaD97/AAAAABJRU5ErkJggg==', 'base64');
  project.write('ui/card.png', card);

  const { findings } = await project.lint();
  expect(findings.map((finding) => finding.file)).not.toContain(UI);
});

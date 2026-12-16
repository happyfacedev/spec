import { expect, it } from 'vitest';
import { baseWith } from '../helpers';
import { ALPHA_CONTRACTS, append, backlinks, baseFile, citationProject } from './citation-fixture';

const size = '### alpha.Size\nKind: type · Status: active\nA size. Type: number';
const tooSmall = '### alpha.TooSmall\nKind: error · Status: active';
const makeWidget = '### alpha.MakeWidget\nKind: operation · Status: active';

it('FMT-006/S1 The status line gives the kind', async () => {
  const project = citationProject({ [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), size) });

  const { nodes } = await project.graph();
  expect(nodes.find((node) => node.id === 'alpha.Size')).toMatchObject({ kind: 'type', status: 'active' });
});

it('FMT-006/S2 Types and errors are contracts, and members work under every kind', async () => {
  const errorWithMember = [
    tooSmall,
    'The requested size is too small.',
    '',
    '#### alpha.TooSmall.size',
    'The requested size.',
    'Type: alpha.Size',
  ].join('\n');
  const project = citationProject({ [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), `${size}\n\n${errorWithMember}`) });

  expect((await project.showJson('alpha.TooSmall.size')).type).toBe('field');
  const { nodes } = await project.graph();
  expect(nodes.find((node) => node.id === 'alpha.TooSmall')).toMatchObject({ kind: 'error' });
});

it('FMT-006/S3 The summary skips the Code and Output lines', async () => {
  const operation = [makeWidget, 'Code: Factory.makeWidget', 'Output: alpha.Widget', 'Makes one widget.'].join('\n');
  const project = citationProject({ [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), operation) });

  const { nodes } = await project.graph();
  expect(nodes.find((node) => node.id === 'alpha.MakeWidget')).toMatchObject({ title: 'Makes one widget.' });
});

it('FMT-006/S5 An ID in a description is not a link', async () => {
  const error = `${tooSmall}\nThe requested size is below 1, so no alpha.Widget is made.`;
  const project = citationProject({ [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), error) });

  const { edges } = await project.graph();
  expect(edges.filter((edge) => edge.from === 'alpha.TooSmall' && edge.to === 'alpha.Widget')).toEqual([]);
});

it("FMT-006/S6 An operation's output links what it returns", async () => {
  const operation = `${makeWidget}\nMakes one widget.\nOutput: alpha.Widget | alpha.TooSmall`;
  const error = `${tooSmall}\nThe requested size is too small.`;
  const files = { [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), `${operation}\n\n${error}`) };
  const project = citationProject(files);

  expect(backlinks(await project.show('alpha.TooSmall'), 'Used by')).toContain('- alpha.MakeWidget uses — Makes one widget.');
  const { spec } = baseWith(files);
  const contract = spec.contracts.find((entry) => entry.id === 'alpha.MakeWidget');
  expect(contract?.types.find((type) => type.key === 'Output')?.expr).toBe('alpha.Widget | alpha.TooSmall');
});

it('FMT-006/S7 A Decisions line links the decisions behind a contract', async () => {
  const files = { [ALPHA_CONTRACTS]: baseFile(ALPHA_CONTRACTS).replace('One widget.', 'Decisions: ADR-001\nOne widget.') };
  const project = citationProject(files);

  expect(backlinks(await project.show('ADR-001'), 'Used by')).toContain('- alpha.Widget decisions — One widget.');
  const { spec } = baseWith(files);
  expect(spec.contracts.find((contract) => contract.id === 'alpha.Widget')?.decisions.map((ref) => ref.id)).toEqual(['ADR-001']);
});

it("FMT-006/S14 A member's own status line", async () => {
  const files = {
    [ALPHA_CONTRACTS]: baseFile(ALPHA_CONTRACTS).replace(
      '#### alpha.Widget.size\n',
      '#### alpha.Widget.size\nStatus: deprecated · Superseded by: alpha.Widget.name\n',
    ),
  };
  const project = citationProject(files);

  expect((await project.showJson('alpha.Widget.size')).status).toBe('deprecated');
  const { index } = baseWith(files);
  expect(index.byId.get('alpha.Widget.size')).toMatchObject({ supersededBy: { id: 'alpha.Widget.name' } });
});

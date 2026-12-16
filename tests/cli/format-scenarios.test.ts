import { expect, it } from 'vitest';
import { baseWith } from '../helpers';
import { ALPHA_CONTRACTS, BET, ORDER_THEN, append, backlinks, baseFile, citationProject } from './citation-fixture';

const ALPHA_MODULE = 'modules/alpha/_module.md';
const GLOSSARY = 'core/glossary.md';
const PAY_MODULE = 'modules/pay/_module.md';
const PAY_CONTRACTS = 'modules/pay/contracts.md';

const payModule = `---
id: pay
prefix: PAY
domain: payments
status: active
external: true
---
The payment provider.

## Owns
- Charges

## Non-goals
None
`;

const widgetContracts = (nameType: string, sizeType = 'number') => baseFile(ALPHA_CONTRACTS)
  .replace("The widget's name. Type: string", `The widget's name. Type: ${nameType}`)
  .replace("The widget's size. Type: number", `The widget's size. Type: ${sizeType}`);

function withQuestion(file: string, {
  kind = 'blocker', defaultValue = 'null', cites = '[]', answer = 'null',
} = {}): string {
  return baseFile(file).replace('status: active\n', `status: active
questions:
  - id: Q1
    kind: ${kind}
    text: Should the size be refused?
    default: ${defaultValue}
    cites: ${cites}
    answer: ${answer}
    raised_by: null
`);
}

it('FMT-007/S1 Primitives, literals, references, lists, maps, unions and null', async () => {
  const nameType = '"small" | "large" | null';
  const sizeType = 'map<string, alpha.Size[]> | (int | number)[]';
  const contracts = append(widgetContracts(nameType, sizeType), '### alpha.Size\nKind: type · Status: active\nA size. Type: int');
  const files = { [ALPHA_CONTRACTS]: contracts };
  const { findings } = await citationProject(files).lint();

  expect(findings.filter((f) => f.rule === 'L022')).toEqual([]);
  const widget = baseWith(files).spec.contracts.find((contract) => contract.id === 'alpha.Widget');
  expect(widget?.fields.find((field) => field.id === 'alpha.Widget.name')?.types.map((type) => type.expr)).toEqual([nameType]);
  expect(widget?.fields.find((field) => field.id === 'alpha.Widget.size')?.types.map((type) => type.expr)).toEqual([sizeType]);
});

it('FMT-007/S2 A member may be absent', async () => {
  const project = citationProject({ [ALPHA_CONTRACTS]: widgetContracts('string?', '(decimal | null)?') });
  const { findings } = await project.lint();

  expect(findings.filter((f) => f.rule === 'L022')).toEqual([]);
});

it('FMT-007/S14 A quoted literal names no contract', async () => {
  const project = citationProject({ [ALPHA_CONTRACTS]: widgetContracts('"vendor.Cancelled" | "done"') });
  const { edges } = await project.graph();
  const { findings } = await project.lint();

  expect(edges.filter((edge) => edge.from === 'alpha.Widget.name' && edge.kind === 'uses')).toEqual([]);
  expect(findings.filter((f) => f.id === 'alpha.Widget.name')).toEqual([]);
});

it("FMT-012/S1 A module is its folder's _module.md", async () => {
  const shown: unknown = JSON.parse(await citationProject().show('alpha', '--format', 'json'));
  const module = baseWith().spec.modules.find((entry) => entry.id === 'alpha');

  expect(shown).toMatchObject({ type: 'module', file: ALPHA_MODULE });
  expect(module).toMatchObject({ prefix: 'ALP', domain: 'make' });
});

it('FMT-012/S5 An external module holds contracts and no features', async () => {
  const project = citationProject({
    [PAY_MODULE]: payModule,
    [PAY_CONTRACTS]: '# pay contracts\n\n### pay.Charge\nKind: operation · Status: active\nCharges the shopper.\nOutput: null\n',
    [BET]: baseFile(BET).replace(ORDER_THEN, `${ORDER_THEN}\nAnd pay.Charge charges 20`),
  });
  const { findings } = await project.lint();

  expect(findings.filter((f) => f.id === 'BET-001' || f.id === 'pay.Charge')).toEqual([]);
});

it('FMT-012/S8 A feature may pass on an external error', async () => {
  const project = citationProject({
    [PAY_MODULE]: payModule,
    [PAY_CONTRACTS]: '# pay contracts\n\n### pay.Declined\nKind: error · Status: active\nThe provider declined the charge.\n',
    [BET]: baseFile(BET).replace(ORDER_THEN, `${ORDER_THEN}\nThen ordering fails with pay.Declined if the charge is declined`),
  });
  const { findings } = await project.lint();

  expect(findings.filter((f) => f.message.includes('pay.Declined'))).toEqual([]);
});

it('FMT-013/S1 A term is found by its name in any case', async () => {
  const shown = await citationProject().show('widget');
  const term = baseWith().spec.terms.find((entry) => entry.file === GLOSSARY && entry.line === 3);

  expect(shown).toBe('core/glossary.md:3\n\n### Widget\nA small thing that alpha makes.\nAliases: widgets\n');
  expect(term?.term).toBe('Widget');
});

it('FMT-013/S2 A term is found by an alias', async () => {
  const shown: unknown = JSON.parse(await citationProject().show('WIDGETS', '--format', 'json'));

  expect(shown).toMatchObject({ id: 'Widget', type: 'term', status: null });
});

it('FMT-013/S3 The features that use a term', async () => {
  const { terms } = await citationProject().graph();

  expect(terms.find((term) => term.term === 'Order')?.usedBy).toEqual(['BET-001']);
});

it('FMT-014/S1 A question on a feature', async () => {
  const { questions } = await citationProject({ [BET]: withQuestion(BET) }).graph();

  expect(questions).toContainEqual(expect.objectContaining({ owner: 'BET-001', id: 'Q1', kind: 'blocker', open: true }));
});

it('FMT-014/S2 An answered question is closed', async () => {
  const { questions } = await citationProject({ [BET]: withQuestion(BET, { answer: 'Refused' }) }).graph();

  expect(questions).toContainEqual(expect.objectContaining({ owner: 'BET-001', id: 'Q1', open: false }));
});

it('FMT-014/S3 A question cites the units it is about', async () => {
  const project = citationProject({ [BET]: withQuestion(BET, { cites: '[alpha.Widget.size]' }) });
  const shown = await project.show('alpha.Widget.size');
  const { edges } = await project.graph();

  expect(backlinks(shown, 'Cited by')).toContain('- BET-001#Q1 — Order a widget');
  expect(edges).toContainEqual(expect.objectContaining({ from: 'BET-001#Q1', to: 'alpha.Widget.size', kind: 'cites' }));
});

it('FMT-014/S4 Modules, screens and decisions carry questions too', async () => {
  const module = withQuestion(ALPHA_MODULE, { kind: 'preference', defaultValue: 'Refused' });
  const { questions } = await citationProject({ [ALPHA_MODULE]: module }).graph();

  expect(questions).toContainEqual(expect.objectContaining({ owner: 'alpha', id: 'Q1', kind: 'preference', open: true }));
});

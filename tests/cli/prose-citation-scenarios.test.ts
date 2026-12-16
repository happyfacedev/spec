import { expect, it } from 'vitest';
import { ALP, ALPHA_CONTRACTS, INV, UI, append, baseFile, citationProject, fence, lineOf } from './citation-fixture';

const unshownRule = () => ({ [ALP]: baseFile(ALP).replace(' (R1)', '') });
const extraInvariant = (checked: string) => ({
  [ALP]: baseFile(ALP).replace('invariants: [INV-001]', 'invariants: [INV-001, INV-002]'),
  [INV]: append(baseFile(INV), `### INV-002: A widget has a name\nStore the name with each widget.${checked}`),
});
const outOfScope = (line: string) => ({ [ALP]: baseFile(ALP).replace('## Out of scope\nNone', `## Out of scope\n${line}`) });
const literalProse = String.raw`- Bulk orders, "see \"BET-099\"", SHA-256, BUG-777`;

const dangling = (file: string, line: number, id: string, target: string) => ({
  rule: 'L026', severity: 'warning', file, line, id, message: `${id} mentions ${target}, which does not exist`,
});

it('LNT-017/S1 A rule no scenario cites', async () => {
  const { findings } = await citationProject(unshownRule()).lint();
  expect(findings).toContainEqual({
    rule: 'L023', severity: 'warning', file: ALP, line: 23, id: 'ALP-001/R1',
    message: 'no scenario of ALP-001 shows ALP-001/R1',
    fix: 'cite it, (R1), in a step of the scenario that shows it, or add one',
  });
});

it('LNT-017/S2 An invariant shown only through an unshown rule', async () => {
  const { code, findings } = await citationProject(unshownRule()).lint();
  expect(findings).toContainEqual({
    rule: 'L025', severity: 'warning', file: INV, line: 3, id: 'INV-001',
    message: 'no scenario shows INV-001',
    fix: 'cite it, (INV-001), in a step that checks it, or in a rule a scenario shows; if no scenario can, say how it is checked: "Shown by: <benchmark, review, …>"',
  });
  expect(code).toBe(0);
});

it('LNT-017/S3 A listed invariant no step shows', async () => {
  const { findings } = await citationProject(extraInvariant('')).lint();
  expect(findings).toMatchObject([{
    rule: 'L025', severity: 'warning', file: INV, line: 7, id: 'INV-002', message: 'no scenario shows INV-002',
  }]);
});

it('LNT-017/S4 An invariant shown another way', async () => {
  const { findings } = await citationProject(extraInvariant('\nShown by: the size check in CI')).lint();
  expect(findings).toEqual([]);
});

it('LNT-017/S5 An ID in prose that names no unit', async () => {
  const { findings } = await citationProject(outOfScope('- Bulk orders, which BET-099 handles')).lint();
  expect(findings).toEqual([{
    ...dangling(ALP, 26, 'ALP-001', 'BET-099'), fix: 'correct the ID, or write the name without an ID',
  }]);
});

it('LNT-017/S6 What prose may hold without a finding', async () => {
  const project = citationProject(outOfScope(literalProse));
  expect.soft((await project.lint()).findings).toEqual([]);
  expect.soft((await project.lint('--ci')).findings.filter((f) => f.rule === 'L026')).toEqual([]);
});

it('LNT-017/S7 A contract ID in prose', async () => {
  const { findings } = await citationProject(outOfScope(literalProse + ', alpha.Gadget')).lint();
  expect(findings).toMatchObject([dangling(ALP, 26, 'ALP-001', 'alpha.Gadget')]);
});

it('LNT-017/S8 An ID in a contract description', async () => {
  const base = baseFile(ALPHA_CONTRACTS);
  const reference = 'One widget, see INV-404.';
  const plain = base.replace('One widget.', reference);
  const acrossLines = base.replace('One widget.', 'A widget description with a ` character.\nSee INV-404 alongside a ` character.');
  for (const [contracts, sourceLine] of [[plain, reference], [acrossLines, 'See INV-404 alongside a ` character.']] as const) {
    const { findings } = await citationProject({ [ALPHA_CONTRACTS]: contracts }).lint();
    expect.soft(findings, sourceLine).toMatchObject([dangling(ALPHA_CONTRACTS, lineOf(contracts, sourceLine), 'alpha.Widget', 'INV-404')]);
  }
});

it('LNT-017/S9 Lint checks prose around command examples but not inside them', async () => {
  for (const tag of ['output', 'text']) {
    const bare = 'For another card, see BET-099.';
    const ui = append(baseFile(UI), [
      '## Copy', 'For example, `spec show BET-099` prints:',
      fence('```', tag, 'BET-099 uses alpha.Gadget'), bare,
    ].join('\n'));
    const { findings } = await citationProject({ [UI]: ui }).lint();
    expect.soft(findings, tag).toMatchObject([dangling(UI, lineOf(ui, bare), 'UI-001', 'BET-099')]);
  }
});

import { expect, it } from 'vitest';
import { INV, append, backlinks, baseFile, citationProject, fence, lineOf } from './citation-fixture';

const ADR = 'decisions/ADR-099-record-refunds.md';
const BETA_CONTRACTS = 'modules/beta/contracts.md';
const TARGETS = ['beta.Refunded', 'INV-099'];
const EXPLAINS = 'Explains: beta.Refunded, INV-099.';

function refundDecision({
  status = 'accepted',
  decision = 'Record all refunds.',
  consequences = 'Refunds can be reviewed.',
  context = EXPLAINS,
}: { status?: 'accepted' | 'superseded'; decision?: string; consequences?: string; context?: string } = {}): string {
  return [
    '---', 'id: ADR-099', 'title: Record refunds', `status: ${status}`, '---',
    '## Decision', decision, '',
    '## Consequences', consequences, '',
    '## Context', context, '',
    '## Alternatives', 'None', '',
  ].join('\n');
}

function refundProject(decision = refundDecision(), {
  targetStatus = 'active', orderId = false,
}: { targetStatus?: 'active' | 'removed' | 'deprecated'; orderId?: boolean } = {}) {
  let contracts = append(baseFile(BETA_CONTRACTS), [
    '### beta.Refunded',
    `Kind: event · Status: ${targetStatus}${targetStatus === 'deprecated' ? ' · Superseded by: beta.RefundRecorded' : ''}`,
    'A refund was made.',
    ...(orderId ? ['', '#### beta.Refunded.orderId', 'The refunded order. Type: string'] : []),
  ].join('\n'));
  let invariants = append(baseFile(INV), [
    '### INV-099: Refunds are recorded',
    `Status: ${targetStatus}${targetStatus === 'deprecated' ? ' · Superseded by: INV-100' : ''}`,
    'Every refund is recorded.',
    'Shown by: the refund audit',
  ].join('\n'));
  if (targetStatus === 'deprecated') {
    contracts = append(contracts, '### beta.RefundRecorded\nKind: event · Status: active\nA refund record was added.');
    invariants = append(invariants, '### INV-100: Refund records are auditable\nKeep all refund records.\nShown by: the refund audit');
  }
  return citationProject({ [ADR]: decision, [BETA_CONTRACTS]: contracts, [INV]: invariants });
}

const orphanWarning = (id: string) => ({
  rule: 'L012', severity: 'warning', id, message: `nothing references ${id}`,
});

it('FMT-008/S18 An active decision links the contracts and invariants it explains', async () => {
  const project = refundProject();
  const { edges } = await project.graph();
  for (const to of TARGETS) {
    expect.soft(edges).toContainEqual({ from: 'ADR-099', to, kind: 'cites' });
    expect.soft(backlinks(await project.show(to), 'Cited by'), to).toContain('- ADR-099 — Record refunds');
  }
});

it('FMT-008/S19 A decision can explain a retirement without linking the retired unit', async () => {
  for (const targetStatus of ['removed', 'deprecated'] as const) {
    const project = refundProject(refundDecision(), { targetStatus });
    const { edges } = await project.graph();
    const { findings } = await project.lint();
    for (const to of TARGETS) {
      expect.soft(edges, targetStatus).not.toContainEqual({ from: 'ADR-099', to, kind: 'cites' });
    }
    expect.soft(findings.filter((f) => f.rule === 'L005' && f.id === 'ADR-099'), targetStatus).toEqual([]);
  }
});

it('FMT-008/S20 A literal Explains line is not a citation', async () => {
  for (const context of [fence('```', 'text', EXPLAINS), fence('```', 'output', EXPLAINS), `\`${EXPLAINS}\``, `"${EXPLAINS}"`]) {
    const { edges } = await refundProject(refundDecision({ context })).graph();
    for (const to of TARGETS) {
      expect.soft(edges, context).not.toContainEqual({ from: 'ADR-099', to, kind: 'cites' });
    }
  }
});

it('FMT-008/S21 A prose mention is not a citation', async () => {
  const project = refundProject(refundDecision({ decision: 'Refunds are reported by beta.Refunded.', context: 'None' }));
  const { edges } = await project.graph();
  const { findings } = await project.lint();
  expect.soft(edges.some((e) => e.from === 'ADR-099' && e.to === 'beta.Refunded')).toBe(false);
  expect(findings).toContainEqual(expect.objectContaining(orphanWarning('beta.Refunded')));
});

it('FMT-008/S22 An unknown ID on an Explains line is reported', async () => {
  const context = 'Explains: beta.Refunded, INV-099, beta.Missing.';
  const decision = refundDecision({ context });
  const project = refundProject(decision);
  const { edges } = await project.graph();
  const { findings } = await project.lint();
  expect.soft(edges.some((e) => e.from === 'ADR-099' && e.to === 'beta.Missing')).toBe(false);
  expect(findings).toContainEqual(expect.objectContaining({
    rule: 'L026', severity: 'warning', id: 'ADR-099', file: ADR, line: lineOf(decision, context),
    message: 'ADR-099 mentions beta.Missing, which does not exist',
  }));
});

it('FMT-008/S23 A decision citing a member reaches its contract', async () => {
  const decision = refundDecision({ context: 'Explains: beta.Refunded.orderId, UI-001, ADR-001.' });
  const project = refundProject(decision, { orderId: true });
  const { edges } = await project.graph();
  const { findings } = await project.lint();
  expect.soft(edges).toContainEqual({ from: 'ADR-099', to: 'beta.Refunded.orderId', kind: 'cites' });
  expect.soft(edges.filter((e) => e.from === 'ADR-099' && ['beta.Refunded', 'UI-001', 'ADR-001'].includes(e.to))).toEqual([]);
  expect(findings.filter((f) => f.rule === 'L012' && f.severity === 'warning' && f.id === 'beta.Refunded')).toEqual([]);
});

it("FMT-010/S6 A decision's Explains line belongs in Context", async () => {
  const decision = refundDecision({ consequences: EXPLAINS, context: 'None' });
  const { edges } = await refundProject(decision).graph();
  for (const to of TARGETS) {
    expect.soft(edges).not.toContainEqual({ from: 'ADR-099', to, kind: 'cites' });
  }
});

it("LNT-001/S11 An active decision's citations count as references", async () => {
  const { findings } = await refundProject().lint();
  expect(findings.filter((f) => f.rule === 'L012' && f.severity === 'warning' && TARGETS.includes(f.id ?? ''))).toEqual([]);
});

it("LNT-001/S12 A superseded decision's citations do not count as references", async () => {
  const { findings } = await refundProject(refundDecision({ status: 'superseded' })).lint();
  for (const id of TARGETS) {
    expect.soft(findings).toContainEqual(expect.objectContaining(orphanWarning(id)));
  }
});

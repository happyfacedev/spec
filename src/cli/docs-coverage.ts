import { branchMoves, deltaScenarios, stepsAfterMoves } from '../core/delta';
import { classifyId, sortIds } from '../core/ids';
import { scenariosShowing } from '../core/impact';
import { coversScenario, nameUnderId, terminalLine, type TestCase } from '../core/test-report';
import type { proofTests } from '../io/proof-tests';
import { readBaseCoverage } from '../io/test-run-store';
import type { TicketComparison } from './ticket-comparison';

export const NO_BASE_COVERAGE = 'docs lane: no complete coverage report for the resolved base';

type ApprovalDecision = { widensLane: true } | { uncoveredScenarios: readonly string[] }
  | { unavailable: string } | { problems: readonly string[] };

/** Match the scenario-name forms PIP-011 recognizes, with a boundary after the number. */
export function docsTestPattern(ids: readonly string[]): string {
  const names = ids.flatMap((id) => [
    id + '(?: |$)',
    id.replace('/', ' ') + '(?: |$)',
    '(?:test_?|Test_?)?' + id.replace(/[-/]/g, '_') + '(?![0-9])',
  ]);
  return `^(?:${names.join('|')})`;
}

export function docsApproval(comparison: TicketComparison): ApprovalDecision {
  const { base, project, config, machinery, before, after, delta, editedDefinitions, isTest, specPrefix } = comparison;
  if (machinery.length > 0) return { widensLane: true } as const;
  const affected = sortIds(new Set([...deltaScenarios(delta), ...delta.reworded.filter((id) => classifyId(id) === 'scenario')]));
  if (affected.length === 0 && editedDefinitions.length === 0) return { uncoveredScenarios: [] };
  const run = readBaseCoverage(project, specPrefix, base, config);
  const tests = run?.tests.filter((test) => test.identity?.path && isTest(test.identity.path)) ?? [];
  const covering = (id: string) => tests.filter((test) => coversScenario(test.name, id));

  for (const id of editedDefinitions) {
    const cited = new Set([...scenariosShowing(before.spec, id), ...scenariosShowing(after.spec, id)]
      .filter((scenario) => after.index.byId.has(scenario)));
    if (cited.size === 0 || [...cited].some((scenario) => {
      const rows = covering(scenario);
      return rows.some((test) => test.status === 'failed') || !rows.some((test) => test.status === 'passed');
    })) return { widensLane: true } as const;
  }
  if (affected.length > 0 && !run) return { unavailable: NO_BASE_COVERAGE } as const;

  const uncoveredScenarios: string[] = [];
  const problems: string[] = [];
  for (const scenario of affected) {
    const rows = covering(scenario);
    if (rows.length === 0) {
      uncoveredScenarios.push(scenario);
      continue;
    }
    const failures = rows.filter((test) => test.status === 'failed');
    if (failures.length > 0) problems.push(...failures.map((test) =>
      `docs lane: ${scenario} has a failing test: ${terminalLine(test.name)}`));
    else if (!rows.some((test) => test.status === 'passed')) problems.push(`docs lane: ${scenario} has tests but none passed`);
  }
  return problems.length > 0 ? { problems } : { uncoveredScenarios };
}

/**
 * PIP-068: the tests among these passing, unchanged ones that the branch only renamed for the scenario it moved to `id`,
 * with the file that declares each. Null when only the missing base report could show it, so that report is read last (R3).
 */
export function renamedTests(comparison: TicketComparison, proof: ReturnType<typeof proofTests>, id: string, unchanged: readonly TestCase[]): { name: string; file: string }[] | null {
  const renamed: { name: string; file: string }[] = [];
  const { base, fork, tree, before, after, project, specPrefix, config, isTest } = comparison;
  const moves = branchMoves(before.index, after.index);
  const now = after.index.byId.get(id);
  for (const [oldId, newId] of moves) {
    const old = before.index.byId.get(oldId);
    if (newId !== id || old?.type !== 'scenario' || now?.type !== 'scenario'
      || stepsAfterMoves(old, moves) !== stepsAfterMoves(now, moves)) continue;
    for (const test of unchanged) {
      const name = nameUnderId(test.name, id, oldId);
      const declared = proof.declaredBy(test, tree);
      const held = proof.definitionsNamed(name, fork);
      if (!declared || !isTest(declared.file) || held?.length !== 1 || held[0] !== declared.definition
        || proof.definitionsNamed(name, tree, declared.definition)?.length !== 0) continue;
      const run = readBaseCoverage(project, specPrefix, base, config);
      if (!run) return null;
      const rows = run.tests.filter((row) => row.name === name);
      // The base may have moved on since the merge base, so its pass must come from the same definition.
      if (!rows.some((row) => row.status === 'failed') && rows.some((row) => {
        const passed = row.status === 'passed' ? proof.declaredBy(row, base) : null;
        return passed && isTest(passed.file) && passed.definition === declared.definition;
      })) renamed.push({ name: test.name, file: declared.file });
    }
  }
  return renamed;
}

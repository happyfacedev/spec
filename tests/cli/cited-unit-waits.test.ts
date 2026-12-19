import { expect, it } from 'vitest';
import { commit, config, entry, g, next, read, replace, ticket, ticketPath, tree, write } from './next-waits-fixture';
import { finishedHistory, history, overlapTicket, plan, start } from './overlap-fixture';
import { reserve } from './reservation-fixture';
import { ALP, project, scene } from './sync-renumber-fixture';

const INTRODUCER = 'PROP-901';
const DEPENDENT = 'PROP-902';
const BODY_ONLY = 'PROP-903';
const BRANCH = 'ticket/' + INTRODUCER;
const SCENARIO = 'ALP-001/S7';
const RULE = 'ALP-001/R8';
const WAIT = 'waits for PROP-901 to land ALP-001/S7';
const writing = { status: 'in_progress', stage: 'spec-writer', touches: ['ALP-001'] } as const;
const recorded = { touches: ['ALP-001'], history: history(INTRODUCER, 'spec-writer') };

function citingTicket(id: string, unit: string, declared: boolean) {
  return overlapTicket(id, { touches: declared ? [unit] : ['PRV-001'] }).replace('Ticket body.', `Build on ${unit}.`);
}

function setup(name: string, declared = false, base = 'main') {
  const fx = project(name, (dir) => {
    config(dir, { baseBranch: base });
    write(dir, ticketPath(INTRODUCER), overlapTicket(INTRODUCER, writing));
    write(dir, ticketPath(DEPENDENT), citingTicket(DEPENDENT, SCENARIO, declared));
    if (base === 'trunk') write(dir, ticketPath(BODY_ONLY), citingTicket(BODY_ONLY, RULE, false));
  });
  if (base === 'trunk') g(fx.repo, 'checkout', '-qb', 'trunk');
  return fx;
}

function addScenario(dir: string, number: number, title: string) {
  replace(dir, ALP, '## Rules', scene(number, title) + '## Rules');
}

function recordIntroduction(dir: string, ...units: string[]) {
  write(dir, ticketPath(INTRODUCER), overlapTicket(INTRODUCER, { ...recorded, changed: units }));
  commit(dir, `${INTRODUCER} spec-writer: Introduce the cited units\n\nSpec-Ticket: ${INTRODUCER}`, ALP, ticketPath(INTRODUCER));
}

type Gate = { ticket: string; ready: boolean; blockers: { kind: string; id: string; text: string }[] };

async function gate(fx: ReturnType<typeof setup>, id: string) {
  const out = await fx.spec('', 'gate', id, '--format', 'json');
  return { code: out.code, result: JSON.parse(out.stdout) as Gate };
}

const dependency = (unit: string) => ({
  kind: 'dependency', id: INTRODUCER, text: `waits for ${INTRODUCER} to land ${unit}`,
});

it('TKT-008/S17 A cited unit waits for its recorded introduction to land', async () => {
  const fx = setup('gate-cited-unit', true, 'trunk');
  g(fx.repo, 'checkout', '-qb', BRANCH);
  addScenario(fx.repo, 7, 'A wider widget');
  write(fx.repo, ALP, read(fx.repo, ALP).trimEnd() + '\n- R8: The wider widget is available.\n');
  recordIntroduction(fx.repo, SCENARIO, RULE);
  g(fx.repo, 'checkout', '-q', 'trunk');

  const checkWaits = async (when: string) => {
    for (const [id, unit] of [[DEPENDENT, SCENARIO], [BODY_ONLY, RULE]] as const) {
      const { code, result } = await gate(fx, id);
      expect.soft(code, `${id} ${when}`).toBe(1);
      expect.soft(result, `${id} ${when}`).toMatchObject({ ticket: id, ready: false });
      expect.soft(result.blockers, `${id} ${when}`).toEqual([dependency(unit)]);
    }
  };
  await checkWaits('after spec-writer records');

  g(fx.repo, 'checkout', '-q', BRANCH);
  write(fx.repo, ticketPath(INTRODUCER), overlapTicket(INTRODUCER, {
    ...recorded, status: 'done', history: finishedHistory(INTRODUCER), changed: [SCENARIO, RULE],
  }));
  commit(fx.repo, `${INTRODUCER} reviewer: Finish the ticket`, ticketPath(INTRODUCER));
  g(fx.repo, 'checkout', '-q', 'trunk');
  await checkWaits('while the introducer is done and unmerged');

  g(fx.repo, 'merge', '-q', '--ff-only', BRANCH);
  for (const id of [DEPENDENT, BODY_ONLY]) {
    const { code, result } = await gate(fx, id);
    expect.soft(code, id).toBe(0);
    expect.soft(result, id).toMatchObject({ ticket: id, ready: true, blockers: [] });
  }
}, 60_000);

it('TKT-008/S18 An unsupported introduction cannot turn an unresolved unit into a wait', async () => {
  const fx = setup('gate-unsupported-introduction', true);
  addScenario(fx.repo, 6, 'The last base widget');
  commit(fx.repo, 'Set up the base for reserving scenario seven', ALP);
  const baseFeature = read(fx.repo, ALP);
  const writer = tree(fx, INTRODUCER);
  const unresolved = async (repo: ReturnType<typeof setup>, evidence: string) => {
    const { code, result } = await gate(repo, DEPENDENT);
    expect.soft(code, evidence).toBe(1);
    expect.soft(result.blockers, evidence).toContainEqual(expect.objectContaining({ kind: 'unresolved', id: SCENARIO }));
    expect.soft(result.blockers, evidence).not.toContainEqual(expect.objectContaining({ kind: 'dependency' }));
  };

  await reserve(writer, 'ALP-001', SCENARIO);
  await unresolved(fx, 'only reserved');

  addScenario(writer, 7, 'A wider widget');
  commit(writer, 'Draft the scenario', ALP);
  await unresolved(fx, 'committed before the stage records');

  // Put the same change in the stage commit, with its history record.
  g(writer, 'reset', '--soft', 'main');
  recordIntroduction(writer, SCENARIO);
  expect.soft((await gate(fx, DEPENDENT)).result.blockers).toContainEqual(dependency(SCENARIO));
  write(writer, ALP, baseFeature);
  commit(writer, 'Drop the recorded scenario from the branch tip', ALP);
  await unresolved(fx, 'dropped from the committed tip');

  const claim = setup('gate-claimed-introduction', true);
  g(claim.repo, 'checkout', '-qb', BRANCH);
  write(claim.repo, ticketPath(INTRODUCER), overlapTicket(INTRODUCER, { ...recorded, changed: [SCENARIO] }));
  commit(claim.repo, `${INTRODUCER} spec-writer: Claim the scenario\n\nSpec-Ticket: ${INTRODUCER}`, ticketPath(INTRODUCER));
  g(claim.repo, 'checkout', '-q', 'main');
  await unresolved(claim, 'claimed only');
}, 60_000);

it('TKT-008/S19 A stage request uses the current recorded introduction', async () => {
  const fx = setup('stage-cited-unit');
  const writer = tree(fx, INTRODUCER);
  const caller = tree(fx, DEPENDENT);
  addScenario(writer, 7, 'A wider widget');

  const checkNow = async (when: string) => {
    const { out, result } = await plan(fx.repo, DEPENDENT);
    expect.soft(out.code, out.stderr).toBe(0);
    const row = result.now.find(({ id }) => id === DEPENDENT);
    expect.soft(row, when).toBeDefined();
    expect.soft(row?.after ?? [], when).not.toContainEqual(expect.objectContaining({ id: INTRODUCER }));
  };
  await checkNow('before the stage records');

  recordIntroduction(writer, SCENARIO);
  const out = await next(fx.repo, DEPENDENT);
  expect.soft(out.code, out.stderr).toBe(1);
  const result = entry(out);
  expect.soft(result).toMatchObject({
    ticket: DEPENDENT, action: 'waiting', reason: { kind: 'depends_on', tickets: [INTRODUCER] },
  });
  expect.soft(result.blockers ?? []).toContainEqual(dependency(SCENARIO));
  expect.soft(ticket(caller, DEPENDENT)).toMatchObject({ status: 'open', stage: null });

  const refused = await start(caller, DEPENDENT, 'spec-writer');
  expect.soft(refused.code, refused.stderr || refused.stdout).toBe(1);
  expect.soft(refused.stderr).toContain(WAIT);

  g(fx.repo, 'merge', '-q', '--ff-only', BRANCH);
  await checkNow('after the cited unit lands');
}, 60_000);

it('TKT-011/S29 A recorded introduction orders a plan even when the introducer is omitted', async () => {
  const fx = setup('plan-cited-unit');
  g(fx.repo, 'checkout', '-qb', BRANCH);
  addScenario(fx.repo, 7, 'A wider widget');
  recordIntroduction(fx.repo, SCENARIO);
  g(fx.repo, 'checkout', '-q', 'main');

  const out = await fx.spec('', 'plan', DEPENDENT);
  expect(out.code, out.stderr).toBe(0);
  const later = out.stdout.split('\n\n').find((section) => section.startsWith('## Later ('));
  expect(later).toMatch(/^- PROP-902 proposal · wave 2, next [^\n]+\n {2}after PROP-901: waits for PROP-901 to land ALP-001\/S7$/m);
}, 60_000);

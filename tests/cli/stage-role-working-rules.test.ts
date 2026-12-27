// PIP-029: working rules in the role prompts that spec next gives a stage.
import { appendFileSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { REPO, gitFixture } from '../helpers';
import { delegate, next, replace, taskBrief } from './next-waits-fixture';
import { group } from './reviewer-diff-helpers';
import { FIX_CODE, FIX_RULE, FIX_SPEC, FIX_TEST, FIX_TEST_EDIT, fixFallbackCode, fixReviewFixture, strengthenFallbackTest } from './review-fix-fixture';

type Fixture = ReturnType<typeof gitFixture>;
type StageRole = 'spec-writer' | 'spec-review' | 'tester' | 'implementer' | 'reviewer';

const PROPOSAL = 'PROP-201';
const BUG = 'BUG-301';
const SHARED_TEST = 'tests/PRV-002.test.ts';
const BLOCKER_TEXT = 'The fallback delay in the test differs from the code';
const fixtures: Fixture[] = [];
const worktrees: { fx: Fixture; path: string }[] = [];

afterAll(() => {
  for (const { fx, path } of worktrees) fx.git('worktree', 'remove', '--force', path);
  for (const fx of fixtures) fx.cleanup();
});

const done = (role: StageRole) => `  - { at: "2026-10-26T10:00:00.000Z", role: ${role}, result: done, summary: Finished, verdict: ${role === 'spec-review' ? 'approve' : 'null'}, assumed: [] }`;
const handoff = `  - { at: "2026-10-26T11:00:00.000Z", role: implementer, result: blocked, summary: Tests only, verdict: null, blockers: [{ text: "${BLOCKER_TEXT}", cites: [PRV-002/S3], tests: true }] }`;
const prior: Record<StageRole, string[]> = {
  'spec-writer': [],
  'spec-review': [done('spec-writer')],
  tester: [done('spec-writer'), done('spec-review')],
  implementer: [done('spec-writer'), done('spec-review'), done('tester')],
  reviewer: [done('spec-writer'), done('spec-review'), done('tester'), done('implementer')],
};

type Setup = {
  ticket?: string;
  history?: string[];
  setup?: (dir: string) => void;
  installed?: boolean;
  sharedTest?: boolean;
};

function gitOK(fx: Fixture, ...args: string[]) {
  const out = fx.git(...args);
  expect(out.code, out.stderr).toBe(0);
}

async function taskFor(role: StageRole, options: Setup = {}) {
  const id = options.ticket ?? PROPOSAL;
  const fx = gitFixture(`working-rules-${role}`, {
    setup: (dir) => {
      if (!options.installed) {
        for (const name of [role, '_shared']) {
          const path = `roles/${name}.md`;
          writeFileSync(join(dir, 'spec', path), readFileSync(join(REPO, path), 'utf8'));
        }
      }
      const history = options.history ?? (id === BUG ? [] : prior[role]);
      if (history.length > 0) {
        const path = join(dir, `tickets/${id}.md`);
        writeFileSync(path, readFileSync(path, 'utf8').replace('history: []', `history:\n${history.join('\n')}`));
      }
      options.setup?.(dir);
    },
  });
  fixtures.push(fx);
  if (options.installed) {
    const out = await fx.spec('', 'init', fx.repo, '--update-roles', '--yes', '--format', 'json');
    expect(out.code, out.stderr).toBe(0);
    const update = JSON.parse(out.stdout) as { written: string[] };
    expect(update.written).toContain(`spec/roles/${role}.md`);
  }
  if (options.sharedTest) {
    // Another open ticket already edits the same test file the bug needs.
    gitOK(fx, 'checkout', '-b', 'ticket/TASK-101');
    appendFileSync(join(fx.repo, SHARED_TEST), '\n// TASK-101 is editing this test file.\n');
    gitOK(fx, 'add', '--', SHARED_TEST);
    gitOK(fx, 'commit', '-m', 'TASK-101 edits the fallback tests');
    gitOK(fx, 'checkout', 'main');
  }
  const out = await fx.spec('', 'next', id, '--format', 'json');
  expect(out.code, out.stderr).toBe(0);
  const entry = JSON.parse(out.stdout) as { ticket: string; action: string; role: string; worktree: string; task: string };
  expect(entry, out.stdout).toMatchObject({ ticket: id, action: 'delegate', role });
  worktrees.push({ fx, path: entry.worktree });
  const prompt = entry.task.split('\n## Working folder\n')[0] ?? '';
  return { ...entry, prompt };
}

it('PIP-029/S12 Reviewer prompts send spec gaps on bugs and tasks to a proposal', async () => {
  for (const [ticket, roles] of [[BUG, ['tester', 'implementer']], ['TASK-101', ['implementer']]] as const) {
    const { prompt } = await taskFor('reviewer', { ticket, history: roles.map(done) });
    const advice = 'a bug or task cannot change spec (PIP-005/R2): mark it a Follow-up and file a proposal';
    expect.soft(prompt.includes(advice), `${ticket}: ${advice}`).toBe(true);
    expectRule(prompt, `${ticket}: do not set spec: true`, /(?:do not|never|must not|don’t|don't).*spec:\s*true|spec:\s*true.*\bonly\b.*\bproposals?\b|\bonly\b.*\bproposals?\b.*spec:\s*true/i);
  }
  const { prompt } = await taskFor('reviewer');
  expectRule(prompt, 'mark proposal spec gaps', /spec:\s*true/i, /\b(?:mark|use|set)\b/i, /\b(?:gap|spec|scenario|rule|invariant)\b/i);
  expectRule(prompt, 'spec marks require verdict changes', /spec:\s*true/i, /\bchanges\b/i);
}, 60_000);

function configure(dir: string, values: Record<string, unknown>) {
  const path = join(dir, 'spec/config.json');
  const config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  writeFileSync(path, JSON.stringify({ ...config, ...values }));
}

function expectRule(prompt: string, label: string, ...parts: RegExp[]) {
  const line = prompt.split('\n').find((line) => parts.every((part) => part.test(line)));
  expect.soft(line, `${label}: ${parts.join(', ')}`).toBeDefined();
  return line ?? '';
}

it('PIP-061/S6 The brief and the prompts say what a fix may change (implementer)', async () => {
  const fixing = fixReviewFixture('fix-stage-task', { shippedPrompts: true });
  fixing.changes();
  const implementer = delegate(await next(fixing.fx.repo, PROPOSAL), PROPOSAL, 'implementer');
  const implTask = implementer.task ?? '';
  const brief = '\n' + (taskBrief(implTask) ?? '');
  for (const heading of ['Review findings', 'Path guidance']) {
    const text = group(brief, heading);
    expect.soft(text, heading).toContain(FIX_RULE);
    expect.soft(text, heading).toMatch(/(?:may|can|allowed|permit)[^.\n]*(?:chang|edit)|(?:chang|edit)[^.\n]*(?:allowed|permit)/i);
    expect.soft(text, heading).toMatch(/(?:other|outside|beyond)[^.\n]*spec-writer/i);
  }
  const guidance = group(brief, 'Path guidance');
  expect.soft(guidance).toMatch(/spec root[^\n]*`spec\/?`/i);
  expect.soft(guidance).not.toMatch(/implementer never changes spec files/i);

  const prompt = implTask.split('\n## Working folder\n')[0] ?? '';
  expectRule(prompt, 'repair a contradictory test', /\brepair\w*\b/i, /\btest\b/i, /\bcontradict\w*\b/i, /\bscenario\b/i);
  expectRule(prompt, 'write or strengthen the test requested by a finding', /write|add|strengthen/i, /\btest\b/i, /tests:\s*true/i, /finding/i);
  expectRule(prompt, 'do not weaken a test to pass', /\b(?:never|do not|must not)\b/i, /\bweaken\b/i, /\bpass\b/i);
  expectRule(prompt, 'limit hand-offs to a test the implementer cannot repair or prove', /hand[- ]off/i, /\bonly\b/i,
    /cannot|can't/i, /repair/i, /scenario/i, /prove/i);
  const form = group('\n' + implTask, 'Report block');
  expect.soft(form).toMatch(/^testEdits: \[\](?:[ \t]+#.*)?$/m);
}, 120_000);

it('PIP-061/S6 The brief and the prompts say what a fix may change (reviewer)', async () => {
  const reviewing = fixReviewFixture('fix-stage-reviewer-task', { shippedPrompts: true });
  reviewing.changes();
  replace(reviewing.wt, FIX_SPEC, 'The fallback is used only when it is enabled in this workspace',
    'Use the configured fallback only when it is enabled in this workspace');
  fixFallbackCode(reviewing.wt);
  strengthenFallbackTest(reviewing.wt);
  reviewing.record('implementer', { reviewRequired: true, testEdits: [FIX_TEST_EDIT] }, FIX_SPEC, FIX_CODE, FIX_TEST);
  const reviewer = delegate(await next(reviewing.fx.repo, PROPOSAL), PROPOSAL, 'reviewer');
  const reviewPrompt = (reviewer.task ?? '').split('\n## Working folder\n')[0] ?? '';
  expectRule(reviewPrompt, 'cite every unit whose text needs a spec edit', /spec:\s*true/i, /\bcite\w*\b/i, /\b(?:each|every|all)\b/i,
    /\bunit\w*\b/i, /\btext\b/i, /\bchang\w*\b/i);
  expectRule(reviewPrompt, 'cite the scenario of a missing or weak test', /tests:\s*true/i, /\bcite\w*\b/i, /\bscenario\b/i,
    /\b(?:missing|no test)\b/i, /weak|does not check/i);
  expectRule(reviewPrompt, 'judge each repaired test against its scenario', /\b(?:judge|check|review)\w*\b/i, /\b(?:each|every|all)\b/i,
    /\btests?\b/i, /\bscenario\b/i,
    /\bimplementer (?:has )?(?:changed|edited|repaired)\b|\b(?:changed|edited|repaired) by the implementer\b|\btestEdits\b/i);
}, 120_000);

function expectHandoffBrief(task: string) {
  const blockers = task.split("\n## Implementer's test blockers\n")[1]?.split('\n## ')[0] ?? '';
  expect(blockers).toContain(BLOCKER_TEXT);
  expect(blockers).toContain('PRV-002/S3');
}

it('PIP-029/S1 Check changed files before reporting', async () => {
  for (const role of ['tester', 'implementer'] as const) {
    const { prompt } = await taskFor(role, {
      setup: (dir) => { configure(dir, { checkCommands: ['npm run lint', 'npm run typecheck'] }); },
    });
    expectRule(prompt, role, /\brun\b/i, /\bcheckCommands\b/, /spec\/config\.json/, /\blint\b/i, /\btype.?check\b/i, /before[^.]*report/i);
    expectRule(prompt, role, /\bcheck\w*\b[^.]*\bfiles? (?:you|it|the stage) (?:changed|edited|touched)|\bcheck\w*\b[^.]*\b(?:changed|edited|touched) files?\b/i);
    expectRule(prompt, role, /\bstage(?:'s)? check\w*\b/i, /\b(?:runs?|will run)\b/i, /\b(?:checkCommands|commands|them|these)\b/);
    expectRule(prompt, `${role} limits its checks to the applicable commands`, /\b(?:applicable|selected)\b/i, /\b(?:commands?|checks?)\b/i, /\brun\b/i);
    if (role === 'tester') {
      expectRule(prompt, 'tester lists verified model failures', /expectedModelFailures/, /\bverified\b/i);
      expectRule(prompt, 'tester eligibility ends at the first implementer stage', /\b(?:before|until)\b.*\bfirst\b.*\bimplementer\b/i);
    }
  }
}, 120_000);

it('PIP-029/S2 Changed lists units, not file paths', async () => {
  for (const role of ['tester', 'implementer'] as const) {
    const { prompt } = await taskFor(role);
    expectRule(prompt, role, /\bchanged\b/, /\breport\b/i, /\bonly\b/i, /\bunit IDs?\b/i,
      /\bfeatures?\b/i, /\bscenarios?\b/i, /\bcontracts?\b/i, /(?:never|not|no) [^.]*file paths/i);
  }
}, 120_000);

it('PIP-029/S3 Mutations cover scenarios the tester did not change', async () => {
  const { prompt } = await taskFor('tester', {
    setup: (dir) => {
      const file = join(dir, 'tickets/PROP-201.md');
      writeFileSync(file, readFileSync(file, 'utf8').replace('changed: []', 'changed: [PRV-001/S3]'));
    },
  });
  expectRule(prompt, 'proposal mutations', /\bmutations?\b/i, /\b(?:each|every) scenario\b/i, /\bproposal\b/i, /\badd\w*\b/i, /\bchang\w*\b/i);
  expectRule(prompt, 'bug mutations', /\b(?:each|every) scenario\b/i, /\bbug\b/i, /\bviolat\w*\b/i);
  expectRule(prompt, 'scenarios changed by another role', /\bticket\b/i, /\bchanged\b/,
    /\b(?:another|other) roles?\b/i, /\b(?:did not|didn't|do not|haven't|never) (?:touch|change|edit|update)\b/i);
  expectRule(prompt, 'earlier tester rounds only after the latest done spec-writer', /\b(?:only|unless|except|omit|skip|need not)\b/i,
    /\btester\b/i, /\b(?:round|stage)\b/i, /\b(?:record\w*|nam\w*|list\w*)\b/i, /\b(?:after|since)\b/i,
    /\b(?:latest|last) (?:done|completed) spec-writer\b/i);
  expectRule(prompt, 'tests changed this round still need a mutation', /\bmutations?\b/i,
    /\b(?:test[^.]*you (?:changed|change|edited|edit)|you (?:changed|change|edited|edit)[^.]*test)\b/i, /\bthis (?:round|stage)\b/i);
}, 120_000);

it('PIP-029/S4 Separate shared test restructuring from the bug fix', async () => {
  const { prompt } = await taskFor('tester', { ticket: BUG, sharedTest: true });
  expectRule(prompt, 'a bug must not restructure the shared test file', /\b(?:never|do not|don't|must not)\b/i,
    /\b(?:restructure|restructuring|refactor)\b/i, /\b(?:shared test file|test file[^.]*other tickets)\b/i, /\bbug\b/i);
  expectRule(prompt, 'examples of restructuring', /\bmov\w*[^.]*\bharness\b/i, /\brenam\w*[^.]*\bshared helpers\b/i);
  expectRule(prompt, 'restructure separately and merge first', /\b(?:separate|own) task\b/i,
    /\bmerg\w*\b/i, /\b(?:first|before)\b/i);
}, 120_000);

it('PIP-029/S5 Leave the regression failing after a hand-off', async () => {
  const { task, prompt } = await taskFor('tester', { ticket: BUG, history: [done('tester'), handoff] });
  expectHandoffBrief(task);
  expectRule(prompt, 'leave a correct test failing and report done', /\btest\w*\b/i, /\b(?:agree|match|correct|right)\w*\b/i, /\bspec\b/i,
    /\bcode\b[^.]*\bwrong\b/i, /\bleav\w*\b[^.]*\bfail\w*\b/i, /\bresult: done\b/);
  expectRule(prompt, 'report the scenario IDs', /\bscenario IDs?\b/i, /\bchanged\b/, /\bsummary\b/);
  expectRule(prompt, 'never bend a test to fit the code', /\b(?:never|do not|don't)\b/i,
    /\b(?:bend|change|alter|adjust|weaken|rewrite)\b/i, /\btests?\b/i, /\bcode\b/i);
  expectRule(prompt, 'blocked stops for a person', /\bblocked\b/i, /\b(?:stop\w*|ask\w*|wait\w*)\b/i, /\b(?:person|human)\b/i);
  expectRule(prompt, 'done with failures records passed false and returns to the implementer without either cost',
    /\bdone\b/i, /\bfail\w*\b/i, /\bpassed: false\b/, /\bimplementer\b/i,
    /(?:without|does not|never|no)[^.]*\bhand[- ]off\b/i, /(?:without|does not|never|no)[^.]*\b(?:report.refusal|refusal attempt)\b/i);
  expectRule(prompt, 'implementer hand-offs stop at the configured limit', /\bimplementer\b/i,
    /\bhand[- ]offs?\b/i, /the configured limit \(default four\)/i);
  expectRule(prompt, 'a tests-only block after the limit asks a person',
    /\b(?:after|beyond|once|exhaust\w*|reach\w*)\b/i, /\btests[- ]only\b/i, /\b(?:person|human)\b/i);
  expectRule(prompt, 'do not use ticket answer to send the regression back', /\b(?:never|do not|don't)\b/i,
    /\.spec\/bin\/spec (?:--root \S+ )?ticket answer <ticket> <question> <answer> --back implementer/);
  expectRule(prompt, 'a hand-off is not a finished implementer stage', /\bhand[- ]off\b/i, /\bnot\b/i, /\b(?:finished|done|completed) implementer stage\b/i);
  expectRule(prompt, 'going back without a finished stage is refused', /(?:--back|going back|\bback\b)/i,
    /\b(?:refus|reject)\w*\b/i, /\b(?:without|needs?|requires?)\b/i, /\b(?:finished|done|completed)\b/i);
}, 120_000);

it('PIP-029/S6 Write only the spec delta the ticket needs', async () => {
  const { prompt } = await taskFor('spec-writer');
  expectRule(prompt, 'smallest spec delta the ticket needs', /\b(?:smallest|minimal|minimum)\b/i, /\bdelta\b/i, /\bticket\b/i);
  expectRule(prompt, 'no extra spec elements unless needed to write a scenario', /\b(?:no|never|do not|don't)\b/i,
    /\binvariant\b/i, /\bstate\b/i, /\bfield\b/i, /\bmessage\b/i,
    /\b(?:unless|only if)\b/i, /\b(?:scenario[^.]*cannot|scenario[^.]*needs?|needed scenario|scenario[^.]*can't)\b/i);
  expectRule(prompt, 'added or changed scenarios are provisional documentation claims', /\bscenario\w*\b/i,
    /\b(?:added|new)\b/i, /\bchanged\b/i, /\b(?:existing|current|already)\b/i, /\bbehaviour\b/i, /\bdocuments\b/,
    /\b(?:provisional|claim\w*|verif\w*)\b/i);
  expectRule(prompt, 'units new on the branch', /\b(?:new|added)\b/i, /\bunits?\b/i, /\bbranch\b/i, /\bchanged\b/);
}, 120_000);

it('PIP-029/S7 Keep skill and tool references inside the repository', async () => {
  for (const role of Object.keys(prior) as StageRole[]) {
    const { prompt } = await taskFor(role, { installed: true });
    const shared = prompt.split('Rules for every role:')[1] ?? '';
    expectRule(shared, role, /\bonly\b/i, /\bskills\b/i, /\btools\b/i,
      /\b(?:repo(?:sitory)?[^.]*ship\w*|ship\w*[^.]*repo(?:sitory)?)\b/i);
    expectRule(shared, role, /\b(?:never|do not|don't)\b/i, /\bread\b/i, /\b(?:operator's|user's) home\b/i,
      /~\/\.claude\b/, /~\/\.codex\b/, /~\/\.astro\b/,
      /\b(?:plugins? outside (?:the )?repo(?:sitory)?|outside (?:the )?repo(?:sitory)?[^.]*plugins?)\b/i);
  }
}, 120_000);

it('PIP-029/S8 Leave linked dependencies alone', async () => {
  for (const role of ['tester', 'implementer'] as const) {
    const { prompt, worktree } = await taskFor(role, {
      setup: (dir) => { configure(dir, { worktreeSetup: 'ln -s "$SPEC_MAIN_ROOT/node_modules" node_modules' }); },
    });
    expect(lstatSync(join(worktree, 'node_modules')).isSymbolicLink()).toBe(true);
    expectRule(prompt, role, /\b(?:never|do not|don't)\b/i, /\brun\b/i, /\bpackage managers?\b/i,
      /\bnpm ci\b/, /\bnpm install\b/, /\b(?:ticket )?worktree\b/i, /\bdependencies\b/i, /\b(?:linked|symlinked)\b/i, /\bmain checkout\b/i);
  }
}, 120_000);

it('PIP-029/S9 Block when an ambiguous scenario prevents judging a hand-off', async () => {
  const { task, prompt } = await taskFor('tester', {
    ticket: BUG,
    history: [done('tester'), handoff],
    setup: (dir) => {
      const file = join(dir, 'spec/modules/providers/features/PRV-002-fall-back-on-rate-limit.md');
      writeFileSync(file, readFileSync(file, 'utf8').replace('retryAfterMs = 800', "retryAfterMs is one of the providers' retry delays"));
    },
  });
  expectHandoffBrief(task);
  expectRule(prompt, 'ambiguous hand-off becomes a blocker citing the scenario',
    /\bambiguous\b/i, /\bscenario\b/i, /\b(?:test[^.]*code|code[^.]*test)\b/i,
    /\bresult: blocked\b/, /\bblocker\b/i, /\bcit\w*\b/i, /\b(?:person|human)\b/i);
}, 120_000);

it("PIP-029/S10 Block when a bug's test requires restructuring a shared test file", async () => {
  for (const history of [[], [done('tester'), handoff]]) {
    const { task, prompt } = await taskFor('tester', {
      ticket: BUG,
      sharedTest: true,
      history,
      setup: (dir) => {
        appendFileSync(join(dir, 'tickets/BUG-301.md'),
          "\nThe regression test in tests/PRV-002.test.ts cannot be written without moving the shared harness.\n");
      },
    });
    if (history.length === 0) expect(task).not.toContain("\n## Implementer's test blockers\n");
    else expectHandoffBrief(task);
    const rule = expectRule(prompt, 'unavoidable shared-test restructuring becomes a blocker naming the file',
      /\bbug\b/i, /\btest\b/i, /\b(?:cannot|can't|unable|requires?)\b/i, /\brestructur\w*\b/i, /\bshared\b/i,
      /\bresult: blocked\b/, /\bnam\w*\b[^.]*\bfile\b/i, /\bblocker\b/i, /\b(?:person|human)\b/i);
    if (history.length === 0 && !/\b(?:before|without)\b[^.]*\bhand[- ]off\b/i.test(rule)) {
      expect.soft(rule, 'the rule must not require a hand-off').not.toMatch(/\bafter\b[^.]*\bhand[- ]off\b/i);
    }
  }
}, 120_000);

it('PIP-029/S11 The tester prompt explains how to document a scenario that already passes', async () => {
  const { task, prompt } = await taskFor('tester');
  expectRule(prompt, 'eligible done proposal tester before the first implementer',
    /\b(?:done|result: done)\b/i, /\bproposals?\b/i, /\bimplementer\b/i, /\b(?:no|before|has not|without)\b/i, /\bdocuments\b/);
  expectRule(prompt, 'added or changed scenarios that pass on base',
    /\b(?:added|new)\b/i, /\bchanged\b/i, /\bscenarios?\b/i, /\bpass\w*\b/i, /\b(?:base|pre.change|before the build)\b/i);
  expectRule(prompt, 'a changed scenario needs a new or changed test',
    /\bchanged scenarios?\b/i, /\btest\b/i, /\b(?:added or changed|changed or added|new or changed)\b/i, /\bbranch\b/i);
  expectRule(prompt, 'the CLI verifies both roles\' claims on the proof tree',
    /\b(?:CLI|spec)\b/, /\bverif\w*\b/i, /\bspec-writer\b/, /\btester\b/, /\bproof (?:run|tree)\b/i);
  expect(task).toMatch(/^documents: \[\] *(?:#.*)?$/m);
}, 120_000);

import { existsSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { Out } from '../../src/cli/output';
import { parseTicket } from '../../src/core/parse/tickets';
import { gitFixture, REPO, report, validSpecWriterChecklist } from '../helpers';
import { config, g, historyEntry, invoke, read, replace, ticketPath, tree, write } from './next-waits-fixture';

const OWN = 'TASK-101';
const FOREIGN = 'TASK-102';
const FOREIGN_ERROR = 'depends_on TASK-404, which is not a ticket';
const OWN_ERROR = 'depends_on TASK-405, which is not a ticket';
const FOREIGN_SUFFIX = "(another ticket; not this stage's problem)";
const foreignWarning = (ticket: string, message: string) => `warning: ${ticket}: ${message} ${FOREIGN_SUFFIX}`;
const REVIEW = report('role: reviewer\nticket: TASK-101\nresult: done\nsummary: Review complete\nverdict: approve');
const ASK = report('role: reviewer\nticket: TASK-101\nresult: done\nsummary: One defect\nverdict: changes\nfindings: [{ cites: [PRV-001/S1], text: Keep the order, class: C6 }]');
const IMPLEMENT = report('role: implementer\nticket: TASK-101\nresult: done\nsummary: Provider selection extracted\nchanged: [PRV-001/S1]');

type Fx = ReturnType<typeof gitFixture>;

function setStage(dir: string, id: string, stage: string): void {
  replace(dir, ticketPath(id), 'status: open\nstage: null', `status: in_progress\nstage: ${stage}`);
}

function setReviewer(dir: string): void {
  setStage(dir, OWN, 'reviewer');
  replace(dir, ticketPath(OWN), 'history: []', `history:\n${historyEntry('implementer', '2026-10-27T11:00:00.000Z')}`);
}

function addForeignError(fx: Fx, { warning = true, dependsOnOwn = false } = {}): void {
  const foreign = tree(fx, FOREIGN);
  const deps = dependsOnOwn ? 'TASK-101, TASK-404' : 'TASK-404';
  const extra = warning ? '\nowner: bob' : '';
  replace(foreign, ticketPath(FOREIGN), 'history: []\n---', `history: []\ndepends_on: [${deps}]${extra}\n---`);
}

const check = (dir: string, ...args: string[]) => invoke(dir, ['check-report', 'reviewer', OWN, ...args], { stdin: REVIEW });
const advance = (dir: string) => invoke(dir, ['ticket', 'advance', OWN, '--report', '-', '--format', 'json'], { stdin: REVIEW });
const problemsOf = (out: Pick<Out, 'stdout'>): string[] => (JSON.parse(out.stdout) as { problems: string[] }).problems;

function expectForeignWarning(out: Pick<Out, 'stderr'>): void {
  expect.soft(out.stderr.split('\n')).toContain(foreignWarning(FOREIGN, FOREIGN_ERROR));
}

function tracker(dir: string): void {
  config(dir, { tickets: { adapter: 'command', command: 'node tools/tracker.cjs' } });
  write(dir, 'tools/tracker.cjs', `
const { existsSync, readFileSync } = require('node:fs');
if (process.argv[2] !== 'list' || existsSync('tools/tracker-offline')) process.exit(1);
const tickets = ['TASK-101', 'TASK-102'].map((id) => ({ id, text: readFileSync('tracker-data/' + id + '.md', 'utf8') }));
process.stdout.write(JSON.stringify({ tickets }));
`);
  for (const id of [OWN, FOREIGN]) write(dir, `tracker-data/${id}.md`, read(dir, ticketPath(id)));
}

it("PIP-030/S1 Another ticket's error does not hold a stage", async () => {
  const fx = gitFixture('spec-stage-foreign-lint', { setup: setReviewer });
  const dir = tree(fx, OWN);
  const clean = await check(dir);
  expect(clean.code, clean.stdout + clean.stderr).toBe(0);
  addForeignError(fx);

  const text = await check(dir);
  const json = await check(dir, '--format', 'json');
  const advanced = await invoke(dir, ['ticket', 'advance', OWN, '--format', 'json'], { stdin: REVIEW });
  for (const out of [text, json, advanced]) {
    expectForeignWarning(out);
    expect.soft(out.stderr.split('\n').filter((line) =>
      line.includes('ticket has fields this spec does not know: owner') && line.includes(FOREIGN_SUFFIX),
    )).toEqual([]);
    expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  }
  expect.soft(text.stdout).toBe('report ok\n');
  expect.soft(JSON.parse(json.stdout)).toMatchObject({ ok: true, problems: [] });
  expect.soft(JSON.parse(advanced.stdout)).toMatchObject({ ticket: OWN, status: 'done', problems: [] });
  const recorded = parseTicket(ticketPath(OWN), g(dir, 'show', `HEAD:${ticketPath(OWN)}`)).ticket?.data;
  expect.soft(recorded?.status).toBe('done');
  expect.soft(recorded?.history.at(-1)).toMatchObject({ role: 'reviewer', result: 'done' });
  expect.soft(recorded?.history.at(-1)?.refusals).toBeUndefined();
});

it('PIP-030/S1 A foreign finding that names the stage ticket stays a warning', async () => {
  const fx = gitFixture('spec-stage-foreign-lint-names-own', { setup: setReviewer });
  const dir = tree(fx, OWN);
  const foreign = tree(fx, FOREIGN);
  replace(foreign, ticketPath(FOREIGN), 'history: []', `history: []\nowner: &${OWN} someone`);

  const out = await check(dir);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(out.stdout).toBe('report ok\n');
  expect(out.stderr.split('\n')).toContain(foreignWarning(FOREIGN, `ticket uses the YAML anchor &${OWN}`));
});

it('PIP-030/S2 The stage still answers for its spec and its own ticket', async () => {
  for (const source of ['canonical file', 'misnamed file', 'tracker'] as const) {
    const isTracker = source === 'tracker';
    const misnamed = source === 'misnamed file';
    const ownFile = misnamed ? 'tickets/old-ticket.md' : ticketPath(OWN);
    const fx = gitFixture('spec-stage-own-lint', {
      setup(dir) {
        setReviewer(dir);
        replace(dir, ticketPath(OWN), 'history:', 'depends_on: [TASK-405]\nhistory:');
        write(dir, 'spec/notes.md', '# Notes\n');
        if (misnamed) renameSync(join(dir, ticketPath(OWN)), join(dir, ownFile));
        if (isTracker) {
          replace(dir, ticketPath(FOREIGN), 'history: []', 'history: []\ndepends_on: [TASK-101, TASK-404]\nowner: bob');
          tracker(dir);
        }
      },
    });
    const dir = isTracker ? realpathSync(fx.repo) : tree(fx, OWN);
    if (!isTracker) addForeignError(fx, { dependsOnOwn: true });
    // The errors hold an approval only: a review that asks for changes passes with the same ones (PIP-030/S8).
    const asked = await invoke(dir, ['check-report', 'reviewer', OWN, '--format', 'json'], { stdin: ASK });
    expect.soft(problemsOf(asked), source).toEqual([]);

    const checked = await check(dir, '--format', 'json');
    const advanced = await advance(dir);
    for (const out of [checked, advanced]) {
      expect.soft(out.code, `${source}: ${out.stdout + out.stderr}`).toBe(1);
      const refusal = problemsOf(out).join('\n');
      expect.soft(refusal, source).toContain('notes.md:1 L002 notes.md is not in a known place in the spec');
      const path = isTracker ? 'tracker/TASK-101.md' : ownFile;
      expect.soft(refusal, source).toContain(`${path}:11 L020 ${OWN_ERROR}`);
      if (misnamed) expect.soft(refusal).toContain('tickets/old-ticket.md:2 L020 ticket file old-ticket.md is not named TASK-101.md');
      expect.soft(refusal, source).not.toContain(FOREIGN_ERROR);
      expectForeignWarning(out);
    }
    const livePath = isTracker ? 'tracker-data/TASK-101.md' : ownFile;
    const history = parseTicket(livePath, read(dir, livePath)).ticket?.data.history;
    expect.soft(history?.some((entry) => entry.role === 'reviewer' && entry.result === 'done'), source).toBe(false);
  }
});

it('PIP-030/S3 A broken file need not declare its ticket ID', async () => {
  const fx = gitFixture('spec-stage-foreign-no-id', { setup: setReviewer });
  const dir = tree(fx, OWN);
  const foreign = tree(fx, FOREIGN);
  write(foreign, ticketPath(FOREIGN), 'This ticket mentions TASK-101 but has no frontmatter.\n');

  const out = await check(dir);
  expect.soft(out.stderr.split('\n')).toContain(foreignWarning(ticketPath(FOREIGN), 'ticket has no YAML frontmatter'));
  expect.soft(out.stdout).toBe('report ok\n');
  expect(out.code, out.stdout + out.stderr).toBe(0);
});

it('PIP-030/S5 A failed tickets command prevents a stage from passing', async () => {
  const fx = gitFixture('spec-stage-offline-tracker', { setup(dir) { setReviewer(dir); tracker(dir); } });
  const dir = realpathSync(fx.repo);
  const ready = await check(dir);
  expect(ready.code, ready.stdout + ready.stderr).toBe(0);
  write(dir, 'tools/tracker-offline', '');
  const out = await check(dir);
  expect(out.code).toBe(2);
  expect(out.stderr).toMatch(/^Unknown TASK-101\./);
  expect(out.stderr).not.toContain(FOREIGN_SUFFIX);
});

it('PIP-030/S6 A ticket file named for the stage need not declare its ID', async () => {
  for (const [frontmatter, error] of [
    ['No frontmatter.\n', 'tickets/TASK-101.md:1 L020 ticket has no YAML frontmatter'],
    ['---\nid: TASK-110\ntype: task\ntitle: Mistyped ID\nstatus: open\ntouches: [PRV-001]\n---\n', 'tickets/TASK-101.md:2 L020 ticket file TASK-101.md is not named TASK-110.md'],
  ] as const) {
    const fx = gitFixture('spec-stage-own-filename', {
      setup(dir) {
        setReviewer(dir);
        renameSync(join(dir, ticketPath(OWN)), join(dir, 'tickets/old-ticket.md'));
        write(dir, ticketPath(OWN), frontmatter);
      },
    });
    addForeignError(fx, { warning: false });

    const out = await check(realpathSync(fx.repo), '--format', 'json');
    expect.soft(out.code).toBe(1);
    const refusal = problemsOf(out).join('\n');
    expect.soft(refusal).toContain(error);
    expect.soft(refusal).not.toContain(FOREIGN_ERROR);
    expectForeignWarning(out);
    // Only the approval is held by it (PIP-030/S8).
    const asked = await invoke(realpathSync(fx.repo), ['check-report', 'reviewer', OWN, '--format', 'json'], { stdin: ASK });
    expect.soft(problemsOf(asked)).toEqual([]);
  }
});

it.each(['reviewer', 'spec-review'] as const)('PIP-030/S8 A review that asks for changes is recorded while a check is red (%s)', async (role) => {
  const id = 'PROP-201';
  const allStage = 'touch .git/all-ran; exit 1';
  const FEATURE = 'spec/modules/providers/features/PRV-001-stream-a-reply.md';
  const stages = role === 'reviewer' ? ['spec-writer', 'spec-review', 'tester', 'implementer'] : ['spec-writer'];
  const fx = gitFixture('spec-stage-red-review', {
    setup(dir) {
      config(dir, { budgets: { 'size.feature': 20 }, checkCommands: [
        'touch .git/string-ran; exit 1',
        { command: allStage, stages: 'all' },
        { command: 'touch .git/intent-ran; exit 1', stages: 'intent', protocolGlobs: ['src/**'] },
      ] });
      replace(dir, ticketPath(id), 'history: []', `history:\n${stages.map((stage, i) =>
        historyEntry(stage, `2026-10-28T10:0${i}:00.000Z`, stage === 'spec-review' ? 'approve' : 'null')).join('\n')}`);
    },
  });
  const wt = tree(fx, id);
  // Two paragraphs of Intent also keep the generated files from being built.
  write(wt, FEATURE, read(wt, FEATURE).replace('## Behaviour', `${'More text of the feature. '.repeat(60)}\n\n## Behaviour`));
  write(wt, 'src/committed.ts', 'export const committed = 1;\n');
  g(wt, 'add', '-A');
  g(wt, 'commit', '-qm', 'Grow the feature');
  expect((await invoke(wt, ['ticket', 'start', id, role])).code).toBe(0);
  const review = (verdict: string, finding = ', class: C6') => report(`role: ${role}\nticket: ${id}\nresult: done\nsummary: Read it\nverdict: ${verdict}`
    + (verdict === 'changes' ? `\nfindings: [{ cites: [PRV-001/S1], text: Keep the order${finding} }]` : ''));
  const send = (message: string) => invoke(wt, ['ticket', 'advance', id, '--report', '-', '--format', 'json'], { stdin: message });
  const ran = () => ['string', 'all', 'intent'].filter((name) => existsSync(join(fx.repo, `.git/${name}-ran`)) || existsSync(join(wt, `.git/${name}-ran`)));
  const before = read(wt, ticketPath(id));

  expect((await invoke(wt, ['check-report', role, id, '--format', 'json'], { stdin: review('changes', '') })).stdout).toContain('has no class');
  write(wt, 'src/a.ts', 'export const a = 1;\n');
  const dirty = await send(review('changes'));
  expect(dirty.code).toBe(1);
  expect(problemsOf(dirty).join('\n')).toContain('src/a.ts');
  rmSync(join(wt, 'src/a.ts'));

  const approved = await send(review('approve'));
  expect(approved.code).toBe(1);
  expect(problemsOf(approved).join('\n')).toContain('L011');
  expect(problemsOf(approved).join('\n')).toContain(`${allStage} fails (exit 1)`);
  expect(read(wt, ticketPath(id))).toBe(before);

  const recorded = await send(review('changes'));
  expect(recorded.code, recorded.stdout + recorded.stderr).toBe(0);
  expect(JSON.parse(recorded.stdout)).toMatchObject({ next: role === 'reviewer' ? 'implementer' : 'spec-writer' });
  expect(parseTicket(ticketPath(id), read(wt, ticketPath(id))).ticket?.data.history.at(-1)).toMatchObject({
    role, verdict: 'changes', findings: [{ cites: ['PRV-001/S1'], text: 'Keep the order' }],
  });
  expect(ran()).toEqual([]);
}, 120_000);

it("PIP-030/S7 A configured lint command still refuses on another ticket's error", async () => {
  const quote = (arg: string) => "'" + arg.replaceAll("'", "'\\''") + "'";
  const lint = [process.execPath, join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'src/cli/main.ts')]
    .map(quote).join(' ') + ' lint --root spec';
  const fx = gitFixture('spec-stage-configured-lint', {
    setup(dir) {
      setStage(dir, OWN, 'implementer');
      config(dir, { checkCommands: [lint], testCommand: 'cp passing.json "{report}"' });
      write(dir, 'passing.json', JSON.stringify({
        testResults: [{ assertionResults: [{ title: 'PRV-001/S1 Streams tokens', status: 'passed' }] }],
      }));
    },
  });
  const initial = await fx.spec(IMPLEMENT, 'check-report', 'implementer', OWN);
  expect(initial.code, initial.stdout + initial.stderr).toBe(0);
  addForeignError(fx, { warning: false });

  const out = await fx.spec(IMPLEMENT, 'check-report', 'implementer', OWN, '--format', 'json');
  expect(out.code, out.stdout + out.stderr).toBe(1);
  const failedCommand = problemsOf(out).find((problem) => problem.startsWith(`${lint} fails (exit 1):`));
  expect(failedCommand).toContain(`tickets/TASK-102.md:12 error L020 TASK-102: ${FOREIGN_ERROR}`);
}, 120_000);

it('PIP-004/S14 Lint must be clean when done', async () => {
  const fx = gitFixture('spec-stage-lint-summary', {
    setup(dir) {
      setStage(dir, 'PROP-201', 'spec-writer');
      replace(dir, ticketPath('PROP-201'), '\n---\n', '\nowner: bob\n---\n');
    },
  });
  const message = report('role: spec-writer\nticket: PROP-201\nresult: done\nsummary: Spec written\n' + validSpecWriterChecklist());
  const runCheck = () => fx.spec(message, 'check-report', 'spec-writer', 'PROP-201', '--format', 'json');
  const warningsOnly = await runCheck();
  expect(warningsOnly.code, warningsOnly.stdout + warningsOnly.stderr).toBe(0);
  expect(problemsOf(warningsOnly)).toEqual([]);

  addForeignError(fx);
  const first = 'wrong-place-1.md';
  const rest = [2, 3, 4, 5, 6, 7].map((n) => `wrong-place-${n}.md`);
  const error = (file: string) => `${file}:1 L002 ${file} is not in a known place in the spec`;
  write(fx.repo, `spec/${first}`, '# Notes\n');
  const one = await runCheck();
  expect.soft(one.code).toBe(1);
  expect.soft(problemsOf(one)).toEqual([`lint is not clean: ${error(first)}`]);

  for (const file of rest) write(fx.repo, `spec/${file}`, '# Notes\n');
  const many = await runCheck();
  expect.soft(many.code).toBe(1);
  expect(problemsOf(many)).toEqual([`lint is not clean: ${[first, ...rest.slice(0, 4)].map(error).join('; ')}; and 2 more`]);
});

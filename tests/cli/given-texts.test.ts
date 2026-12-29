// PIP-072: the exact texts an approving spec review gives, on the ticket of the fix-stage fixture. PRV-002/R2 of
// chat-mini is the rule the scenarios quote.
import { expect, it } from 'vitest';
import { REPO, report, validTesterMutations } from '../helpers';
import {
  CHAIN_TEST, CODE, DELAY, FALLBACK, PROP, R1, R2, S4, S4_TITLE, TEST, TIMEOUT,
  reviewRound, testFile, testOf, type Options, type Round,
} from './fix-stage-fixture';
import { briefOf, resolve } from './merge-stage-fixture';
import { commit, config, g, read, replace, ticketPath, write } from './next-waits-fixture';
import { group } from './reviewer-diff-helpers';
import { CONTRACTS } from './short-route-fixture';

const GIVEN = '- R2: At most one fallback per reply, so no chains.';
const NOTE = 'Follow-up: say it in one sentence';
const PLAIN = 'Follow-up: a third provider is not covered';
const LINE = `- PRV-002/R2: ${NOTE}`;
const REFUSED = `the implementer never changes spec files; revert ${FALLBACK}`;
const SHAPE = 'newText needs verdict approve, one cited unit no other finding gives a text for, and that unit\'s whole text';
const CLASH = 'src/clash.ts';
const S3 = 'PRV-002/S3';

const giving = (id: string, newText: string) => ({ cites: [id], text: NOTE, class: 'C9', newText });
const findings = [giving('PRV-002/R2', GIVEN), { cites: ['PRV-002/S1'], text: PLAIN, class: 'C1' }];
const MUTATIONS = validTesterMutations(S3, S4);

/** PROP-201 in the build lane, its spec review's approval with the text of PRV-002/R2 recorded last. */
const approved = (prefix: string, options: Options = {}): Round =>
  reviewRound(prefix, { lane: 'build', until: 'spec-review', approval: { findings }, ...options });
/** The first build stage, started, with its tests and code. */
async function building(prefix: string, options: Options = {}): Promise<Round> {
  const s = approved(prefix, options);
  await s.start();
  s.build();
  return s;
}
const problems = async (s: Round, extra = MUTATIONS, role = 'implementer') => (await s.check(s.done(extra, role), role)).problems;
const guidance = (brief: string) => group(brief, 'Path guidance');
const onMain = (s: Round, message: string, edit: (dir: string) => string) => commit(s.fx.repo, message, edit(s.fx.repo));
const editMain = (from: string, to: string) => (dir: string) => { replace(dir, FALLBACK, from, to); return FALLBACK; };
/** The review that asks for one fix, which the fix stage answers next. */
const asked = (s: Round, finding: object) => s.record('reviewer', { verdict: 'changes', findings: [{ class: 'C9', text: 'Fix this', ...finding }] });

it('PIP-072/S1 The build stage writes a given text', async () => {
  const s = await building('given-s1');
  s.spec(R2, GIVEN);
  const before = g(s.wt, 'rev-parse', 'HEAD');
  expect(await s.accept(s.done(MUTATIONS))).toMatchObject({ status: 'open', next: 'reviewer' });
  expect(g(s.wt, 'rev-parse', 'HEAD^')).toBe(before);
  expect(s.committed()).toEqual(expect.arrayContaining([FALLBACK, CODE, TEST]));
  expect(g(s.wt, 'show', `HEAD:${FALLBACK}`)).toContain(GIVEN);

  const left = await building('given-s1-left');
  expect(await problems(left)).toEqual([]);
}, TIMEOUT);

it('PIP-072/S1 The build stage writes a given text: a later fix stage writes it beside the cited rule', async () => {
  const s = approved('given-s1-fix', { until: undefined, findings: [{ cites: ['PRV-002/R1'], spec: true }] });
  await s.start();
  s.code();
  s.strengthen();
  s.spec(R1, R1.replace('is used', 'answers'));
  s.spec(R2, GIVEN);
  expect(await s.accept(s.done(MUTATIONS))).toMatchObject({ status: 'open', next: 'reviewer' });
  expect(s.history().at(-1)).toMatchObject({ role: 'implementer', result: 'done' });
}, TIMEOUT);

it('PIP-072/S2 Any other spec change stays refused', async () => {
  const s = await building('given-s2');
  s.spec(R2, GIVEN);
  const exact = read(s.wt, FALLBACK);
  // The exact text alone is accepted, so each refusal below is of what differs from it.
  expect(await problems(s)).toEqual([]);
  s.spec(GIVEN, GIVEN.replace('one fallback', 'one single fallback'));
  expect(await problems(s)).toContain(REFUSED);
  write(s.wt, FALLBACK, exact);
  s.spec(R1, `${R1} at all`);
  expect(await problems(s)).toContain(REFUSED);

  // Its own text, written into the finding of the ticket's file first.
  const own = '- R2: As many fallbacks as it takes.';
  write(s.wt, FALLBACK, exact.replace(GIVEN, own));
  replace(s.wt, ticketPath(PROP), GIVEN, own);
  expect(await problems(s)).toContain(REFUSED);
}, TIMEOUT);

it('PIP-072/S2 Any other spec change stays refused: protected files and a later spec review', async () => {
  const locked = approved('given-s2-protected');
  onMain(locked, 'Protect the feature', (dir) => { config(dir, { protectedGlobs: [FALLBACK] }); return 'spec/config.json'; });
  await locked.start();
  locked.build();
  locked.spec(R2, GIVEN);
  expect(await problems(locked)).toEqual([`protected files may not change: revert ${FALLBACK}`]);

  const later = approved('given-s2-later');
  later.record('spec-writer');
  later.record('spec-review', { verdict: 'approve', findings: [findings[1]] });
  await later.start();
  later.build();
  later.spec(R2, GIVEN);
  expect(await problems(later)).toContain(REFUSED);

  const again = approved('given-s2-again');
  again.record('spec-writer');
  again.record('spec-review', { verdict: 'changes', findings: [findings[1]] });
  // A round recorded without its spec review: the latest done one still asked for changes.
  again.record('implementer', { lane: 'build' }, { [CODE]: `export const ${DELAY};\n` });
  asked(again, { cites: [S4] });
  await again.start();
  again.code();
  again.spec(R2, GIVEN);
  expect(await problems(again)).toContain(REFUSED);
}, TIMEOUT);

/** The approval, after which the branch and main each changed one source file, with whatever main changed besides. */
async function clashing(prefix: string, edit?: (dir: string) => string): Promise<Round> {
  const s = approved(prefix, { files: { [CLASH]: 'original\n' } });
  write(s.wt, CLASH, 'ticket\n');
  commit(s.wt, 'Ticket side', CLASH);
  write(s.fx.repo, CLASH, 'base\n');
  commit(s.fx.repo, 'Main side', CLASH, ...(edit ? [edit(s.fx.repo)] : []));
  await s.start();
  resolve(s.wt, CLASH, 'ticket\nbase\n');
  return s;
}
/** Records the merge stage and its review, and starts the build stage; gives that stage's brief. */
async function merged(s: Round): Promise<string> {
  expect(await s.accept(s.done())).toMatchObject({ next: 'reviewer' });
  await s.start('reviewer');
  expect(await s.accept(s.done('verdict: approve', 'reviewer'))).toMatchObject({ next: 'implementer' });
  const brief = briefOf(await s.start());
  s.build();
  return brief;
}

it.each([
  'PIP-072/S2 Any other spec change stays refused: a merge stage gets nothing from the text',
  'PIP-060/S12 The merge stage may change the conflicting files, whoever owns them, but not write a given text',
])('%s', async () => {
  const s = await clashing('given-s2-merge');
  s.spec(R2, GIVEN);
  expect(await problems(s, '')).toEqual([REFUSED]);
  s.spec(GIVEN, R2);
  // The same edit is open to the build stage that follows, so the refusal was the merge stage's.
  await merged(s);
  s.spec(R2, GIVEN);
  expect(await problems(s)).toEqual([]);
}, TIMEOUT);

it('PIP-072/S3 Where the lane has a tester, the tester writes it', async () => {
  const s = approved('given-s3', { lane: undefined });
  await s.start('tester');
  write(s.wt, TEST, testFile(testOf(S4_TITLE, [CODE, DELAY])));
  write(s.wt, CHAIN_TEST, testFile(testOf('PRV-002/S3 Fallback provider also rate-limits', [CODE, DELAY])));
  s.spec(R2, GIVEN);
  expect(await problems(s, MUTATIONS, 'tester')).toEqual([]);

  const implementer = approved('given-s3-implementer', { lane: undefined, until: 'tester' });
  await implementer.start();
  implementer.code();
  implementer.spec(R2, GIVEN);
  expect(await problems(implementer, '')).toContain(REFUSED);
}, TIMEOUT);

/** The text of PRV-002/S1 as chat-mini has it, with one step more. */
function longerS1(s: Round): { old: string; text: string } {
  const old = /### S1: [\s\S]*?(?=\n\n###)/.exec(read(s.wt, FALLBACK))?.[0] ?? '';
  expect(old).toContain('### S1: ');
  return { old, text: `${old}\nAnd the reply says so` };
}

it('PIP-072/S3 Where the lane has a tester, the tester writes it: a changed scenario needs its failing test', async () => {
  const { text, old } = longerS1(reviewRound('given-s3-source', { until: 'spec-review' }));
  const s = approved('given-s3-scenario', { lane: undefined, approval: { findings: [giving('PRV-002/S1', text)] } });
  await s.start('tester');
  write(s.wt, TEST, testFile(testOf(S4_TITLE, [CODE, DELAY])));
  write(s.wt, CHAIN_TEST, testFile(testOf('PRV-002/S3 Fallback provider also rate-limits', [CODE, DELAY])));
  s.spec(old, text);
  const without = await problems(s, MUTATIONS, 'tester');
  expect(without.join('\n')).not.toContain(FALLBACK);
  expect(without.join('\n')).toContain('PRV-002/S1');
}, TIMEOUT);

it('PIP-072/S3 Where the lane has a tester, the tester writes it: rules and uncovered scenarios in the docs lane', async () => {
  const { text, old } = longerS1(reviewRound('given-s3-docs-source', { until: 'spec-review' }));
  const contract = '### providers.ProviderId';
  for (const uncovered of [['PRV-002/S1'], [S4]]) {
    const s = approved('given-s3-docs', { lane: 'docs', approval: {
      uncoveredScenarios: uncovered, findings: [...findings, giving('PRV-002/S1', text)],
    } });
    expect(read(s.wt, CONTRACTS)).toContain(contract);
    await s.start('tester');
    s.spec(R2, GIVEN);
    expect((await problems(s, '', 'tester')).join('\n')).not.toContain(FALLBACK);
    s.spec(old, text);
    const both = (await problems(s, '', 'tester')).join('\n');
    if (uncovered.includes(S4)) expect(both).toContain(`revert ${FALLBACK}`);
    else expect(both).not.toContain(FALLBACK);
  }
}, TIMEOUT);

it('PIP-072/S4 A text is given whole, for one unit, on an approval', async () => {
  const s = reviewRound('given-s4', { until: 'spec-review' });
  s.record('spec-writer');
  await s.start('spec-review');
  const review = (verdict: string, ...given: object[]) =>
    s.done(`verdict: ${verdict}\nfindings: ${JSON.stringify(given)}`, 'spec-review');
  const good = giving('PRV-002/R2', GIVEN);
  for (const [name, message] of [
    ['changes', review('changes', good)],
    ['two cites', review('approve', { ...good, cites: ['PRV-002/R2', 'PRV-002/R1'] })],
    ['another number', review('approve', giving('PRV-002/R2', GIVEN.replace('R2', 'R3')))],
    ['two texts for one unit', review('approve', good, giving('PRV-002/R2', '- R2: One fallback.'))],
    ['a second rule', review('approve', giving('PRV-002/R2', `${GIVEN}\n- R9: Another.`))],
    ['a unit not in the spec', review('approve', giving('PRV-002', '# A feature'))],
  ] as const) expect.soft((await s.check(message, 'spec-review')).problems, name).toEqual([SHAPE]);
  expect(await s.check(review('approve', good), 'spec-review')).toMatchObject({ ok: true, problems: [] });
  await s.accept(review('approve', good));
  expect(s.history().at(-1)).toMatchObject({ role: 'spec-review', findings: [good] });

  const reviewer = reviewRound('given-s4-reviewer');
  reviewer.record('implementer', { reviewRequired: true });
  await reviewer.start('reviewer');
  const message = reviewer.done(`verdict: approve\nfindings: ${JSON.stringify([good])}`, 'reviewer');
  expect((await reviewer.check(message, 'reviewer')).problems).toEqual([SHAPE]);
}, TIMEOUT);

it('PIP-003/S23 A finding may give a spec text', async () => {
  const s = reviewRound('given-pip003', { until: 'spec-review' });
  s.record('spec-writer');
  await s.start('spec-review');
  const review = (newText: string) => report(`role: spec-review\nticket: ${PROP}\nresult: done\nsummary: Read the delta\nverdict: approve\n`
    + `findings: [{ cites: [PRV-002/R2], text: "${NOTE}", class: C1, newText: ${newText} }]`);
  expect(await s.check(review(JSON.stringify(GIVEN)), 'spec-review')).toMatchObject({ ok: true, report: { findings: [{ newText: GIVEN }] } });
  for (const wrong of ['true', '""']) {
    expect((await s.check(review(wrong), 'spec-review')).problems).toEqual([expect.stringMatching(/^report findings: /)]);
  }
}, TIMEOUT);

it('PIP-072/S5 The briefs show the texts, and the reviewer sees which were written', async () => {
  // A text that holds a fence cannot close its own.
  const s1 = longerS1(reviewRound('given-s5-source', { until: 'spec-review' }));
  const fencing = `${s1.old}\n\n\`\`\`text\nquoted\n\`\`\``;
  const s = approved('given-s5', { approval: { findings: [...findings, giving('PRV-002/S1', fencing)] } });
  const brief = briefOf(await s.start());
  const texts = group(brief, 'Spec review findings');
  expect(texts).toContain(`${LINE}\n\n\`\`\`text\n${GIVEN}\n\`\`\``);
  expect(texts).toContain(`\n\`\`\`\`text\n${fencing}\n\`\`\`\``);
  expect(texts).toMatch(/exactly/);
  expect(texts).toMatch(/nothing else/);
  expect(guidance(brief)).toContain('PRV-002/R2');
  expect(guidance(brief)).not.toMatch(/Spec paths are excluded/);
  expect(brief).not.toContain(PLAIN);

  s.build();
  s.spec(R2, GIVEN);
  expect(await s.accept(s.done(MUTATIONS))).toMatchObject({ next: 'reviewer' });
  const review = briefOf(await s.start('reviewer'));
  const shown = group(review, 'Spec review findings');
  expect(shown).toContain(`- PRV-002/R2 (written as given): ${NOTE}\n\n\`\`\`text\n${GIVEN}\n\`\`\``);
  expect(shown).toContain(`- PRV-002/S1 (not written): ${NOTE}`);
  expect(review).not.toContain(PLAIN);
  expect(JSON.stringify(s.history())).toContain(PLAIN);
}, TIMEOUT);

it('PIP-072/S5 The briefs show the texts, and the shipped prompts say what each role does with them', () => {
  const prompt = (role: string) => read(REPO, `roles/${role}.md`);
  expect(prompt('spec-review')).toMatch(/"Follow-up:" finding only needs other words in one unit, give them as `newText`/);
  for (const role of ['implementer', 'tester']) expect(prompt(role)).toMatch(/a text your brief gives[^.]*may be written into the spec/);
  expect(prompt('reviewer')).toMatch(/judge each text marked "\(written as given\)" with the diff/);
  expect(prompt('reviewer')).toMatch(/A text not written is by itself no reason for `changes`/);
});

const MAIN_R2 = '- R2: One fallback per reply, and main says so.';
function expectLapsed(brief: string): void {
  expect(brief).toContain('## Path guidance');
  expect(brief).not.toContain('## Spec review findings');
  expect(brief).not.toContain(NOTE);
  expect(guidance(brief)).not.toContain('PRV-002/R2');
}

it('PIP-072/S6 A text lapses once its unit has changed: only other units of the file changed', async () => {
  const s = approved('given-s6-other');
  onMain(s, 'Main rewords R1', editMain(R1, `${R1} at all`));
  expect(briefOf(await s.start())).toContain(LINE);
  expect(read(s.wt, FALLBACK)).toContain(`${R1} at all`);
  s.build();
  s.spec(R2, GIVEN);
  expect(await problems(s)).toEqual([]);
}, TIMEOUT);

it('PIP-072/S6 A text lapses once its unit has changed', async () => {
  const s = approved('given-s6-sync');
  const live = briefOf(await approved('given-s6-live').start());
  expect(live).toContain(LINE);
  onMain(s, 'Main rewords R2', editMain(R2, MAIN_R2));
  expectLapsed(briefOf(await s.start()));
  s.build();
  s.spec(MAIN_R2, GIVEN);
  expect(await problems(s)).toContain(REFUSED);

  const clash = await clashing('given-s6-merge', editMain(R2, MAIN_R2));
  expectLapsed(await merged(clash));
  clash.spec(MAIN_R2, GIVEN);
  expect(await problems(clash)).toContain(REFUSED);
}, TIMEOUT);

it('PIP-072/S6 A text lapses once its unit has changed: by a fix stage, or by a renumbering', async () => {
  const fixed = '- R2: One fallback per reply, as the review asked.';
  const s = approved('given-s6-fix', { until: undefined, findings: [{ cites: ['PRV-002/R2'], spec: true }] });
  expect(briefOf(await s.start())).toContain(LINE);
  s.code();
  s.strengthen();
  s.spec(R2, fixed);
  expect(await s.accept(s.done(MUTATIONS))).toMatchObject({ next: 'reviewer' });
  await s.start('reviewer');
  await s.accept(s.done('verdict: changes\nfindings: [{ cites: [PRV-002/R1], class: C9, text: "Fix the code" }]', 'reviewer'));
  expectLapsed(briefOf(await s.start()));
  write(s.wt, CODE, `${read(s.wt, CODE)}export const fixed = true;\n`);
  s.spec(fixed, GIVEN);
  expect(await problems(s)).toContain(REFUSED);

  const ours = '- R3: The reply names its fallback.';
  const theirs = '- R3: Main counts each fallback.';
  const given = '- R3: The reply gives the name of its fallback.';
  const added = (rule: string) => (text: string) => text.replace(R2, `${R2}\n${rule}`);
  const renumbered = approved('given-s6-renumbered', { written: added(ours), approval: { findings: [giving('PRV-002/R3', given)] } });
  onMain(renumbered, 'Main adds R3', editMain(R2, `${R2}\n${theirs}`));
  expect(briefOf(await renumbered.start())).not.toContain(NOTE);
  expect(read(renumbered.wt, FALLBACK)).toContain(theirs);
  expect(read(renumbered.wt, FALLBACK)).toContain(ours.replace('R3', 'R4'));
  renumbered.build();
  renumbered.spec(theirs, given);
  expect(await problems(renumbered)).toContain(REFUSED);
}, TIMEOUT);

it('PIP-005/S17 a spec file is refused, but not for the given text of PIP-072/S1', async () => {
  const s = await building('given-pip005');
  s.spec(R2, GIVEN);
  expect(await s.check(s.done(MUTATIONS))).toMatchObject({ ok: true, problems: [] });
  s.spec(R1, `${R1} at all`);
  expect(await problems(s)).toContain(REFUSED);
}, TIMEOUT);

it('PIP-061/S3 Without a spec finding the spec stays closed, but for the given text in the build lane', async () => {
  const s = approved('given-pip061', { until: undefined, findings: [{ cites: [S4], tests: true }] });
  await s.start();
  s.code();
  s.strengthen();
  s.spec(R2, GIVEN);
  expect(await s.accept(s.done(MUTATIONS))).toMatchObject({ status: 'open', next: 'reviewer' });
  expect(g(s.wt, 'show', `HEAD:${FALLBACK}`)).toContain(GIVEN);
}, TIMEOUT);

it('PIP-017/S26 The task lists the paths its role owns, and the unit of a given text', async () => {
  const build = approved('given-pip017');
  const tester = approved('given-pip017-tester', { lane: undefined });
  for (const [s, role] of [[build, 'implementer'], [tester, 'tester']] as const) {
    const text = guidance(briefOf(await s.start(role)));
    expect.soft(text, role).toContain('PRV-002/R2');
    expect.soft(text, role).toContain('tests/**');
  }
  // The full lane's implementer may not write it, so its task names no unit.
  const full = approved('given-pip017-full', { lane: undefined, until: 'tester' });
  expect(guidance(briefOf(await full.start()))).not.toContain('PRV-002/R2');
}, TIMEOUT);

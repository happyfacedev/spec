import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitFixture, report } from '../helpers';
import { documentationStage, PRV, SET, TICKET } from './documents-fixture';
import { approved, commit, entry, gitOk, put, setTicket, withHistory } from './stage-selection-fixture';

const TIMEOUT = 120_000;
const REVIEWER_HEADING = 'Marked documented by the tester; confirm each describes behaviour the base already had';
const DOCUMENTED = 'documents current behaviour, so its test must pass now';

function group(text: string, title: string) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.replace(/^#+ /, '') === title);
  return start === -1 ? '' : lines.slice(start + 1).join('\n').split(/\n#+ /)[0]?.trim() ?? '';
}

async function brief(fx: ReturnType<typeof gitFixture>, role: string) {
  const out = await fx.spec('', 'brief', role, TICKET);
  expect(out.code, out.stderr).toBe(0);
  expect(out.stdout).toContain(`Brief · ${role} · ${TICKET}`);
  return out.stdout;
}

it('PIP-014/S8 The tester is told which new scenarios document today\'s behaviour', async () => {
  const mixed = await documentationStage({ addedOnly: true, writer: [SET] });
  const first = group(await brief(mixed.fx, 'tester'), 'New in the spec');
  expect(first).toContain('- PRV-001/S4 Streams from gemini (added)');
  expect(first).toContain(`- SET-001/S4 Enable gemini (added; ${DOCUMENTED})`);

  const superseded = await documentationStage({ addedOnly: true, writer: [SET], history: [entry('spec-writer'), approved] });
  const next = group(await brief(superseded.fx, 'tester'), 'New in the spec');
  expect(next).toContain('- SET-001/S4 Enable gemini (added)');
  expect(next).not.toContain(DOCUMENTED);

  const all = await documentationStage({ writer: [PRV, SET] });
  const allNew = group(await brief(all.fx, 'tester'), 'New in the spec');
  expect.soft(allNew.split('\n')[0]).toBe("This ticket's spec stage added or changed these, compared with main. They document behaviour the code already has: write a test for each, and each must pass now.");
  expect.soft(allNew).not.toContain('at least one must fail now');
  const changedSettings = await documentationStage({ settingsOnly: true, writer: [SET] });
  const changed = group(await brief(changedSettings.fx, 'tester'), 'New in the spec');
  expect(changed).toContain(`- SET-001/S4 Enable gemini (changed; ${DOCUMENTED})`);
}, TIMEOUT);

it('PIP-014/S8 A docs tester gets only the uncovered test instructions after the spec delta', async () => {
  const stage = await documentationStage({ addedOnly: true, writer: [SET], docsUncovered: [PRV], seedRunning: true });
  const text = await brief(stage.fx, 'tester');
  const delta = group(text, 'New in the spec');
  expect.soft(delta).toContain('- PRV-001/S4 Streams from gemini');
  expect.soft(delta).toContain('- SET-001/S4 Enable gemini');
  expect.soft(delta).not.toMatch(/write (?:their tests|a test for each)|at least one must fail now/i);
  const sections = [...text.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
  const start = sections.indexOf('New in the spec');
  expect.soft(sections.slice(start, start + 3)).toEqual(['New in the spec', 'Uncovered scenarios', 'Features in scope']);
  const uncovered = group(text, 'Uncovered scenarios');
  expect.soft(uncovered.split('\n').filter(Boolean)).toEqual([
    'Write passing tests for these scenarios on the existing code.', '- PRV-001/S4',
  ]);
}, TIMEOUT);

it('PIP-014/S11 The reviewer sees the tester\'s verified declarations', async () => {
  const writerOnly = 'PRV-001/S5';
  const firstTester = entry('tester', { documents: [writerOnly] });
  const tester = entry('tester', { documents: [PRV, SET] });
  for (const [history, visible] of [
    [[firstTester, tester], true],
    [[firstTester, tester, entry('implementer')], true],
    [[firstTester, tester, entry('implementer'), entry('tester')], true],
    [[firstTester, tester, entry('implementer'), entry('spec-writer'), approved], false],
    [[firstTester, entry('tester', { documents: [] })], false],
  ] as const) {
    const stage = await documentationStage({ role: 'reviewer', writer: [writerOnly], extra: true, seedRunning: true, history: [...history] });
    const text = await brief(stage.fx, 'reviewer');
    if (!visible) expect.soft(text).not.toContain(REVIEWER_HEADING);
    else {
      expect.soft(text).toContain(REVIEWER_HEADING);
      const declarations = group(text, REVIEWER_HEADING);
      expect.soft(declarations).toContain(PRV);
      expect.soft(declarations).toContain(SET);
      expect.soft(declarations).not.toContain(writerOnly);
    }
  }
}, TIMEOUT);

const TOKEN_HEADING = 'Token check: candidates for documents';
const PROVIDERS = 'spec/modules/providers/features/PRV-001-stream-a-reply.md';
const SETTINGS = 'spec/modules/settings/features/SET-001-enable-providers.md';

function replace(root: string, file: string, edits: [string, string][]) {
  const path = join(root, file);
  let text = readFileSync(path, 'utf8');
  for (const [before, after] of edits) {
    expect(text).toContain(before);
    text = text.replace(before, after);
  }
  put(root, file, text);
  expect(readFileSync(path, 'utf8')).toBe(text);
}

const candidates = (text: string) => [...group(text, TOKEN_HEADING).matchAll(/^\s*-\s+([A-Z]+-\d+\/S\d+)\b/gm)]
  .map(([, id]) => id);

it('PIP-014/S12 The spec review gets a token check when the writer lists no documents', async () => {
  const candidate = 'PRV-001/S1';
  for (const writerDocs of [[], [candidate]]) {
    const fx = gitFixture('token-check-candidates', {
      setup(dir) { setTicket(dir, TICKET, (source) => withHistory(source, [entry('spec-writer', { documents: writerDocs })])); },
    });
    gitOk(fx, 'switch', '-qc', 'ticket/' + TICKET);
    replace(fx.repo, PROVIDERS, [
      ['is emitted twice, with "Hel" then "lo"', 'is emitted two times, with "Hel" then "lo"'],
      ['retryAfterMs 500', 'retryAfterMs 900'],
      ['contains "sk-claude-secret" (INV-002)', 'contains "another-secret" (INV-002)'],
    ]);
    replace(fx.repo, SETTINGS, [
      ['never called (INV-001)', 'never called (INV-002)'],
      ['### S1: Enable\n', '### S1: Enable a provider\n'],
    ]);
    commit(fx, 'Write candidate and non-candidate scenario edits');
    const text = await brief(fx, 'spec-review');
    if (writerDocs.length) expect.soft(text).not.toContain(TOKEN_HEADING);
    else expect.soft(candidates(text)).toEqual([candidate]);
  }
}, TIMEOUT);

it('PIP-014/S14 The token check still flags a scenario with a step added or removed', async () => {
  const step = 'And the setting stays disabled\n';
  const fx = gitFixture('token-check-step-count', {
    setup(dir) {
      setTicket(dir, TICKET, (source) => withHistory(source, [entry('spec-writer')]));
      const last = 'And "claude" is never called (INV-001)\n';
      replace(dir, SETTINGS, [[last, last + step]]);
    },
  });
  gitOk(fx, 'switch', '-qc', 'ticket/' + TICKET);
  const last = 'And the reply\'s conversation.Message.content is "Hello"\n';
  replace(fx.repo, PROVIDERS, [[last, last + 'And the stream finishes\n']]);
  replace(fx.repo, SETTINGS, [[step, '']]);
  commit(fx, 'Add and remove token-free steps');
  expect(candidates(await brief(fx, 'spec-review')).sort()).toEqual(['PRV-001/S1', 'SET-001/S2']);
}, TIMEOUT);

it("PIP-001/S36 A finding against a tester's documented scenario goes back to the spec-writer", async () => {
  for (const [cited, tests, next] of [[PRV, false, 'spec-writer'], [PRV, true, 'spec-writer'], [SET, false, 'implementer']] as const) {
    const stage = await documentationStage({
      role: 'reviewer', writer: [SET], history: [entry('tester', { documents: [PRV] }), entry('implementer')],
    });
    const text = await brief(stage.fx, 'reviewer');
    expect.soft(group(text, REVIEWER_HEADING)).toContain(PRV);
    expect.soft(group(text, REVIEWER_HEADING)).not.toContain(SET);
    const findings = [
      { cites: [cited], text: 'The test misses a relevant case', class: 'C6' },
      ...(tests ? [{ cites: ['PRV-001/S2'], text: 'Cover the rate-limit branch', class: 'C6', tests: true }] : []),
    ];
    const reviewed = await stage.fx.spec(report(`role: reviewer\nticket: ${TICKET}\nresult: done\nsummary: Review improvements\nverdict: changes\nfindings: ${JSON.stringify(findings)}`), 'ticket', 'advance', TICKET, '--format', 'json');
    expect.soft(reviewed.code, reviewed.stderr).toBe(0);
    expect.soft(JSON.parse(reviewed.stdout)).toMatchObject({ next, problems: [] });
    expect.soft(stage.fx.ticket(TICKET)?.history.at(-1)).toMatchObject({ role: 'reviewer', verdict: 'changes', findings });
  }
}, TIMEOUT);

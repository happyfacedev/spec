// PIP-012/S21, R10 and PIP-013/S1..S7: the neighbours' scenarios in a brief, and what is cut first
// when a brief is over its budget. Run on chat-mini: PROP-201 touches providers.ProviderId, PRV-001
// and SET-001, so its impact re-verifies CNV-001, CNV-003, PRV-003 (features), INV-001 (an
// invariant) and UI-001 (a screen with no scenarios), in that order.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUDGETS, type BriefInput, buildBrief, estimateTokens } from '../../src/core/brief';
import { parseTicket } from '../../src/core/parse/tickets';
import { FIXTURE_SPEC, fixtureFile, fixtureWith, loadFixture } from '../helpers';
import { config } from '../cli/next-waits-fixture';
import { advisoryBranch } from '../cli/sync-renumber-fixture';

const fx = loadFixture();
const brief = (role: string, id: string, extra: Partial<BriefInput> = {}) => buildBrief({ ...fx, role, id, ...extra });
const groupsOf = (text: string) => text.split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3));
/** The text of one `## ` group, without its heading. */
const group = (text: string, name: string) => new RegExp(`(?:^|\\n)## ${name}\\n([\\s\\S]*?)(?=\\n## |$)`).exec(text)?.[1] ?? '';
/** The brief without its `## Neighbours` group. */
const withoutNeighbours = (text: string) => text.replace(/\n## Neighbours\n[\s\S]*?(?=\n## )/, '');
const ROLES = ['spec-writer', 'implementer', 'tester', 'reviewer'];
const INTRO = 'These features use what this ticket changes, and the ticket does not touch them. Keep these scenarios true.';
/** PIP-013/R4: the cut neighbours are named in one line. */
const cutLine = (...ids: string[]) => `Cut to fit the budget; run \`spec show <ID>\`: ${ids.join(', ')}`;

/** One scenario of a chat-mini feature as the feature file stores it, with its heading two levels lower. */
function scenario(file: string, n: number): string {
  const text = readFileSync(join(FIXTURE_SPEC, 'modules', file), 'utf8');
  const rest = text.slice(text.indexOf(`### S${n}:`));
  const next = rest.slice(4).search(/\n#{2,3} /);
  return `##${(next === -1 ? rest : rest.slice(0, next + 4)).trimEnd()}`;
}
const CNV001 = 'conversation/features/CNV-001-send-a-message.md';
const CNV003 = 'conversation/features/CNV-003-export-to-markdown.md';
const PRV003 = 'providers/features/PRV-003-track-token-usage.md';

/** A proposal that touches only CNV-003, whose impact reaches no other feature. */
function lonely(): Pick<BriefInput, 'tickets'> {
  const text = '---\nid: PROP-299\ntype: proposal\ntitle: Touch the export only\nstatus: open\nstage: null\ntouches: [CNV-003]\nviolates: []\nchanged: []\nquestions: []\nhistory: []\n---\nChange the export.\n';
  const parsed = parseTicket('tickets/PROP-299.md', text).ticket;
  if (!parsed) throw new Error('ticket does not parse');
  return { tickets: { ...fx.tickets, tickets: [...fx.tickets.tickets, parsed] } };
}

describe('PIP-012 neighbours in a brief', () => {
  it("PIP-012/S21 The neighbours' scenarios", () => {
    const text = brief('tester', 'PROP-201');
    const groups = groupsOf(text);
    expect(groups.slice(-2)).toEqual(['Neighbours', 'Expand']);
    const neighbours = group(text, 'Neighbours');
    expect(neighbours.startsWith(INTRO)).toBe(true);

    // The features graph.Impact.reverify flags, in its order, each with its scenarios as the feature has them.
    const cnv001 = neighbours.indexOf('### CNV-001: Send a message\n');
    const cnv003 = neighbours.indexOf('### CNV-003: Export a conversation to Markdown\n');
    const prv003 = neighbours.indexOf('### PRV-003: Track token usage per message\n');
    expect(cnv001).toBeGreaterThan(0);
    expect(cnv003).toBeGreaterThan(cnv001);
    expect(prv003).toBeGreaterThan(cnv003);
    const s1 = neighbours.indexOf(scenario(CNV001, 1));
    const s2 = neighbours.indexOf(scenario(CNV001, 2));
    expect(s1).toBeGreaterThan(cnv001);
    expect(s2).toBeGreaterThan(s1);
    expect(s2).toBeLessThan(cnv003);
    expect(neighbours).toContain('##### S1: Send to active provider\nGiven providers.ProviderConfig has "claude" as the active and enabled provider');
    for (const n of [1, 2]) expect(neighbours.indexOf(scenario(CNV003, n))).toBeGreaterThan(cnv003);
    expect(neighbours.indexOf(scenario(PRV003, 1))).toBeGreaterThan(prv003);
    // Headings sit two levels lower than in the feature file.
    expect(neighbours).not.toMatch(/^### S\d/m);

    // A screen with no scenarios, an invariant, a feature the ticket touches and one it only must change are not neighbours.
    // Scenarios are quoted as stored, and CNV-001/S2 cites (INV-001) in a step: only the units' own sections are absent.
    expect(neighbours).not.toMatch(/^### UI-001\b/m);
    expect(neighbours).not.toMatch(/^### INV-001\b/m);
    expect(neighbours).toContain('And "claude" is never called (INV-001)');
    expect(neighbours).not.toMatch(/^### (PRV-001|SET-001|PRV-002|SET-002|CNV-002)\b/m);
  });

  it("PIP-012/S21 The neighbours' scenarios stay whole after the advice is cut", async () => {
    const s = advisoryBranch();
    const before = (await s.brief()).stdout;
    const fullNeighbours = group(before, 'Neighbours');
    expect(fullNeighbours).toContain(scenario(CNV001, 1));
    expect(fullNeighbours).toContain(scenario(CNV001, 2));
    expect(fullNeighbours).not.toContain('### UI-001');
    s.add();
    const expanded = (await s.brief()).stdout;
    expect.soft(group(expanded, 'IDs in flight')).toContain('SET-001/S4 (PROP-202)');
    const limit = estimateTokens(before) + 1;
    expect.soft(estimateTokens(expanded)).toBeGreaterThan(limit);
    config(s.fx.repo, { budgets: { 'brief.spec-writer': limit } });
    const text = (await s.brief()).stdout;
    expect(estimateTokens(text)).toBeLessThanOrEqual(limit);
    expect(groupsOf(text).slice(-2)).toEqual(['Neighbours', 'Expand']);
    expect(groupsOf(text)).not.toContain('IDs in flight');
    expect(group(text, 'Neighbours')).toBe(fullNeighbours);
  }, 60_000);

  it('PIP-012/S21 Every role\'s brief for a proposal or a bug holds the same group', () => {
    for (const id of ['PROP-201', 'BUG-301']) {
      const tester = group(brief('tester', id), 'Neighbours');
      expect(tester, id).not.toBe('');
      for (const role of ROLES) {
        const text = brief(role, id);
        expect(group(text, 'Neighbours'), `${role} ${id}`).toBe(tester);
        expect(groupsOf(text).at(-1)).toBe('Expand');
        expect(groupsOf(text).at(-2), `${role} ${id}`).toBe('Neighbours');
      }
    }
    // BUG-301 violates PRV-002/S3: only CNV-003 reads what it changes.
    const bug = group(brief('tester', 'BUG-301'), 'Neighbours');
    expect(bug).toContain('### CNV-003: Export a conversation to Markdown\n');
    expect(bug).not.toContain('### CNV-001');
    expect(bug).not.toMatch(/^### UI-001\b/m);
  });

  it('PIP-012/S21 A task, a unit, or a ticket whose impact reaches no other feature has no Neighbours', () => {
    for (const role of ROLES) {
      expect(groupsOf(brief(role, 'TASK-102')), role).not.toContain('Neighbours');
      expect(groupsOf(brief(role, 'providers.RateLimited')), role).not.toContain('Neighbours');
      expect(groupsOf(buildBrief({ ...fx, ...lonely(), role, id: 'PROP-299' })), role).not.toContain('Neighbours');
    }
    // The control: the same ticket gives every role a brief with the other groups.
    expect(groupsOf(buildBrief({ ...fx, ...lonely(), role: 'tester', id: 'PROP-299' }))).toContain('Features in scope');
  });

  it('PIP-012/S2 The groups each role gets: Neighbours come just before Expand, after the role\'s own last group', () => {
    const after: Record<string, string> = { 'spec-writer': 'Case checklist', implementer: 'Terms', tester: 'Terms', reviewer: 'Diff' };
    for (const role of ROLES) {
      const diff = role === 'reviewer' ? { diff: { base: 'main', paths: ['src/**'], text: '+const a = 1;', error: null } } : {};
      const groups = groupsOf(brief(role, 'PROP-201', diff));
      expect(groups.slice(-2), role).toEqual(['Neighbours', 'Expand']);
      expect(groups.indexOf(after[role] ?? ''), role).toBe(groups.length - 3);
    }
  });
});

describe('PIP-013 budgets', () => {
  it('PIP-013/S1 The default budgets', () => {
    expect(BUDGETS).toEqual({ 'spec-writer': 10_000, implementer: 6_000, tester: 4_000, reviewer: 8_000 });
  });

  it('PIP-013/S2 A project\'s own budget', () => {
    const full = brief('implementer', 'TASK-101');
    expect(full).toContain('#### Consequences');
    const own = brief('implementer', 'TASK-101', { budgets: { 'brief.implementer': 2000 } });
    expect(own).not.toContain('#### Consequences');
    expect(estimateTokens(own) <= 2000 || own.includes('over the implementer budget of 2000. Nothing required was dropped.')).toBe(true);
  });

  it('PIP-013/S3 Decisions lose their consequences before anything required', () => {
    const full = brief('implementer', 'TASK-101');
    const shrunk = brief('implementer', 'TASK-101', { budgets: { 'brief.implementer': estimateTokens(full) - 20 } });
    expect(shrunk).not.toContain('#### Consequences');
    expect(shrunk).not.toContain('> Warning');
    expect(shrunk).toContain('File: modules/providers/features/PRV-002-fall-back-on-rate-limit.md');
    // Nothing required goes first: every scenario of both features is still quoted in full (R2).
    expect(shrunk).not.toContain('Listed by title to fit the budget');
    for (const title of ['S1: Streams tokens', 'S2: Provider rate-limits', 'S3: The key never reaches the log', 'S1: Fallback enabled', 'S2: Fallback disabled', 'S3: Fallback provider also rate-limits', 'S4: Fallback provider not enabled']) {
      expect(shrunk).toContain(`##### ${title}\n`);
    }
  });

  it('PIP-013/S5 Still over budget after every cut', () => {
    const text = brief('implementer', 'TASK-101', { budgets: { 'brief.implementer': 300 } });
    expect(text.split('\n')[1]).toMatch(/^> Warning: this brief is about \d+ tokens, over the implementer budget of 300\. Nothing required was dropped\.$/);
    expect(text).toContain('```ticket');
    // INV-002 is the ID and title that step 13 leaves of an invariant (R3, R9).
    expect(text).toContain('- INV-002 API keys never appear in logs, exports or error messages');
    // TASK-101 names no scenario, so none is kept: each feature only says how many it does not list, never its steps (R3, R9).
    expect(text).toContain('more scenarios and rules are not listed to fit the budget; run `spec show PRV-002`');
    expect(text).toContain('more scenarios and rules are not listed to fit the budget; run `spec show PRV-001`');
    expect(text).not.toMatch(/^#{5} S\d/m);
    expect(text.match(/^File: /gm)?.length).toBe(1);
  });

  it('PIP-013/S4 The order things are cut in: each neighbour first, from the last, then the decisions\' consequences', () => {
    const full = brief('implementer', 'PROP-201');
    const without = withoutNeighbours(full);
    expect(full).toContain('#### Consequences');
    expect(group(full, 'Neighbours')).toContain('##### S1: Send to active provider');

    // One cut brings the brief inside: step 1 only, and the decisions keep their consequences.
    const lastCut = brief('implementer', 'PROP-201', { budgets: { 'brief.implementer': estimateTokens(full) - 5 } });
    expect(group(lastCut, 'Neighbours')).toContain(cutLine('PRV-003'));
    expect(lastCut).toContain('#### Consequences');

    // A brief that is over budget without its neighbours carries no neighbour scenario, and the later steps follow.
    const cutAll = brief('implementer', 'PROP-201', { budgets: { 'brief.implementer': estimateTokens(without) - 20 } });
    const neighbours = group(cutAll, 'Neighbours');
    expect(neighbours).not.toMatch(/^#{5} S\d/m);
    expect(neighbours).toContain(cutLine('CNV-001', 'CNV-003', 'PRV-003'));
    expect(cutAll).not.toContain('#### Consequences');
  });

  it('PIP-013/S7 Neighbours are cut first, each to a spec show line', () => {
    const full = brief('tester', 'PROP-201');
    const neighbours = group(full, 'Neighbours');
    const at = neighbours.indexOf('### PRV-003: Track token usage per message');
    expect(at).toBeGreaterThan(0);
    // The brief with the last neighbour cut to its line, as R4 words it: the budget lies between that size and the full one.
    const lastCut = full.replace(neighbours.slice(at).trimEnd(), cutLine('PRV-003'));
    const budget = estimateTokens(lastCut) + 10;
    expect(budget).toBeLessThan(estimateTokens(full));

    const text = brief('tester', 'PROP-201', { budgets: { 'brief.tester': budget } });
    const cut = group(text, 'Neighbours');
    expect(cut).toContain('### CNV-001: Send a message\n');
    expect(cut).toContain(scenario(CNV001, 1));
    expect(cut).toContain(scenario(CNV001, 2));
    expect(cut).toContain('### CNV-003: Export a conversation to Markdown\n');
    expect(cut).toContain(cutLine('PRV-003'));
    expect(cut).not.toContain('### PRV-003');
    expect(cut).not.toContain(scenario(PRV003, 1));
    // Nothing else is cut, and there is no warning.
    expect(withoutNeighbours(text)).toBe(withoutNeighbours(full));
    expect(text).not.toContain('> Warning');

    // With a budget so small that every cut is made, every neighbour is a line, and the warning still says nothing required was dropped.
    const tiny = brief('tester', 'PROP-201', { budgets: { 'brief.tester': 300 } });
    const lines = group(tiny, 'Neighbours');
    expect(lines).toContain(cutLine('CNV-001', 'CNV-003', 'PRV-003'));
    expect(lines).not.toMatch(/^#{5} S\d/m);
    expect(tiny.split('\n')[1]).toMatch(/^> Warning: this brief is about \d+ tokens, over the tester budget of 300\. Nothing required was dropped\.$/);
  });
});

// PIP-013/S4, S8..S11, R5, R6: over budget, the scenarios and rules the ticket neither changed nor cites
// are listed by ID and title (step 6), and the contracts no kept unit needs are cut after them (step 7).

const HINT = 'Listed by title to fit the budget; run `spec show <ID>` for the full text:';
const delta = (d: Partial<{ added: string[]; changed: string[] }> = {}) => ({ base: 'main', added: [], changed: [], removed: [], reworded: [], unretired: [], ...d });
/** The `### <ID>` section of a group, up to the next `### ` heading (or the end). */
const section = (text: string, id: string) => new RegExp(`(?:^|\\n)### ${id.replace(/\./g, '\\.')}\\b[^\\n]*\\n([\\s\\S]*?)(?=\\n### |$)`).exec(text)?.[0] ?? '';
const countOf = (text: string, part: string) => text.split(part).length - 1;
/** PIP-013/R6: whether a contract is named in the one line of the contracts cut to their IDs. */
const byId = (text: string, id: string) => new RegExp(`Listed by ID to fit the budget; run \`spec show <ID>\` for the full text: [^\\n]*\\b${id.replace(/\./g, '\\.')}\\b`).test(text);

/** A proposal in memory that touches the given units; its body may cite more by ID. */
function proposal(id: string, touches: string[], body = 'Change it.'): Pick<BriefInput, 'tickets'> {
  const text = `---\nid: ${id}\ntype: proposal\ntitle: A proposal for the budget tests\nstatus: open\nstage: null\ntouches: [${touches.join(', ')}]\nviolates: []\nchanged: []\nquestions: []\nhistory: []\n---\n${body}\n`;
  const parsed = parseTicket(`tickets/${id}.md`, text).ticket;
  if (!parsed) throw new Error('ticket does not parse');
  return { tickets: { ...fx.tickets, tickets: [...fx.tickets.tickets, parsed] } };
}

/**
 * The largest budget at which `has` holds for the brief. A cut is never undone as the budget falls,
 * so `has` is true at every smaller budget; 0 when it is not true even at a budget of 1.
 */
function threshold(render: (budget: number) => string, has: (text: string) => boolean): number {
  let lo = 1;
  let hi = estimateTokens(render(1_000_000)) + 1;
  if (!has(render(lo)) || has(render(hi))) return 0;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (has(render(mid))) lo = mid;
    else hi = mid;
  }
  return lo;
}

describe('PIP-013 the scenarios and rules that are not kept are listed by title', () => {
  it('PIP-013/S4 The order things are cut in: consequences, later features, then each feature by title, then contracts', () => {
    const t = proposal('PROP-298', ['PRV-001', 'PRV-002/S3']);
    const at = (budget: number) => brief('implementer', 'PROP-298', { ...t, budgets: { 'brief.implementer': budget } });
    const t3 = threshold(at, (x) => !x.includes('#### Consequences'));
    const t5 = threshold(at, (x) => !x.includes('File: modules/providers/features/PRV-002'));
    const t6first = threshold(at, (x) => x.includes('- PRV-001/S1 Streams tokens') || x.includes('not listed to fit the budget; run `spec show PRV-001`'));
    const t6second = threshold(at, (x) => x.includes('- PRV-002/S1 Fallback enabled') || x.includes('not listed to fit the budget; run `spec show PRV-002`'));
    const t7 = threshold(at, (x) => byId(x, 'providers.FallbackTriggered') || x.includes('more contracts that the features in scope cite'));
    // Every step happens, each only once the one before it is not enough (R2).
    expect(t7).toBeGreaterThan(0);
    expect(t7).toBeLessThan(t6second);
    expect(t6second).toBeLessThan(t6first);
    expect(t6first).toBeLessThan(t5);
    expect(t5).toBeLessThan(t3);

    // Step 3 alone: the decisions lose their consequences and every scenario is still whole.
    const step3 = at(t3);
    expect(step3).toContain('File: modules/providers/features/PRV-002');
    expect(step3).not.toContain(HINT);

    // Step 5 alone: the later feature keeps its scenarios and its kept rule (R2 is cited by the kept PRV-002/S3), not its other rule.
    const step5 = at(t5);
    expect(step5).not.toContain('File: modules/providers/features/PRV-002');
    expect(step5).toContain('File: modules/providers/features/PRV-001');
    expect(step5).toContain('##### S1: Fallback enabled');
    expect(step5).toContain('- R2: One fallback per reply. No chains.');
    expect(step5).not.toContain('- R1: The fallback is used only when it is enabled in this workspace (INV-001)');
    expect(step5).toContain('##### S1: Streams tokens');
    expect(step5).not.toContain(HINT);

    // Step 6 takes the first feature alone: PRV-001 is lines, PRV-002 is still whole.
    const step6a = at(t6first);
    expect(step6a).toContain('- PRV-001/S1 Streams tokens');
    expect(step6a).not.toContain('##### S1: Streams tokens');
    expect(step6a).toContain('##### S1: Fallback enabled');
    expect(countOf(step6a, HINT)).toBe(1);
    expect(step6a).not.toContain('- PRV-002/S1 Fallback enabled');

    // Then the second; the contracts are still whole until step 7.
    const step6b = at(t6second);
    expect(countOf(step6b, HINT)).toBe(2);
    expect(step6b).toContain('- PRV-002/S1 Fallback enabled');
    expect(step6b).toContain('##### S3: Fallback provider also rate-limits');
    expect(section(group(step6b, 'Contracts'), 'providers.FallbackTriggered')).toContain('Kind: event');
    expect(byId(step6b, 'providers.FallbackTriggered')).toBe(false);

    // Step 7 last of these: the contract only a listed scenario names is listed by ID.
    expect(byId(at(t7), 'providers.FallbackTriggered')).toBe(true);
  });

  it('PIP-013/S4 Step 5 keeps a rule the ticket cites or its branch changed, and what a kept scenario cites', () => {
    const t = proposal('PROP-297', ['PRV-001', 'PRV-002'], 'Keep PRV-002/R1 exactly as it is.');
    const changed = delta({ changed: ['PRV-002/R2'] });
    const at = (budget: number, extra: Partial<BriefInput> = {}) => brief('implementer', 'PROP-297', { ...t, budgets: { 'brief.implementer': budget }, delta: changed, ...extra });
    const t5 = threshold(at, (x) => !x.includes('File: modules/providers/features/PRV-002'));
    expect(t5).toBeGreaterThan(0);
    const step5 = at(t5);
    expect(step5).not.toContain('File: modules/providers/features/PRV-002');
    // R1 is named by the ticket, R2 changed on its branch: neither is dropped with the others.
    expect(step5).toContain('- R1: The fallback is used only when it is enabled in this workspace (INV-001)');
    expect(step5).toContain('- R2: One fallback per reply. No chains.');
    expect(step5).toContain('##### S3: Fallback provider also rate-limits');
    expect(step5).not.toContain(HINT);
  });

  it('PIP-013/S4 Step 4 and step 7 keep a contract the ticket names or its branch changed', () => {
    // PROP-201 touches providers.ProviderId: whole until step 13 lists every contract by ID, while conversation.MessageId, which no kept unit needs, goes at step 7.
    const at = (budget: number, extra: Partial<BriefInput> = {}) => brief('implementer', 'PROP-201', { budgets: { 'brief.implementer': budget }, ...extra });
    const t7 = threshold(at, (x) => byId(x, 'conversation.MessageId') || x.includes('more contracts that the features in scope cite'));
    expect(t7).toBeGreaterThan(0);
    const named = at(t7);
    expect(section(group(named, 'Contracts'), 'providers.ProviderId')).toContain('Kind: type · Status: active');
    expect(byId(named, 'providers.ProviderId')).toBe(false);
    // The branch changed conversation.MessageId: it stays whole as long as step 7 is the cut.
    const changed = (budget: number) => at(budget, { delta: delta({ changed: ['conversation.MessageId'] }) });
    const t7changed = threshold(changed, (x) => byId(x, 'conversation.MessageId') || x.includes('more contracts that the features in scope cite'));
    expect(t7changed).toBeLessThan(t7);
    expect(section(group(changed(t7), 'Contracts'), 'conversation.MessageId')).toContain('Kind: type · Status: active');
    expect(byId(changed(t7), 'conversation.MessageId')).toBe(false);
  });

  it('PIP-013/S8 The scenario a bug violates stays whole while the rest are listed by title', () => {
    // About 1210 tokens remain after the first five cuts of this brief; 1100 is below that.
    const text = brief('tester', 'BUG-301', { budgets: { 'brief.tester': 1100 } });
    const feature = section(group(text, 'Features in scope'), 'PRV-002');
    expect(feature).toContain('##### S3: Fallback provider also rate-limits\nGiven providers.ProviderConfig has "claude" active, "claude", "gpt" and "mistral" enabled, and "gpt" as fallback');
    expect(feature).toContain('And "mistral" is never called (R2)');
    expect(feature).toContain('- R2: One fallback per reply. No chains.');
    const hint = feature.indexOf(HINT);
    expect(hint).toBeGreaterThan(feature.indexOf('- R2: One fallback per reply. No chains.'));
    expect(hint).toBeGreaterThan(feature.indexOf('And "mistral" is never called (R2)'));
    const lines = ['- PRV-002/S1 Fallback enabled', '- PRV-002/S2 Fallback disabled', '- PRV-002/S4 Fallback provider not enabled', '- PRV-002/R1 The fallback is used only when it is enabled in this workspace (INV-001)'];
    let from = hint;
    for (const line of lines) {
      const i = feature.indexOf(line, from);
      expect(i, line).toBeGreaterThan(from - 1);
      from = i;
    }
    for (const title of ['S1: Fallback enabled', 'S2: Fallback disabled', 'S4: Fallback provider not enabled']) expect(text).not.toContain(`##### ${title}`);
    expect(text).not.toContain('- R1: The fallback is used only when it is enabled in this workspace (INV-001)');
  });

  it('PIP-013/S9 Contracts follow the scenarios that stay', () => {
    // The size after the cuts of steps 1 to 8: the last budget at which step 7 has listed a contract by ID.
    const at = (budget: number) => brief('tester', 'BUG-301', { budgets: { 'brief.tester': budget } });
    const text = at(threshold(at, (x) => byId(x, 'providers.FallbackTriggered') || x.includes('more contracts that the features in scope cite')));
    const contracts = group(text, 'Contracts');
    for (const id of ['providers.ProviderConfig', 'providers.RateLimited', 'conversation.DeliveryMeta', 'providers.ProviderId']) {
      expect(section(contracts, id), id).toContain('Kind: ');
      expect(byId(contracts, id), id).toBe(false);
    }
    expect(contracts).toContain('#### conversation.Message.meta');
    expect(byId(contracts, 'providers.FallbackTriggered')).toBe(true);
    expect(section(contracts, 'providers.FallbackTriggered')).not.toContain('Kind: event');
    expect(text).toContain('### INV-001: A conversation goes only to enabled providers\nApplies to: providers.ProviderConfig.enabled');
  });

  it('PIP-013/S10 Features are listed by title one at a time, from the first', () => {
    // At least the brief with only PRV-001 listed (about 1760 tokens), below its size after five cuts (about 1975).
    const text = brief('implementer', 'TASK-101', { budgets: { 'brief.implementer': 1900 } });
    for (const line of ['- PRV-001/S1 Streams tokens', '- PRV-001/S2 Provider rate-limits', '- PRV-001/S3 The key never reaches the log']) expect(text).toContain(line);
    expect(text).not.toContain('##### S1: Streams tokens');
    const features = group(text, 'Features in scope');
    expect(countOf(features, HINT)).toBe(1);
    expect(features.indexOf(HINT)).toBeLessThan(features.indexOf('### PRV-002'));
    expect(section(features, 'PRV-002')).toContain('##### S4: Fallback provider not enabled\nGiven providers.ProviderConfig has "claude" active, only "claude" enabled, and "gpt" as fallback');
    expect(section(features, 'PRV-002')).toContain('And "gpt" is never called (INV-001, R1)');
    expect(text).not.toContain('> Warning');
  });

  it('PIP-013/S11 What the ticket\'s branch changed is never dropped from any role\'s brief', () => {
    const feature = fixtureFile('modules/providers/features/PRV-001-stream-a-reply.md');
    const added = '### S4: Streams from gemini\nGiven providers.ProviderConfig has "gemini" as the active and enabled provider\nWhen providers.StreamReply runs for a message and "gemini" streams "Hi"\nThen providers.TokenStreamed is emitted once, with "Hi"\n\n## Rules';
    const changedSpec = fixtureWith({ 'modules/providers/features/PRV-001-stream-a-reply.md': feature.replace('## Rules', added) });
    const budgetsOf = (n: number) => ({ 'brief.spec-writer': n, 'brief.spec-review': n, 'brief.tester': n, 'brief.implementer': n, 'brief.reviewer': n });
    const diff = { base: 'main', paths: ['src/**'], text: '+const gemini = 1;', error: null };
    const specDiff = { base: 'main', paths: ['spec'], text: '+SPEC-DELTA-LINE', error: null };
    const ask = (role: string, d: ReturnType<typeof delta> | null, n: number) => buildBrief({ ...fx, ...changedSpec, role, id: 'PROP-201', budgets: budgetsOf(n), delta: d, diff, specDiff });
    const WHOLE = '##### S4: Streams from gemini\nGiven providers.ProviderConfig has "gemini" as the active and enabled provider\nWhen providers.StreamReply runs for a message and "gemini" streams "Hi"\nThen providers.TokenStreamed is emitted once, with "Hi"';
    for (const role of ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer']) {
      // With a budget of 1 token every step is made: the branch's unit is whole for every role but the spec-writer, which has its ID and title (R3, R9).
      const floor = ask(role, delta({ added: ['PRV-001/S4'] }), 1);
      if (role === 'spec-writer') expect(floor).not.toContain('##### S4: Streams from gemini');
      else expect(floor, role).toContain(WHOLE);
      if (role === 'spec-writer') expect(group(floor, 'Features in scope')).toContain('- PRV-001/S4 Streams from gemini');
      else if (role !== 'spec-review') expect(group(floor, 'New in the spec')).toContain('- PRV-001/S4 Streams from gemini (added)');
      if (role === 'spec-review') expect(floor).toContain('+SPEC-DELTA-LINE');
      if (role === 'reviewer') expect(floor).toContain('+const gemini = 1;');
      // The last budget at which step 11 is made: every decision is a title, or for the tester, whose brief has none, INV-001 is one (R5, R9).
      const step11 = threshold((n) => ask(role, delta({ added: ['PRV-001/S4'] }), n), (x) => (role === 'tester' ? !x.includes('### INV-001') : x.includes('- ADR-002 Fallback is opt-in per workspace')));
      expect(step11, role).toBeGreaterThan(0);
      const kept = ask(role, delta({ added: ['PRV-001/S4'] }), step11);
      expect(kept, role).toContain(WHOLE);
      expect(kept, role).not.toContain('##### S1: Streams tokens');
      expect(group(kept, 'Features in scope'), role).not.toContain('- PRV-001/S4 Streams from gemini');
    }
    // With no repository or no base branch the caller has no delta: nothing counts as changed, and the brief is otherwise complete.
    for (const role of ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer']) {
      const text = ask(role, null, 1);
      expect(text, role).not.toContain('##### S4: Streams from gemini');
      expect(group(text, 'Features in scope'), role).toContain('more scenarios and rules are not listed to fit the budget; run `spec show PRV-001`');
      expect(text, role).toContain('```ticket');
      expect(groupsOf(text).at(-1), role).toBe('Expand');
    }
  });
});

// PIP-013/S14..S18, R8..R10: the branch's own delta, and the cuts after step 8.

const PRV001 = 'modules/providers/features/PRV-001-stream-a-reply.md';
const PRV002 = 'modules/providers/features/PRV-002-fall-back-on-rate-limit.md';
const S4 = '##### S4: Streams from gemini\nGiven providers.ProviderConfig has "gemini" as the active and enabled provider\nWhen providers.StreamReply runs for a message and "gemini" streams "Hi"\nThen providers.TokenStreamed is emitted once, with "Hi" (INV-002)';
const S5 = '##### S5: Falls back to gemini\nGiven providers.ProviderConfig has "claude" active and "gemini" as fallback\nWhen providers.StreamReply runs and "claude" is rate-limited\nThen providers.FallbackTriggered is emitted once (R2)';

/** The chat-mini spec with PRV-001/S4 and PRV-002/S5 added, as a branch that added both would have it. */
function withNewScenarios() {
  const gemini = '### S4: Streams from gemini\nGiven providers.ProviderConfig has "gemini" as the active and enabled provider\nWhen providers.StreamReply runs for a message and "gemini" streams "Hi"\nThen providers.TokenStreamed is emitted once, with "Hi" (INV-002)\n\n## Rules';
  const fallback = '### S5: Falls back to gemini\nGiven providers.ProviderConfig has "claude" active and "gemini" as fallback\nWhen providers.StreamReply runs and "claude" is rate-limited\nThen providers.FallbackTriggered is emitted once (R2)\n\n## Rules';
  return fixtureWith({
    [PRV001]: fixtureFile(PRV001).replace('## Rules', gemini),
    [PRV002]: fixtureFile(PRV002).replace('## Rules', fallback),
  });
}

/** A proposal in memory with the given touches, `changed:` list, body and questions. */
function ticketOf(id: string, fields: { touches: string[]; changed?: string[]; body?: string; questions?: string; history?: string }, base: Partial<BriefInput> = fx): Pick<BriefInput, 'tickets'> {
  const text = `---\nid: ${id}\ntype: proposal\ntitle: A proposal for the delta tests\nstatus: open\nstage: null\ntouches: [${fields.touches.join(', ')}]\nviolates: []\nchanged: [${(fields.changed ?? []).join(', ')}]\n${fields.questions ?? 'questions: []\n'}${fields.history ?? 'history: []\n'}---\n${fields.body ?? 'Change it.'}\n`;
  const parsed = parseTicket(`tickets/${id}.md`, text);
  if (!parsed.ticket) throw new Error(`ticket does not parse: ${JSON.stringify(parsed.findings)}`);
  return { tickets: { ...fx.tickets, tickets: [...(base.tickets?.tickets ?? fx.tickets.tickets), parsed.ticket] } };
}

describe('PIP-013 the branch changed is the work', () => {
  it("PIP-013/S14 The branch's changes stand in for the ticket's own list", () => {
    const t = ticketOf('PROP-296', { touches: ['PRV-001'], changed: ['PRV-002/S1'] });
    const spec = withNewScenarios();
    const ask = (role: string, d: ReturnType<typeof delta>) => buildBrief({ ...fx, ...spec, ...t, role, id: 'PROP-296', delta: d });
    const tester = ask('tester', delta({ added: ['PRV-001/S4'] }));
    expect(group(tester, 'Ticket')).not.toMatch(/^changed:/m);
    expect(group(tester, 'Ticket')).toContain('# changed: 1 units, not listed; the branch\'s own delta is under "## New in the spec"');
    expect(group(tester, 'Features in scope')).toContain('### PRV-001');
    expect(group(tester, 'Features in scope')).not.toContain('### PRV-002');
    // A branch that changed nothing leaves the list as the ticket has it.
    const unchanged = ask('tester', delta());
    expect(group(unchanged, 'Ticket')).toContain('changed: [PRV-002/S1]');
    expect(group(unchanged, 'Features in scope')).toContain('### PRV-002');
    // A spec-writer has no delta group: its brief keeps the list.
    const writer = ask('spec-writer', delta({ added: ['PRV-001/S4'] }));
    expect(group(writer, 'Ticket')).toContain('changed: [PRV-002/S1]');
  });

  it('PIP-013/S15 What the ticket\'s text merely cites is listed before what the branch changed is cut', () => {
    const t = ticketOf('PROP-295', { touches: ['PRV-001', 'PRV-002'], body: 'Keep PRV-002/S1 as it is.' });
    const spec = withNewScenarios();
    const at = (budget: number) => buildBrief({ ...fx, ...spec, ...t, role: 'implementer', id: 'PROP-295', delta: delta({ added: ['PRV-001/S4'] }), budgets: { 'brief.implementer': budget } });
    const listed = (x: string) => x.includes('- PRV-002/S1 Fallback enabled');
    const counted = (x: string) => x.includes('not listed to fit the budget; run `spec show PRV-002`');
    // Step 9: the kept scenario that is not core is its line; step 10 lowers it to a count.
    const step9 = threshold(at, (x) => listed(x) || counted(x));
    const step10 = threshold(at, counted);
    expect(step10).toBeGreaterThan(0);
    expect(step10).toBeLessThan(step9);
    // One token more and the scenario is still whole; at step 9 it is its line, and S4 is whole through step 10.
    expect(at(step9 + 1)).toContain('##### S1: Fallback enabled');
    const first = at(step9);
    expect(first).toContain('- PRV-002/S1 Fallback enabled');
    expect(first).not.toContain('##### S1: Fallback enabled');
    for (const budget of [step9, step10]) expect(at(budget), String(budget)).toContain(S4);
    const counting = at(step10);
    expect(counting).not.toContain('- PRV-002/S1 Fallback enabled');
    expect(group(counting, 'Features in scope')).toMatch(/\d+ more scenarios and rules are not listed to fit the budget; run `spec show PRV-002`/);
  });

  it('PIP-013/S16 What the ticket\'s text merely names is listed by ID or title', () => {
    const questions = 'questions:\n  - id: Q1\n    kind: blocker\n    text: Which provider first?\n    default: null\n    cites: []\n    answer: "Claude first. Then the rest in order."\n    raised_by: tester\n  - id: Q2\n    kind: preference\n    text: How long is the notice?\n    default: 5 seconds\n    cites: []\n    raised_by: tester\n';
    const t = ticketOf('PROP-294', { touches: ['PRV-001', 'PRV-002'], questions });
    const spec = withNewScenarios();
    const at = (budget: number) => buildBrief({ ...fx, ...spec, ...t, role: 'implementer', id: 'PROP-294', delta: delta({ added: ['PRV-001/S4'] }), budgets: { 'brief.implementer': budget } });
    // The last budget at which step 11 has been made: INV-001 is a title, and the answered question one line.
    const titled = (x: string) => x.includes('- INV-001 A conversation goes only to enabled providers');
    const step11 = threshold(at, (x) => titled(x) || x.includes('# Q1 answered:'));
    expect(step11).toBeGreaterThan(0);
    const text = at(step11);
    expect(group(text, 'Invariants')).toContain('### INV-002: API keys never appear in logs, exports or error messages');
    expect(group(text, 'Invariants')).toContain('Also bind this work; listed by title, run `spec show <ID>` for the full text:\n- INV-001 A conversation goes only to enabled providers');
    expect(group(text, 'Decisions')).toContain('- ADR-002 Fallback is opt-in per workspace');
    expect(group(text, 'Decisions')).not.toContain('#### Decision');
    expect(text).toContain('# Q1 answered: Claude first.');
    expect(text).not.toContain('answer: "Claude first');
    expect(group(text, 'Ticket')).toContain('id: Q2');
    expect(group(text, 'Ticket')).toContain('default: 5 seconds');
    // One step earlier the invariant, the decision and the question are whole.
    const before = at(step11 + 1);
    expect(group(before, 'Invariants')).toContain('### INV-001: A conversation goes only to enabled providers');
    expect(before).toContain('answer: "Claude first. Then the rest in order."');
    // The spec-writer's re-verify ring is one line at this step.
    const writer = (budget: number) => buildBrief({ ...fx, ...spec, ...t, role: 'spec-writer', id: 'PROP-294', delta: delta({ added: ['PRV-001/S4'] }), budgets: { 'brief.spec-writer': budget } });
    const ring = threshold(writer, (x) => x.includes('features depend on what changes; run `spec impact PROP-294`'));
    expect(ring).toBeGreaterThan(0);
    expect(group(writer(ring), 'Re-verify')).toMatch(/^\d+ features depend on what changes; run `spec impact PROP-294`/);
  });

  it('PIP-013/S17 What the branch changed stays whole for every role but the spec-writer', () => {
    const entry = (role: string, summary: string) => `  - { at: "2026-10-28T10:00:00.000Z", role: ${role}, result: done, summary: ${summary}, verdict: null, assumed: [] }\n`;
    const t = ticketOf('PROP-293', { touches: ['PRV-001', 'PRV-002'], history: `history:\n${entry('spec-writer', 'Added two scenarios')}` });
    const spec = withNewScenarios();
    const at = (role: string, budget: number) => buildBrief({ ...fx, ...spec, ...t, role, id: 'PROP-293', delta: delta({ added: ['PRV-001/S4', 'PRV-002/S5'] }), budgets: { [`brief.${role}`]: budget } });
    const budget = 100;
    expect(budget).toBeLessThan(estimateTokens(S4 + S5));
    for (const role of ['spec-review', 'tester', 'implementer', 'reviewer']) {
      const text = at(role, budget);
      expect(text, role).toContain(S4);
      expect(text, role).toContain(S5);
      expect(text.split('\n')[1], role).toMatch(new RegExp(`^> Warning: this brief is about \\d+ tokens, over the ${role} budget of ${budget}\\. Nothing required was dropped\\.$`));
      // All that can be cut is cut: contracts by ID or count, invariants by title, stage records by one line.
      const contracts = group(text, 'Contracts');
      expect(contracts, role).not.toContain('Kind: ');
      for (const id of ['providers.ProviderConfig', 'providers.StreamReply', 'providers.TokenStreamed', 'providers.FallbackTriggered']) expect(byId(contracts, id), `${role} ${id}`).toBe(true);
      expect(byId(contracts, 'conversation.DeliveryMeta'), role).toBe(false);
      expect(contracts, role).toMatch(/\d+ more contracts that the features in scope cite are not listed/);
      expect(group(text, 'Invariants'), role).not.toContain('### INV-');
      for (const line of ['- INV-001 A conversation goes only to enabled providers', '- INV-002 API keys never appear in logs, exports or error messages']) expect(group(text, 'Invariants'), role).toContain(line);
      expect(text, role).not.toContain('Latest done record of each role:');
      expect(text, role).toContain('- spec-writer done: Added two scenarios');
    }
  });

  it('PIP-013/S17 The spec-writer\'s brief lists what the branch changed, the last feature first', () => {
    const t = ticketOf('PROP-293', { touches: ['PRV-001', 'PRV-002'] });
    const spec = withNewScenarios();
    const at = (budget: number) => buildBrief({ ...fx, ...spec, ...t, role: 'spec-writer', id: 'PROP-293', delta: delta({ added: ['PRV-001/S4', 'PRV-002/S5'] }), budgets: { 'brief.spec-writer': budget } });
    const s5Cut = threshold(at, (x) => !x.includes(S5));
    const noContract = threshold(at, (x) => !group(x, 'Contracts').includes('Kind: '));
    const bare = threshold(at, (x) => !x.includes('### INV-'));
    const s4Cut = threshold(at, (x) => !x.includes(S4));
    // Step 12 comes first, steps 13 and 14 next and step 15 last.
    expect(s4Cut).toBeGreaterThan(0);
    expect(bare).toBeGreaterThan(s4Cut);
    expect(noContract).toBeGreaterThan(bare);
    expect(s5Cut).toBeGreaterThan(noContract);
    expect(group(at(s5Cut), 'Features in scope')).toContain('- PRV-002/S5 Falls back to gemini');
    expect(at(s5Cut)).toContain(S4);
    expect(at(bare)).toContain(S4);
    expect(group(at(bare), 'Invariants')).toContain('- INV-002 API keys never appear in logs, exports or error messages');
    expect(group(at(s4Cut), 'Features in scope')).toContain('- PRV-001/S4 Streams from gemini');
  });

  it('PIP-013/S17 Step 14 lists every stage record in the ticket by one line', () => {
    const entry = (role: string, summary: string) => `  - { at: "2026-10-28T10:00:00.000Z", role: ${role}, result: done, summary: ${summary}, verdict: null, assumed: [] }\n`;
    const history = `history:\n${entry('spec-writer', 'Added streaming from gemini')}${entry('tester', 'Wrote the tests for S4')}`;
    const t = ticketOf('PROP-291', { touches: ['PRV-001'], history });
    const spec = withNewScenarios();
    const at = (budget: number) => buildBrief({ ...fx, ...spec, ...t, role: 'implementer', id: 'PROP-291', delta: delta({ added: ['PRV-001/S4'] }), budgets: { 'brief.implementer': budget } });
    const full = at(1_000_000);
    expect(full).toContain('Latest done record of each role:');
    const bare = at(1);
    expect(bare).not.toContain('Latest done record of each role:');
    expect(bare).toContain('Other stage records (role, result, summary):\n- spec-writer done: Added streaming from gemini\n- tester done: Wrote the tests for S4');
  });

  it('PIP-013/S19 A contract the ticket touches is the last to be listed by ID', () => {
    const t = ticketOf('PROP-290', { touches: ['PRV-001', 'providers.ProviderId'] });
    const spec = withNewScenarios();
    const at = (budget: number) => buildBrief({ ...fx, ...spec, ...t, role: 'implementer', id: 'PROP-290', delta: delta({ added: ['PRV-001/S4'] }), budgets: { 'brief.implementer': budget } });
    const allById = threshold(at, (x) => byId(x, 'providers.ProviderId'));
    expect(allById).toBeGreaterThan(0);
    const before = at(allById + 1);
    expect(section(group(before, 'Contracts'), 'providers.ProviderId')).toContain('Kind: type · Status: active');
    // The contract the work cites but does not touch is no longer quoted.
    expect(byId(before, 'providers.ProviderConfig')).toBe(true);
    expect(section(group(before, 'Contracts'), 'providers.ProviderConfig')).not.toContain('Kind: ');
    // Step 16 is the last cut, and the unit the branch added outlasts it.
    expect(at(allById)).toContain(S4);
    expect(at(1)).toContain(S4);
  });

  it('PIP-013/S18 A contract changed only through its members is quoted by those members', () => {
    const t = ticketOf('PROP-292', { touches: ['CNV-003'] });
    const changed = delta({ changed: ['providers.RateLimited', 'providers.RateLimited.retryAfterMs'] });
    const ask = (extra: Partial<BriefInput>) => buildBrief({ ...fx, ...t, role: 'tester', id: 'PROP-292', delta: changed, budgets: { 'brief.tester': 1_000_000 }, ...extra });
    const members = group(ask({ deltaMemberOnly: new Set(['providers.RateLimited']) }), 'Contracts');
    expect(members).toContain('### providers.RateLimited\n');
    expect(members).toContain('#### providers.RateLimited.retryAfterMs');
    expect(members).not.toContain('#### providers.RateLimited.providerId');
    expect(group(ask({}), 'Contracts')).toContain('#### providers.RateLimited.providerId');
  });

  /** Screen texts: the layout tells a full screen from a line by title. */
  const screenFile = (n: number) => `---\nid: UI-00${n}\ntitle: Screen ${n}\nstatus: active\nshows: []\n---\n## Layout\nLAYOUT-${n}: ${'one line of text, placed above the reply it belongs to. '.repeat(4).trim()}\n\n## Copy\n- Notice: "Copy ${n}"\n`;
  const screenPath = (n: number) => `ui/UI-00${n}-screen.md`;
  const quoted = (text: string, n: number) => text.includes(`### UI-00${n}: Screen ${n}\n#### Layout\nLAYOUT-${n}: `);
  const titled = (text: string, n: number) => new RegExp(`\\nListed by title; run \`spec show <ID>\` for the full text:\n(- UI-\\d+ .*\\n)*- UI-00${n} Screen ${n}(\\n|$)`).test(group(text, 'Screens'));
  /** chat-mini with UI-001 to UI-00<count> as screens of this test, and PRV-002 rewritten. */
  const withScreens = (count: number, linked: number, edit: (feature: string) => string) => fixtureWith({
    'ui/UI-001-fallback-notice.md': screenFile(1),
    ...Object.fromEntries(Array.from({ length: count - 1 }, (_, i) => [screenPath(i + 2), screenFile(i + 2)])),
    [PRV002]: edit(fixtureFile(PRV002).replace('ui: [UI-001]', `ui: [${Array.from({ length: linked }, (_, i) => `UI-00${i + 1}`).join(', ')}]`)),
  });
  const S5_SCREEN = '### S5: Falls back to gemini\nGiven providers.ProviderConfig has "claude" active and "gemini" as fallback\nWhen providers.StreamReply runs and "claude" is rate-limited\nThen UI-002 is shown without the key (R2, INV-002)';
  /** PROP-289 of S20: names PRV-002/S1 and UI-001; its branch added PRV-002/S5, which cites UI-002, changed UI-003 and the layout of UI-004. */
  function screenBrief() {
    // PRV-002/S2, which nothing keeps, alone cites providers.TokenStreamed: a contract for step 7.
    const spec = withScreens(4, 4, (f) => f.replace('And "gpt" is never called\n', 'And no providers.TokenStreamed is emitted\n').replace('## Rules', `${S5_SCREEN}\n\n## Rules`));
    const t = ticketOf('PROP-289', { touches: ['PRV-002'], body: 'Keep PRV-002/S1 and UI-001.' });
    const d = { ...delta({ added: ['PRV-002/S5'], changed: ['UI-003'] }), reworded: ['UI-004'] };
    return (budget: number, id = 'PROP-289') => buildBrief({ ...fx, ...spec, ...t, role: 'implementer', id, delta: id === 'PROP-289' ? d : null, budgets: { 'brief.implementer': budget } });
  }

  it('PIP-013/S4 The order things are cut in: the screens after the contracts of step 7, before what step 9 cuts', () => {
    const at = screenBrief();
    const step6 = threshold(at, (x) => !x.includes('##### S2: Fallback disabled'));
    const contract = threshold(at, (x) => !group(x, 'Contracts').includes('### providers.TokenStreamed'));
    const screens = threshold(at, (x) => !quoted(x, 1));
    const step9 = threshold(at, (x) => !x.includes('##### S1: Fallback enabled'));
    expect(step9).toBeGreaterThan(0);
    expect(screens).toBeGreaterThan(step9);
    expect(contract).toBeGreaterThan(screens);
    expect(step6).toBeGreaterThan(contract);
  });

  it("PIP-013/S20 Screens give way before the ticket's own text", () => {
    const at = screenBrief();
    const first = threshold(at, (x) => titled(x, 1));
    const both = threshold(at, (x) => titled(x, 2));
    expect(both).toBeGreaterThan(0);
    expect(first).toBeGreaterThan(both);
    expect(quoted(at(first), 1)).toBe(false);
    expect(quoted(at(first), 2)).toBe(true);
    // A brief that fits once the contracts are listed keeps both.
    const contracts = at(first + 1);
    expect(byId(contracts, 'providers.TokenStreamed')).toBe(true);
    for (const n of [1, 2, 3, 4]) expect(quoted(contracts, n), `UI-00${n}`).toBe(true);
    expect(contracts).not.toContain('Listed by title; run');

    // Both are lines, and all that the two scenarios say and cite is whole.
    const text = at(both);
    expect(group(text, 'Screens').trimEnd().endsWith('Listed by title; run `spec show <ID>` for the full text:\n- UI-001 Screen 1\n- UI-002 Screen 2')).toBe(true);
    expect(text).toContain(scenario('providers/features/PRV-002-fall-back-on-rate-limit.md', 1));
    expect(text).toContain(`##${S5_SCREEN}`);
    for (const id of ['providers.ProviderConfig', 'providers.RateLimited', 'providers.FallbackTriggered', 'providers.StreamReply']) expect(section(group(text, 'Contracts'), id), id).toContain('Kind: ');
    expect(group(text, 'Contracts')).toContain('#### conversation.Message.meta');
    expect(group(text, 'Invariants')).toContain('### INV-002: API keys never appear in logs, exports or error messages');

    // The ticket's own screens and scenario outlast every cut, as does the screen a unit brief is for.
    const floor = at(1);
    expect(floor).toContain(`##${S5_SCREEN}`);
    expect([1, 2, 3, 4].filter((n) => quoted(floor, n))).toEqual([3, 4]);
    expect(quoted(at(1, 'UI-001'), 1)).toBe(true);
  });

  it('PIP-013/S21 Screens are whole when the ticket or a quoted unit needs them, else listed by title', () => {
    const spec = withScreens(6, 5, (f) => f.replace('- R1: The fallback is used only when it is enabled in this workspace (INV-001)', '- R1: The fallback is used only when it is enabled in this workspace (INV-001), as UI-002 shows'));
    const t = ticketOf('PROP-288', { touches: ['PRV-002'], body: 'Follow UI-003 and UI-006.' });
    const LISTED = 'Listed by title; run `spec show <ID>` for the full text:\n';
    for (const role of ['spec-writer', 'spec-review', 'implementer', 'reviewer']) {
      const at = (budget: number) => buildBrief({ ...fx, ...spec, ...t, role, id: 'PROP-288', delta: delta({ changed: ['UI-004'] }), budgets: { [`brief.${role}`]: budget } });
      const full = at(1_000_000);
      expect([1, 2, 3, 4, 5, 6].filter((n) => quoted(full, n)), role).toEqual([1, 2, 3, 4, 6]);
      expect(group(full, 'Screens').trimEnd().endsWith(`\n\n${LISTED}- UI-005 Screen 5`), role).toBe(true);
      // Step 6 lists S1 and R1 by title, so the screens only they cite follow them.
      const step6 = at(threshold(at, (x) => !x.includes('##### S1: Fallback enabled')));
      expect(step6, role).toContain('- PRV-002/S1 Fallback enabled');
      expect(step6, role).toContain('- PRV-002/R1 The fallback is used only when');
      expect([1, 2, 3, 4, 5, 6].filter((n) => quoted(step6, n)), role).toEqual([3, 4, 6]);
      expect(group(step6, 'Screens').trimEnd().endsWith(`\n\n${LISTED}- UI-001 Screen 1\n- UI-002 Screen 2\n- UI-005 Screen 5`), role).toBe(true);
    }
  });
});

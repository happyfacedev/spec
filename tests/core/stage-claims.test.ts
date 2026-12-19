// PIP-038: a spec-writer report whose changed list or C1 answer the branch's own edits and `spec impact` contradict.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { specDelta } from '../../src/core/delta';
import { type ReportCheck, type StageContext, checkReport } from '../../src/core/report';
import { loadReportRefusals } from '../../src/io/report-store';
import { LINT_BASE, baseWith, gitFixture, loadFixture, report, ticketOf, validSpecWriterChecklist } from '../helpers';

const ALP = 'modules/alpha/features/ALP-001-make-a-widget.md';
const BET = 'modules/beta/features/BET-001-order-a-widget.md';
const CONTRACTS = 'modules/alpha/contracts.md';
const feature = (behaviour: string, rules: string, front = '') =>
  `---\nid: ALP-001\ntitle: Make a widget\nmodule: alpha\nstatus: active\nwrites: [alpha.Widget]\ninvariants: [INV-001]\ndecisions: [ADR-001]\nui: [UI-001]\n${front}---\n## Intent\nMake a widget.\n\n## Behaviour\n${behaviour}\n\n## Rules\n${rules}\n\n## Out of scope\nNone\n`;
const S1 = (size: number) => `### S1: Widget made\nGiven no widget exists\nWhen the user makes a widget of size ${size}\nThen alpha.Widget holds a widget of size ${size} (R1)\nAnd alpha.WidgetMade is emitted\nAnd UI-001 is shown`;
const S2 = '### S2: Second widget\nGiven one widget exists\nWhen the user makes a widget of size 3\nThen alpha.Widget holds two widgets (R1)';
const R1 = '- R1: Every widget has a size (INV-001)';
const extra = (n: number) => `---\nid: ALP-${String(n).padStart(3, '0')}\ntitle: Extra ${n}\nmodule: alpha\nstatus: active\n---\n## Intent\nExtra.\n\n## Behaviour\n### S1: Extra\nGiven nothing\nWhen the user acts\nThen alpha.Widget is unchanged\n\n## Rules\nNone\n\n## Out of scope\nNone\n`;
const fx = loadFixture();

/** The PIP-007/S11 ticket in its spec-writer stage, with the spec as `after` leaves it and `base` had it. */
function check(after: Record<string, string | null>, message: string, base: Record<string, string | null> = {}, omitEdited = false) {
  const before = baseWith(base).index;
  const now = baseWith({ ...base, ...after });
  const d = specDelta('main', before, now.index);
  const t = ticketOf(fx.tickets, 'PROP-201');
  const ctx: StageContext = {
    spec: now.spec, index: now.index, ticket: { ...t, data: { ...t.data, status: 'in_progress', stage: 'spec-writer' } }, role: 'spec-writer',
    changedPaths: [`spec/${ALP}`], specPrefix: 'spec', ticketsPrefix: 'tickets', codeGlobs: [], testGlobs: [], protectedGlobs: [], lint: [], tests: null, newScenarios: [],
    removed: d.removed, unretired: d.unretired, specChanged: [...d.added, ...d.changed], codeChanges: [], stubsLeft: [],
    ...(omitEdited ? {} : { specEdited: [...d.added, ...d.changed, ...d.reworded, ...d.removed] }),
  };
  return checkReport(message, ctx).problems;
}

const checklist = (c1: { outcome: 'scenarios' | 'na'; ids?: string[] }) => {
  const items = JSON.parse(validSpecWriterChecklist('ALP-001/S1').slice('checklist: '.length)) as { item: string }[];
  const entry = c1.outcome === 'na' ? { item: 'C1', outcome: 'na', reason: 'Nothing else is affected.' } : { item: 'C1', outcome: c1.outcome, ids: c1.ids };
  return `checklist: ${JSON.stringify(items.map((i) => (i.item === 'C1' ? entry : i)))}`;
};
const COVERED = checklist({ outcome: 'scenarios', ids: ['ALP-001/S1'] });
const done = (changed: string[], list = COVERED, role = 'spec-writer', result = 'done') =>
  report(`role: ${role}\nticket: PROP-201\nresult: ${result}\nsummary: Done.\nchanged: ${JSON.stringify(changed)}\n${list}`);
const edit = { [ALP]: feature(S1(3), R1) };
const unedited = (problems: string[]) => problems.filter((p) => p.includes('does not edit'));

describe('PIP-038 a changed list the branch contradicts', () => {
  it('PIP-038/S1 A changed list names a unit the branch leaves alone', () => {
    expect(check(edit, done(['ALP-001/S1', 'BET-001']))).toEqual(['changed lists 1 unit the branch does not edit: BET-001; remove it from changed, or make the change']);
  });

  it('PIP-038/S2 A unit the branch edits, or holds an edit of, is accepted', () => {
    const contracts = readFileSync(new URL('./lint-cases/_base/spec/modules/alpha/contracts.md', import.meta.url), 'utf8').replace("The widget's size. Type: number", "The widget's size in cells. Type: number");
    const after = { [ALP]: feature(S1(3), '- R1: Every widget has a size of at least 2 (INV-001)'), [CONTRACTS]: contracts };
    const problems = check(after, done(['ALP-001', 'ALP-001/R1', 'ALP-001/S1', 'alpha.Widget', 'alpha.Widget.size']));
    expect(unedited(problems)).toEqual([]);
  });

  it('PIP-038/S3 Many unedited units are named briefly', () => {
    const features = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`modules/alpha/features/ALP-${String(i + 2).padStart(3, '0')}-extra.md`, extra(i + 2)]));
    const ids = Array.from({ length: 14 }, (_, i) => `ALP-${String(i + 2).padStart(3, '0')}`);
    const problems = check(edit, done(['ALP-001/S1', ...ids]), features);
    expect(unedited(problems)).toEqual([`changed lists 14 units the branch does not edit: ${ids.slice(0, 12).join(', ')} and 2 more; remove them from changed, or make the change`]);
  });

  it('PIP-038/S4 A removed unit and a name that is no unit give no problem here', () => {
    const base = { [ALP]: feature(`${S1(2)}\n\n${S2}`, R1) };
    const after = { [ALP]: feature(S1(2), R1, 'retired: [S2]\n') };
    const problems = check(after, done(['ALP-001/S2', 'NOPE-001/S1']), base);
    expect(unedited(problems)).toEqual([]);
    expect(problems).toContain('changed lists NOPE-001/S1, which does not exist');
  });
});

describe('PIP-038 a neighbours answer of na against what spec impact reaches', () => {
  const NA = checklist({ outcome: 'na' });
  it('PIP-038/S5 A neighbours answer of na, with features that spec impact reaches', () => {
    expect(check(edit, done(['ALP-001/S1'], NA))).toEqual(['checklist C1 is na, but spec impact reaches 1 feature (BET-001); cite the scenarios that show it still holds, or change it too']);
  });

  it('PIP-038/S6 Citing scenarios, or reaching no feature, is accepted', () => {
    expect(check(edit, done(['ALP-001/S1'], checklist({ outcome: 'scenarios', ids: ['BET-001/S1'] })))).toEqual([]);
    const apart = '---\nid: BET-001\ntitle: Order a widget\nmodule: beta\nstatus: active\nwrites: [beta.Order.total]\n---\n## Intent\nLet the user order.\n\n## Behaviour\n### S1: Order priced\nGiven an order is open\nWhen the user orders it\nThen beta.Order.total is 20\n\n## Rules\nNone\n\n## Out of scope\nNone\n';
    expect(check(edit, done(['ALP-001/S1'], NA), { [BET]: apart })).toEqual([]);
  });

  it.each([
    { defect: 'changed list', ledger: true, neighbours: false },
    { defect: 'C1 answer', ledger: false, neighbours: true },
    { defect: 'both', ledger: true, neighbours: true },
  ])('PIP-038/S7 An unbacked changed entry or a contradicted C1 answer stops the stage before commands ($defect)', async ({ ledger, neighbours }) => {
    const ticket = 'PROP-201';
    const role = 'spec-writer';
    const fixture = gitFixture('spec-stage-claims', {
      fixture: LINT_BASE,
      setup(repo) {
        const path = join(repo, 'spec/config.json');
        const config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
        config.checkCommands = [{ command: 'touch .git/all-stage-check-ran', stages: 'all' }];
        config.testCommand = `touch .git/test-command-ran && printf '%s\\n' '{"testResults":[]}' > "{report}"`;
        writeFileSync(path, JSON.stringify(config));
        writeFileSync(join(repo, 'tickets', `${ticket}.md`), ticketOf(fx.tickets, ticket).text.replace(/^touches: .*$/m, 'touches: [ALP-001]'));
        mkdirSync(join(repo, 'src'));
        writeFileSync(join(repo, 'src/app.ts'), 'export const size = 2;\n');
      },
    });
    const started = await fixture.spec('', 'ticket', 'start', ticket, role);
    expect(started.code, started.stderr).toBe(0);
    writeFileSync(join(fixture.repo, 'spec', ALP), feature(S1(3), '- R1: Every widget has a size of at least 3 (INV-001)'));
    writeFileSync(join(fixture.repo, 'src/app.ts'), 'export const size = 3;\n');

    const expected = [{ kind: 'paths', class: 'work', text: 'the spec-writer changes spec files only; revert src/app.ts' }];
    if (ledger) expected.push({ kind: 'ledger', class: 'structural', text: 'changed lists 1 unit the branch does not edit: BET-001; remove it from changed, or make the change' });
    if (neighbours) expected.push({ kind: 'neighbours', class: 'structural', text: 'checklist C1 is na, but spec impact reaches 1 feature (BET-001); cite the scenarios that show it still holds, or change it too' });
    const message = done(ledger ? ['ALP-001/S1', 'BET-001'] : ['ALP-001/S1'], neighbours ? NA : COVERED);
    const expectNoCommands = (invocation: string) => {
      for (const marker of ['all-stage-check-ran', 'test-command-ran']) {
        expect.soft(existsSync(join(fixture.repo, '.git', marker)), `${invocation}: ${marker}`).toBe(false);
      }
    };

    const checked = await fixture.spec(message, 'check-report', role, ticket, '--format', 'json');
    expect(checked.code, checked.stderr).toBe(1);
    const result = JSON.parse(checked.stdout) as ReportCheck;
    expect.soft(result.ok).toBe(false);
    expect.soft(result.problems).toEqual(expect.arrayContaining(expected.map(({ text }) => text)));
    expect.soft(new Set(result.found?.filter(({ kind }) => ['paths', 'ledger', 'neighbours'].includes(kind)))).toEqual(new Set(expected));
    expectNoCommands('check-report');
    expect(loadReportRefusals(fixture.repo, ticket, role)).toBe(0);

    const advance = await fixture.spec(message, 'ticket', 'advance', ticket, '--report', '-');
    expect(advance.code, advance.stderr).toBe(1);
    expect.soft(advance.stderr).toContain('report refused (attempt 1 of 3):');
    for (const { text } of expected) expect.soft(advance.stderr).toContain(text);
    expectNoCommands('ticket advance');
    expect(loadReportRefusals(fixture.repo, ticket, role)).toBe(1);
  }, 120_000);

  it('PIP-038/S8 Only a done report with a known comparison is checked', () => {
    const lists = done(['ALP-001/S1', 'BET-001'], NA);
    expect(check(edit, lists, {}, true).filter((p) => p.includes('does not edit') || p.includes('spec impact'))).toEqual([]);
    expect(check(edit, done(['ALP-001/S1', 'BET-001'], NA, 'spec-writer', 'blocked'))).not.toEqual(expect.arrayContaining([expect.stringContaining('does not edit')]));
  });
});

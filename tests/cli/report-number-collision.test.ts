import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { gitFixture, report, validSpecWriterChecklist } from '../helpers';

type Fx = ReturnType<typeof gitFixture>;
const fixtures: Fx[] = [];
afterAll(() => {
  for (const fx of fixtures) fx.cleanup();
});

const FEATURE = 'spec/modules/settings/features/SET-001-enable-providers.md';
const R1 = '- R1: A provider needs an API key before it can be enabled\n';

/** A scenario number and a rule number that SET-001 gains, with the words that make their text differ. */
interface Units {
  scenario: number;
  rule: number;
  title: string;
  ruleText: string;
  word: string;
}
const theirs: Units = { scenario: 4, rule: 2, title: 'Stats name the stage', ruleText: 'Stats name the stage of each provider', word: 'stats' };
const mine: Units = { scenario: 4, rule: 2, title: 'A refused report is counted', ruleText: 'A refused report is counted', word: 'refusal' };

function addUnits(dir: string, u: Units): void {
  const path = join(dir, FEATURE);
  const scenario = `### S${String(u.scenario)}: ${u.title}\nGiven settings.ApiKey exists for "${u.word}"\nWhen the user enables "${u.word}"\nThen providers.ProviderConfig lists "${u.word}" as enabled (R${String(u.rule)})\n\n`;
  const text = readFileSync(path, 'utf8');
  if (!text.includes('## Rules') || !text.includes(R1)) throw new Error('SET-001 is not as the fixture has it');
  writeFileSync(path, text.replace('## Rules', `${scenario}## Rules`).replace(R1, `${R1}- R${String(u.rule)}: ${u.ruleText}\n`));
}

const ticketFile = (dir: string, id: string) => join(dir, 'tickets', `${id}.md`);
const recordedEntry = '  - at: 2026-10-27T10:00:00.000Z\n    role: spec-writer\n    result: done\n    summary: Specified it\n    verdict: null\n    assumed: []\n';
const running = (text: string) => text.replace(/^status: .*$/m, 'status: in_progress').replace(/^stage: .*$/m, 'stage: spec-writer');

/** A change to the spec folder of a checkout. */
type Edit = (dir: string) => void;
type State = 'recorded' | 'unrecorded' | 'merged';

/** A ticket in flight: its spec stage is recorded, running but not recorded, or its branch merged into main. */
interface Other {
  id: string;
  state: State;
  edit: Edit;
}

/** The ticket text with one recorded spec-writer stage in its history. */
function withRecordedStage(id: string, text: string): string {
  const empty = /^history: \[\]$/m;
  const recorded = empty.test(text) ? text.replace(empty, `history:\n${recordedEntry.trimEnd()}`) : text.replace('\nquestions:\n', `\nhistory:\n${recordedEntry}questions:\n`);
  if (recorded === text) throw new Error(`${id} has no history or questions line to put its recorded stage in`);
  return recorded;
}

/**
 * PROP-201 runs its spec-writer stage on ticket/PROP-201, which is checked out; its edit (`ours`) is
 * uncommitted. Each of `others` is a branch from main that made its own edit.
 */
function build(others: Other[], ours: Edit): Fx {
  const fx = gitFixture('spec-report-collision');
  fixtures.push(fx);
  fx.git('checkout', '-q', '-b', 'ticket/PROP-201');
  writeFileSync(ticketFile(fx.repo, 'PROP-201'), running(readFileSync(ticketFile(fx.repo, 'PROP-201'), 'utf8')));
  fx.git('add', '-A');
  fx.git('commit', '-q', '-m', 'PROP-201: started');
  fx.git('checkout', '-q', 'main');

  for (const other of others) {
    fx.git('checkout', '-q', '-b', `ticket/${other.id}`);
    other.edit(fx.repo);
    const text = readFileSync(ticketFile(fx.repo, other.id), 'utf8');
    writeFileSync(ticketFile(fx.repo, other.id), other.state === 'unrecorded' ? running(text) : withRecordedStage(other.id, text));
    fx.git('add', '-A');
    fx.git('commit', '-q', '-m', `${other.id} spec-writer: Specified it`);
    fx.git('checkout', '-q', 'main');
    if (other.state === 'merged') {
      const merged = fx.git('merge', '-q', '--no-ff', '-m', `merge ${other.id}`, `ticket/${other.id}`);
      expect(merged.code, merged.stderr).toBe(0);
    }
  }

  fx.git('checkout', '-q', 'ticket/PROP-201');
  ours(fx.repo);
  return fx;
}

/** ticket/PROP-202 added SET-001's units, in the state `other` says; `ours` and `theirUnits` say what each branch adds. */
function scene(other: State, ours: Units, theirUnits: Units = theirs): Fx {
  return build(
    [
      {
        id: 'PROP-202',
        state: other,
        edit: (dir) => {
          addUnits(dir, theirUnits);
        },
      },
    ],
    (dir) => {
      addUnits(dir, ours);
    },
  );
}

async function problems(fx: Fx, extra = ''): Promise<string[]> {
  const message = report('role: spec-writer\nticket: PROP-201\nresult: done\nsummary: Counted the refusals\n' + extra + validSpecWriterChecklist('PRV-001/S1'));
  const out = await fx.spec(message, 'check-report', 'spec-writer', 'PROP-201', '--format', 'json');
  const checked = JSON.parse(out.stdout) as { ok: boolean; problems: string[] };
  expect(checked.ok, out.stdout).toBe(checked.problems.length === 0);
  expect(out.code, out.stdout).toBe(checked.ok ? 0 : 1);
  return checked.problems;
}
/** PIP-007/R11: the problem for a top-level ID, naming the next free ID. */
const takenBy = (id: string, next: string, ticket = 'PROP-202') => `${id} is also new on ticket/${ticket}, whose spec stage is recorded; take ${next}, or wait for ${ticket} to merge`;

const member = (text: string): Edit => (dir) => {
  const path = join(dir, 'spec/modules/settings/contracts.md');
  const before = readFileSync(path, 'utf8');
  const after = before.replace('### settings.MissingApiKey',
    `#### settings.ApiKey.limit\n${text}. Type: number\n\n### settings.MissingApiKey`);
  writeFileSync(path, after);
  expect(readFileSync(path, 'utf8')).toContain(`settings.ApiKey.limit\n${text}`);
};

const specFile = (dir: string, path: string) => join(dir, 'spec', path);

/** Appends an invariant to core/invariants.md. */
const invariant =
  (n: number, text: string): Edit =>
  (dir) => {
    const path = specFile(dir, 'core/invariants.md');
    writeFileSync(path, `${readFileSync(path, 'utf8')}\n\n### INV-${String(n).padStart(3, '0')}: ${text}\nApplies to: providers.ProviderConfig.enabled\n${text} always holds.\n`);
  };

/** Adds a decision file. */
const decision =
  (n: number, text: string): Edit =>
  (dir) => {
    const id = `ADR-${String(n).padStart(3, '0')}`;
    writeFileSync(specFile(dir, `decisions/${id}-new-decision.md`), `---\nid: ${id}\ntitle: ${text}\nstatus: accepted\n---\n## Decision\n${text}.\n\n## Consequences\n- ${text} is kept.\n\n## Context\nNone.\n\n## Alternatives\n- Do nothing: rejected.\n`);
  };

/** Adds a settings feature whose scenarios are the same on every branch; only its intent differs. */
const feature =
  (n: number, intent: string): Edit =>
  (dir) => {
    const id = `SET-${String(n).padStart(3, '0')}`;
    writeFileSync(
      specFile(dir, `modules/settings/features/${id}-new-feature.md`),
      `---\nid: ${id}\ntitle: New feature\nmodule: settings\nstatus: active\nwrites: [settings.ApiKey]\n---\n## Intent\n${intent}.\n\n## Behaviour\n### S1: Add a key\nGiven no settings.ApiKey exists for "gpt"\nWhen the user adds the key "sk-gpt-1234" for "gpt"\nThen settings.ApiKey holds "sk-gpt-1234" for "gpt"\n\n## Rules\nNone\n\n## Out of scope\n- Nothing else\n`,
    );
  };

/** Adds a screen file. */
const screen =
  (n: number, text: string): Edit =>
  (dir) => {
    const id = `UI-${String(n).padStart(3, '0')}`;
    writeFileSync(specFile(dir, `ui/${id}-new-screen.md`), `---\nid: ${id}\ntitle: New screen\nstatus: active\nshows: [providers.FallbackTriggered]\n---\n## Layout\n${text}.\n\n## States\n- Hidden: the default.\n- Shown: after a fallback.\n\n## Copy\n- Notice: "${text}"\n`);
  };

/** Adds a contract to settings and a module: units that are named, not numbered. */
const named =
  (text: string): Edit =>
  (dir) => {
    const contracts = specFile(dir, 'modules/settings/contracts.md');
    writeFileSync(contracts, `${readFileSync(contracts, 'utf8')}\n\n### settings.Theme\nKind: entity · Status: active\n${text}.\n`);
    mkdirSync(specFile(dir, 'modules/billing'), { recursive: true });
    writeFileSync(specFile(dir, 'modules/billing/_module.md'), `---\nid: billing\nprefix: BIL\ndomain: workspace\nstatus: active\n---\n${text}.\n\n## Owns\n- Invoices\n\n## Non-goals\n- Refunds\n`);
  };

const all =
  (...edits: Edit[]): Edit =>
  (dir) => {
    for (const edit of edits) edit(dir);
  };

function tips(fx: Fx) {
  return fx.git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads').stdout;
}

describe('PIP-007 report collision checks', () => {
  it('PIP-007/S22 A shared new scenario or rule ID does not refuse a report', async () => {
    for (const state of ['recorded', 'merged'] as const) {
      const fx = scene(state, mine);
      const before = tips(fx);
      const text = readFileSync(join(fx.repo, FEATURE), 'utf8');
      expect(text).toContain('### S4: ' + mine.title);
      expect(text).toContain('- R2: ' + mine.ruleText);
      const found = await problems(fx);
      expect.soft(found, state).toEqual([]);
      expect(tips(fx)).toBe(before);
      expect(readFileSync(join(fx.repo, FEATURE), 'utf8')).toBe(text);
    }
  }, 180_000);

  it('PIP-007/S23 A shared new invariant number does not refuse a report', async () => {
    for (const [label, theirs, ours] of [
      ['invariant', invariant(3, 'A light lane only skips stages'), invariant(3, 'A report is read once')],
      ['decision', decision(3, 'Fallback is shown'), decision(3, 'Fallback is hidden')],
      ['feature', feature(3, 'Rename keys'), feature(3, 'Delete keys')],
      ['member', member('An upper bound'), member('A lower bound')],
    ] as const) {
      const fx = build([{ id: 'PROP-202', state: 'recorded', edit: theirs }], ours);
      const before = tips(fx);
      expect.soft(await problems(fx), label).toEqual([]);
      expect(tips(fx)).toBe(before);
    }
  }, 180_000);

  const first: Other = { id: 'PROP-202', state: 'recorded', edit: screen(4, 'A settings screen') };
  const chat = screen(4, 'A chat screen');

  it('PIP-007/S24 A screen number another running spec stage took is still refused', async () => {
    const recorded = build([{ ...first, edit: all(first.edit, named('Their words')) }], all(chat, named('Our words')));
    expect(await problems(recorded)).toEqual([takenBy('UI-004', 'UI-005')]);

    const merged = build([{ ...first, state: 'merged' }], chat);
    expect(await problems(merged)).not.toContain(takenBy('UI-004', 'UI-005'));
    const lint = await merged.spec('', 'lint', '--base', 'main');
    expect(lint.code).toBe(1);
    expect(lint.stdout + lint.stderr).toMatch(/L035[^\n]*UI-004|UI-004[^\n]*L035/);
  }, 180_000);

  it('PIP-007/S25 The suggested screen number is free on every branch compared', async () => {
    const second: Other = { id: 'PROP-206', state: 'recorded', edit: all(screen(4, 'A history screen'), screen(5, 'A queue screen')) };
    const clash = build([first, second], chat);
    expect(await problems(clash)).toEqual([takenBy('UI-004', 'UI-006')]);

    const free = build([first, second], screen(6, 'A chat screen'));
    expect(await problems(free)).toEqual([]);

    const taken = build([first, { ...second, edit: all(second.edit, screen(6, 'A reports screen')) }], screen(6, 'A chat screen'));
    expect(await problems(taken)).toEqual([takenBy('UI-006', 'UI-007', 'PROP-206')]);
  }, 180_000);

  it('PIP-007/S26 A report cannot hide a screen ID it added', async () => {
    const fx = build([first], chat);
    expect(await problems(fx, 'changed: [SET-002/S1]\n')).toContain(takenBy('UI-004', 'UI-005'));
  }, 180_000);

  it('PIP-007/S27 Several refused screen IDs get distinct suggestions', async () => {
    const fx = build([{ ...first, edit: all(first.edit, screen(5, 'A history screen')) }], all(chat, screen(5, 'A reports screen')));
    expect(await problems(fx)).toEqual([takenBy('UI-004', 'UI-006'), takenBy('UI-005', 'UI-007')]);
  }, 180_000);
});

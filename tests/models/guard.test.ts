import { describe, expect, it } from 'vitest';
import { compareIntent } from '../../models/guard';

const path = 'models/pipeline/order.invariants.ts';
const decision = 'ADR-999';
const gap = [{ model: 'order', invariant: 'finishes', shape: 'demo', finding: 'F1' }];
const source = `
const check = (name, rule, holds) => ({ name, rule, violations: holds });
const permitted = (edge) => edge.status === 'done';
export const invariants = [
  check('finishes', 'S1', (edge) => permitted(edge)),
];
export const witnesses = [
  { name: 'resumes', rule: 'S2', reached: (edge) => edge.status === 'open' },
];
`;

const files = (text = source, extra: [string, string][] = []) => new Map([[path, text], ...extra]);

const adrPath = 'spec/decisions/ADR-999-example.md';
const adr = (status: string, body: string) => `---\nid: ADR-999\ntitle: "Example"\nstatus: ${status}\n---\n## Decision\n${body}\n`;
const digestOf = (base: Map<string, string>, after: Map<string, string>) => {
  const change = /; ([0-9a-f]{64})\]$/.exec(compareIntent(base, after).lines[0] ?? '')?.[1];
  if (!change) throw new Error('test fixture has no change to approve');
  return change;
};

/** The change as a person approves it: an accepted ADR listing the digest, cited by an entry of models/approvals.json. */
function approve(base: Map<string, string>, after: Map<string, string>, status = 'accepted') {
  const change = digestOf(base, after);
  return new Map([
    ...after,
    ['models/approvals.json', JSON.stringify([{ change, decision }])],
    [adrPath, adr(status, `approves: ${change}\n`)],
  ]);
}

describe('model intent: weakenings need approval, the rest is review-visible', () => {
  it('requires an exact approval for new known unspecified surface and permits removing an entry', () => {
    const manifest = 'models/completeness/known-unspecified.json';
    const entry = { category: 'option', scope: 'find', name: '--fixture', reason: 'known gap in the fixture' };
    const before = files();
    const after = files(source, [[manifest, JSON.stringify([entry])]]);
    const addition = compareIntent(before, after);
    expect(addition.failed).toBe(true);
    expect(addition.lines).toEqual([expect.stringContaining('known unspecified "option / find / --fixture" [approval required;')]);
    expect(compareIntent(before, approve(before, after)).failed).toBe(false);
    expect(compareIntent(after, before)).toEqual({
      failed: false, lines: [], review: ['- removed ' + manifest + ': known unspecified "option / find / --fixture"'],
    });
    const reworded = files(source, [[manifest, JSON.stringify([{ ...entry, reason: 'edited reason' }])]]);
    expect(compareIntent(after, reworded)).toEqual({
      failed: false, lines: [], review: ['~ changed ' + manifest + ': known unspecified "option / find / --fixture"'],
    });
  });
  it('accepts a new invariant and witness and lists them for review', () => {
    const added = source.replace("check('finishes'", "check('opens', 'S3', (edge) => edge.status),\n  check('finishes'")
      .replace("{ name: 'resumes'", "{ name: 'can close', rule: 'S4', reached: (edge) => edge.status },\n  { name: 'resumes'");
    expect(compareIntent(files(), files(added))).toEqual({
      failed: false,
      lines: [],
      review: [`+ added ${path}: invariant "opens"`, `+ added ${path}: witness "can close"`],
    });
  });

  it('rejects removals and treats a rename as a removal and an addition', () => {
    const edited = source.replace("check('finishes', 'S1', (edge) => permitted(edge)),", '').replace("'resumes'", "'restarts'");
    expect(compareIntent(files(), files(edited))).toEqual({
      failed: true,
      lines: [
        expect.stringContaining('- removed ' + path + ': invariant "finishes" [approval required;'),
        expect.stringContaining('- removed ' + path + ': witness "resumes" [approval required;'),
      ],
      review: ['+ added ' + path + ': witness "restarts"'],
    });
  });

  it('rejects an edit to a witness body: a loosened witness can be reached trivially', () => {
    const edited = source.replace("reached: (edge) => edge.status === 'open'", 'reached: () => true');
    const result = compareIntent(files(), files(edited));
    expect(result.failed).toBe(true);
    expect(result.lines).toEqual([expect.stringContaining('~ changed ' + path + ': witness "resumes" [approval required;')]);
    const approved = approve(files(), files(edited));
    expect(compareIntent(files(), approved).failed).toBe(false);
  });

  it.each([
    ['inline predicate', source.replace('(edge) => permitted(edge)', '() => true')],
    ['local predicate helper', source.replace("edge.status === 'done'", 'Boolean(edge.status)')],
  ])('rejects an edit to the %s', (_name, edited) => {
    const result = compareIntent(files(), files(edited));
    expect(result.failed).toBe(true);
    expect(result.lines).toEqual([expect.stringContaining('~ changed ' + path + ': invariant "finishes"')]);
  });

  it('accepts a removal approved by an accepted ADR that lists its digest', () => {
    const removed = files(source.replace("check('finishes', 'S1', (edge) => permitted(edge)),", ''));
    const approved = approve(files(), removed);
    expect(compareIntent(files(), approved)).toEqual({
      failed: false, lines: [expect.stringContaining('[approved ADR-999;')], review: [],
    });
  });

  it('fails when the ADR is missing, not accepted, lists another digest or the approvals entry is absent', () => {
    const removed = files(source.replace("check('finishes', 'S1', (edge) => permitted(edge)),", ''));
    const approved = approve(files(), removed);
    const without = (path: string) => new Map([...approved].filter(([name]) => name !== path));
    expect(compareIntent(files(), without(adrPath)).failed).toBe(true);
    expect(compareIntent(files(), without('models/approvals.json')).failed).toBe(true);
    for (const status of ['proposed', 'superseded']) expect(compareIntent(files(), approve(files(), removed, status)).failed).toBe(true);
    const other = new Map(approved).set(adrPath, adr('accepted', `approves: ${'0'.repeat(64)}`));
    expect(compareIntent(files(), other).failed).toBe(true);
    const longer = new Map(approved).set(adrPath, adr('accepted', `approves: ${digestOf(files(), removed)}0`));
    expect(compareIntent(files(), longer).failed).toBe(true);
    const prose = new Map(approved).set(adrPath, adr('accepted', `This ADR does not approve ${digestOf(files(), removed)} yet.`));
    expect(compareIntent(files(), prose).failed).toBe(true);
    // An ADR that lists the digest but is not cited by an approvals entry approves nothing.
    expect(compareIntent(files(), new Map(approved).set('models/approvals.json', '[]')).failed).toBe(true);
    expect(compareIntent(files(), new Map(approved).set('models/approvals.json',
      JSON.stringify([{ change: digestOf(files(), removed), decision: 'ADR-998' }]))).failed).toBe(true);
  });

  it('approves each digest the ADR lists, one per line', () => {
    const removed = files(source.replace("check('finishes', 'S1', (edge) => permitted(edge)),", '').replace("'resumes'", "'restarts'"));
    const first = compareIntent(files(), removed).lines.map((line) => /; ([0-9a-f]{64})\]$/.exec(line)?.[1] ?? '');
    expect(first).toHaveLength(2);
    const [one = '', two = ''] = first;
    const listed = (digests: string[]) => new Map([...removed,
      ['models/approvals.json', JSON.stringify(digests.map((change) => ({ change, decision })))],
      [adrPath, adr('accepted', digests.map((change) => `approves: ${change}`).join('\n'))]]);
    expect(compareIntent(files(), listed([one, two])).failed).toBe(false);
    // The reason may follow the digest on its line.
    const reasoned = new Map(listed([one, two])).set(adrPath, adr('accepted', `approves: ${one}  the first, because\n- approves: ${two} (the second)`));
    expect(compareIntent(files(), reasoned).failed).toBe(false);
    expect(compareIntent(files(), listed([one])).failed).toBe(true);
  });

  it('rejects a known gap until an accepted ADR lists the exact entry', () => {
    const after = files(source, [['models/known-gaps.json', JSON.stringify(gap)]]);
    expect(compareIntent(files(), after)).toEqual({
      failed: true, lines: [expect.stringContaining('+ added models/known-gaps.json: known gap "order / finishes / demo"')], review: [],
    });
    const approved = approve(files(), after);
    expect(compareIntent(files(), approved).failed).toBe(false);
    approved.set('models/known-gaps.json', JSON.stringify([{ ...gap[0], finding: 'F2' }]));
    expect(compareIntent(files(), approved).failed).toBe(true);
  });

  it('rejects dynamic or duplicate registrations instead of hiding names', () => {
    expect(() => compareIntent(files(), files(source.replace("'finishes'", 'someName()')))).toThrow('needs a literal name');
    expect(() => compareIntent(files(), files(source.replace("check('finishes'", "check('finishes', 'S3', () => true),\n  check('finishes'"))))
      .toThrow('duplicate invariant "finishes"');
  });
});

const qntPath = 'models/workspace/demo.qnt';
const gatePath = 'models/workspace/demo.gate.json';
const qnt = `
// A demo model.
module demo {
  const STRICT: bool
  var st: int
  pure def small(n: int): bool = n < 3
  val inv_small = small(st)       // must hold
  val inv_other =
    st >= 0 and
    st < 9
  val w_reaches = not(st == 2)
}
module code_now { import demo(STRICT = true).* }
module blind { import demo(STRICT = false).* }
`;
const gate: { main: string; runs: { step: string; samples: number; steps: number; invariants: string[] }[]; known: Record<string, string> } = {
  main: 'code_now',
  runs: [{ step: 'step', samples: 300, steps: 120, invariants: ['inv_small', 'inv_other'] }],
  known: { inv_gap: 'C1: a known finding' },
};
const quintFiles = (model = qnt, manifest: unknown = gate, extra: [string, string][] = []) =>
  new Map([[qntPath, model], [gatePath, JSON.stringify(manifest)], ...extra]);
const withGate = (change: Partial<typeof gate> | ((g: typeof gate) => typeof gate)) =>
  typeof change === 'function' ? change(structuredClone(gate)) : { ...structuredClone(gate), ...change };

describe('append-only Quint models and gate manifests', () => {
  it('ignores whitespace, comments and layout', () => {
    const reformatted = qnt.replace('// must hold', '/* still holds */').replace('st >= 0 and\n    st < 9', 'st >= 0 and st < 9')
      .replace('val inv_small = small(st)', 'val  inv_small  =  small( st )');
    expect(compareIntent(quintFiles(), quintFiles(reformatted))).toEqual({ failed: false, lines: [], review: [] });
  });

  it('PIP-036/S4 protects a required Quint witness and its sample budget', () => {
    const witness = { name: 'w_reaches', step: 'step', samples: 300, steps: 150 };
    const before = quintFiles(qnt, { ...gate, witnesses: [witness] });
    const removed = compareIntent(before, quintFiles(qnt, gate));
    expect(removed.failed).toBe(true);
    expect(removed.lines).toContainEqual(expect.stringContaining('gate witness "w_reaches" [approval required;'));
    const lowered = compareIntent(before, quintFiles(qnt, { ...gate, witnesses: [{ ...witness, samples: 299 }] }));
    expect(lowered.failed).toBe(true);
    expect(lowered.lines).toContainEqual(expect.stringContaining('gate witness samples "w_reaches" (300 → 299)'));
  });

  it('rejects a changed invariant body', () => {
    const result = compareIntent(quintFiles(), quintFiles(qnt.replace('st < 9', 'st < 9 or st == 9')));
    expect(result.failed).toBe(true);
    expect(result.lines).toEqual([expect.stringContaining(`~ changed ${qntPath}: invariant "inv_other" [approval required;`)]);
  });

  it('rejects a removed witness and an invariant renamed away', () => {
    const result = compareIntent(quintFiles(), quintFiles(qnt.replace('  val w_reaches = not(st == 2)\n', '').replace('inv_small', 'inv_smaller')));
    expect(result.failed).toBe(true);
    expect(result.lines).toEqual([
      expect.stringContaining(`- removed ${qntPath}: invariant "inv_small" [approval required;`),
      expect.stringContaining(`- removed ${qntPath}: witness "w_reaches" [approval required;`),
    ]);
    expect(result.review).toEqual([`+ added ${qntPath}: invariant "inv_smaller"`]);
  });

  it('rejects a changed witness body, unlike an intent file', () => {
    const result = compareIntent(quintFiles(), quintFiles(qnt.replace('not(st == 2)', 'true')));
    expect(result.failed).toBe(true);
    expect(result.lines).toEqual([expect.stringContaining(`~ changed ${qntPath}: witness "w_reaches" [approval required;`)]);
  });

  it('accepts a new invariant, a new witness and a new helper', () => {
    const added = qnt.replace('  val w_reaches', '  pure def extra(n: int): bool = n > 0\n  val inv_new = extra(st)\n  val w_new = not(st == 1)\n  val w_reaches');
    expect(compareIntent(quintFiles(), quintFiles(added))).toEqual({
      failed: false,
      lines: [],
      review: [`+ added ${qntPath}: invariant "inv_new"`, `+ added ${qntPath}: witness "w_new"`],
    });
  });

  it('accepts a change to an invariant approved by an accepted ADR', () => {
    const base = quintFiles();
    const weaker = quintFiles(qnt.replace('small(st)', 'true'));
    const approved = approve(base, weaker);
    expect(compareIntent(base, approved)).toEqual({ failed: false, lines: [expect.stringContaining('[approved ADR-999;')], review: [] });
    approved.set(qntPath, qnt.replace('small(st)', 'st < 100'));
    expect(compareIntent(base, approved).failed).toBe(true);
  });

  it('lists a changed variant config for review without an approval, in the gate main module or one it imports', () => {
    const changed = compareIntent(quintFiles(), quintFiles(qnt.replace('demo(STRICT = true)', 'demo(STRICT = false)')));
    expect(changed).toEqual({ failed: false, lines: [], review: [`~ changed ${qntPath}: variant config "code_now"`] });
    // A module the gate's main does not import is not its variant config.
    expect(compareIntent(quintFiles(), quintFiles(qnt.replace('demo(STRICT = false)', 'demo(STRICT = true)'))))
      .toEqual({ failed: false, lines: [], review: [] });
    expect(compareIntent(quintFiles(), quintFiles(qnt.replace('const STRICT: bool', 'const STRICT: int')))).toEqual({
      failed: false, lines: [], review: [`~ changed ${qntPath}: variant config "code_now"`],
    });
  });

  it('still rejects an invariant body edited together with a variant change', () => {
    const result = compareIntent(quintFiles(), quintFiles(qnt.replace('demo(STRICT = true)', 'demo(STRICT = false)').replace('st < 9', 'true')));
    expect(result.failed).toBe(true);
    expect(result.lines).toEqual([expect.stringContaining(`~ changed ${qntPath}: invariant "inv_other" [approval required;`)]);
    expect(result.review).toEqual([`~ changed ${qntPath}: variant config "code_now"`]);
  });

  it('rejects an added known entry', () => {
    const result = compareIntent(quintFiles(), quintFiles(qnt, withGate((g) => ({ ...g, known: { ...g.known, inv_small: 'C2: excused' } }))));
    expect(result.failed).toBe(true);
    expect(result.lines).toEqual([expect.stringContaining(`+ added ${gatePath}: gate known "inv_small" [approval required;`)]);
  });

  it('rejects a known entry moved to another invariant name', () => {
    const result = compareIntent(quintFiles(), quintFiles(qnt, withGate({ known: { inv_other: 'C1: a known finding' } })));
    expect(result.failed).toBe(true);
    expect(result.lines).toEqual([
      expect.stringContaining(`- removed ${gatePath}: gate known "inv_gap" (not moved into a gated run) [approval required;`),
      expect.stringContaining(`+ added ${gatePath}: gate known "inv_other" [approval required;`),
    ]);
    expect(result.review).toEqual([]);
  });

  it('lists a known entry moved into a gated run for review without an approval', () => {
    const moved = withGate((g) => ({ ...g, known: {}, runs: g.runs.map((run) => ({ ...run, invariants: [...run.invariants, 'inv_gap'] })) }));
    expect(compareIntent(quintFiles(), quintFiles(qnt, moved))).toEqual({
      failed: false, lines: [],
      review: [`- removed ${gatePath}: gate known "inv_gap"`, `+ added ${gatePath}: gate invariant "step / inv_gap"`],
    });
  });

  it('rejects a known entry removed without moving its invariant into a gated run: it would no longer be checked', () => {
    const result = compareIntent(quintFiles(), quintFiles(qnt, withGate({ known: {} })));
    expect(result.failed).toBe(true);
    expect(result.lines).toEqual([expect.stringContaining(`- removed ${gatePath}: gate known "inv_gap" (not moved into a gated run) [approval required;`)]);
  });

  it('lists a reworded known reason for review without an approval, in the gate and in known-gaps.json', () => {
    expect(compareIntent(quintFiles(), quintFiles(qnt, withGate({ known: { inv_gap: 'C9: the same finding, reworded' } })))).toEqual({
      failed: false, lines: [], review: [`~ changed ${gatePath}: gate known "inv_gap"`],
    });
    const before = files(source, [['models/known-gaps.json', JSON.stringify(gap)]]);
    const after = files(source, [['models/known-gaps.json', JSON.stringify([{ ...gap[0], finding: 'F2' }])]]);
    expect(compareIntent(before, after)).toEqual({
      failed: false, lines: [], review: ['~ changed models/known-gaps.json: known gap "order / finishes / demo"'],
    });
    expect(compareIntent(before, files(source))).toEqual({
      failed: false, lines: [], review: ['- removed models/known-gaps.json: known gap "order / finishes / demo"'],
    });
  });

  it('rejects a known gap whose invariant name changed', () => {
    const before = files(source, [['models/known-gaps.json', JSON.stringify(gap)]]);
    const after = files(source, [['models/known-gaps.json', JSON.stringify([{ ...gap[0], invariant: 'opens' }])]]);
    const result = compareIntent(before, after);
    expect(result.failed).toBe(true);
    expect(result.lines).toEqual([expect.stringContaining('+ added models/known-gaps.json: known gap "order / opens / demo" [approval required;')]);
    expect(result.review).toEqual(['- removed models/known-gaps.json: known gap "order / finishes / demo"']);
  });

  it('rejects an invariant removed from a run', () => {
    const result = compareIntent(quintFiles(), quintFiles(qnt, withGate((g) => {
      g.runs[0]?.invariants.pop();
      return g;
    })));
    expect(result.failed).toBe(true);
    expect(result.lines).toEqual([expect.stringContaining(`- removed ${gatePath}: gate invariant "step / inv_other" [approval required;`)]);
  });

  it.each(['samples', 'steps'] as const)('rejects lowered %s and accepts raised ones', (field) => {
    const set = (value: number) => quintFiles(qnt, withGate((g) => {
      (g.runs[0] as Record<string, unknown>)[field] = value;
      return g;
    }));
    const lowered = compareIntent(quintFiles(), set(10));
    expect(lowered.failed).toBe(true);
    expect(lowered.lines).toEqual([expect.stringContaining(`~ lowered ${gatePath}: gate ${field} "step" (${field === 'samples' ? 300 : 120} → 10) [approval required;`)]);
    expect(compareIntent(quintFiles(), set(5000))).toEqual({
      failed: false, lines: [], review: [expect.stringContaining(`~ raised ${gatePath}: gate ${field} "step"`)],
    });
  });

  it('rejects a changed main and accepts added invariants', () => {
    const moved = compareIntent(quintFiles(), quintFiles(qnt, withGate({ main: 'blind' })));
    expect(moved.failed).toBe(true);
    expect(moved.lines[0]).toContain(`~ changed ${gatePath}: gate main "main" [approval required;`);
    const more = compareIntent(quintFiles(), quintFiles(qnt, withGate((g) => {
      g.runs[0]?.invariants.push('inv_third');
      return g;
    })));
    expect(more).toEqual({ failed: false, lines: [], review: [`+ added ${gatePath}: gate invariant "step / inv_third"`] });
  });

  it('lists a gated run added for review, and rejects a dropped test flag', () => {
    const added = compareIntent(quintFiles(), quintFiles(qnt, withGate((g) => {
      g.runs.push({ step: 'stepSafe', samples: 100, steps: 50, invariants: ['inv_small'] });
      return g;
    })));
    expect(added).toEqual({
      failed: false, lines: [],
      review: [
        `+ added ${gatePath}: gate invariant "stepSafe / inv_small"`,
        `+ added ${gatePath}: gate samples "stepSafe"`,
        `+ added ${gatePath}: gate steps "stepSafe"`,
      ],
    });
    const scripted = { main: 'code_now', test: true, runs: [], known: {} };
    const dropped = compareIntent(quintFiles(qnt, scripted), quintFiles(qnt, { ...scripted, test: false }));
    expect(dropped.failed).toBe(true);
    expect(dropped.lines).toEqual([expect.stringContaining(`- removed ${gatePath}: gate test "test" [approval required;`)]);
  });
});


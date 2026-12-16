import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitFixture, LINT_BASE } from '../helpers';

const alphaContracts = 'modules/alpha/contracts.md';
const alphaFeature = 'modules/alpha/features/ALP-001-make-a-widget.md';
const betaContracts = 'modules/beta/contracts.md';
const betaFeature = 'modules/beta/features/BET-001-order-a-widget.md';
const betaModule = 'modules/beta/_module.md';
const glossary = 'core/glossary.md';
const invariants = 'core/invariants.md';

interface Finding {
  rule: string;
  severity: 'error' | 'warning';
  file: string;
  line: number;
  id: string;
  message: string;
  fix: string;
}

function finding(rule: string, file: string, line: number, id: string, message: string, fix: string, severity: Finding['severity'] = 'error'): Finding {
  return { rule, severity, file, line, id, message, fix };
}

async function lint(setup: (dir: string) => void) {
  const { spec } = gitFixture('spec-lint-unit-status', {
    fixture: LINT_BASE,
    setup: (dir) => {
      setup(join(dir, 'spec'));
    },
  });
  const { stdout, code } = await spec('', 'lint', '--format', 'json');
  const { findings } = JSON.parse(stdout) as { findings: Finding[] };
  return { findings, code };
}

function replaceIn(dir: string, path: string, before: string, after: string) {
  const file = join(dir, path);
  const text = readFileSync(file, 'utf8');
  if (!text.includes(before)) throw new Error(`${path} is missing ${JSON.stringify(before)}`);
  writeFileSync(file, text.replace(before, after));
}

function setSizeStatus(dir: string, status: string) {
  const heading = '#### alpha.Widget.size\n';
  replaceIn(dir, alphaContracts, heading, `${heading}Status: ${status}\n`);
}

function appendInvariants(dir: string, ...sections: string[]) {
  const file = join(dir, invariants);
  const base = readFileSync(file, 'utf8').trimEnd();
  writeFileSync(file, [base, ...sections].join('\n\n') + '\n');
}

const removedBlueWidgets = '### INV-002: Widgets are blue\nStatus: removed\nWidgets used to be blue.';

describe('LNT-005 Report malformed units and format 1 leftovers (L001)', () => {
  it('LNT-005/S1 A contract kind that does not exist', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, alphaContracts, 'Kind: entity · Status: active', 'Kind: thing · Status: active');
    });
    expect(findings).toEqual([
      finding('L001', alphaContracts, 4, 'alpha.Widget',
        'the line after "### alpha.Widget" must be "Kind: <entity|event|operation|type|error> · Status: <active|deprecated|removed>"',
        'add "Kind: entity · Status: active" (or event / operation / type / error) right under the heading'),
    ]);
  });

  it('LNT-005/S2 A member before any contract', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, alphaContracts, '### alpha.Widget\n', '#### alpha.Widget.loose\nA loose field. Type: string\n\n### alpha.Widget\n');
    });
    expect(findings).toEqual([
      finding('L001', alphaContracts, 3, 'alpha.Widget.loose',
        'field "alpha.Widget.loose" is outside a contract section',
        'put fields under their "### <module>.<Name>" contract'),
    ]);
  });

  it('LNT-005/S3 A member status line that does not parse', async () => {
    const { findings } = await lint((dir) => {
      setSizeStatus(dir, 'gone');
    });
    expect(findings).toEqual([
      finding('L001', alphaContracts, 11, 'alpha.Widget.size',
        '"Status: gone" is not "Status: <active|deprecated|removed> · Superseded by: <ID>"',
        'fix the status line'),
    ]);
  });

  it('LNT-005/S4 A format 1 Payload list', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, alphaContracts, 'A widget was made.\n\n', 'A widget was made.\nPayload: name\n');
    });
    expect(findings).toEqual([
      finding('L001', alphaContracts, 16, 'alpha.WidgetMade',
        '"Payload:" lists are format 1; write each member as "#### alpha.WidgetMade.<member>" with a Type: line',
        'turn each "- name: type" item into "#### alpha.WidgetMade.<name>", a one-line description, and "Type: <type>"'),
    ]);
  });

  it('LNT-005/S5 A format 1 In code note', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, alphaContracts, 'One widget.', 'One widget. In code: Widget');
    });
    expect(findings).toEqual([
      finding('L001', alphaContracts, 5, 'alpha.Widget',
        '"In code:" is format 1; write it as its own line, "Code: <symbol>"',
        'move the code name to a "Code: Class.method(args)" line under the summary'),
    ]);
  });

  it('LNT-005/S6 A Code line with a signature', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, alphaContracts, 'One widget.\n\n', 'One widget.\nCode: Widget.make(name, size)\n\n');
    });
    expect(findings).toEqual([
      finding('L001', alphaContracts, 6, 'alpha.Widget',
        '"Code: Widget.make(name, size)" holds a signature; Code: names the symbol, and the members are its inputs',
        'write "Code: Widget.make", and give each input a #### member'),
    ]);
  });

  it('LNT-005/S7 A format 1 Why line on an invariant', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, invariants, 'Decisions: ADR-001', 'Why: ADR-001');
    });
    expect(findings).toEqual([
      finding('L001', invariants, 5, 'INV-001', '"Why:" is format 1; write "Decisions: ADR-001"', 'rename the line to Decisions:'),
    ]);
  });

  it('LNT-005/S8 An Aliases line that is not a list', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, glossary, 'Aliases: widgets', 'Aliases: widgets · junk');
    });
    expect(findings).toEqual([
      finding('L001', glossary, 5, 'Widget', '"Aliases: widgets · junk" is not "Aliases: a, b"', 'list aliases comma-separated after "Aliases:"'),
    ]);
  });

  it('LNT-005/S9 A glossary term with no definition', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, glossary, 'A request for one widget.\n', '');
    });
    expect(findings).toEqual([
      finding('L001', glossary, 7, 'Order', 'glossary term "Order" has no definition', 'add one to three lines that define it'),
    ]);
  });

  it('LNT-005/S10 A module folder with no module file', async () => {
    const { findings } = await lint((dir) => {
      const gamma = join(dir, 'modules/gamma');
      mkdirSync(gamma);
      writeFileSync(join(gamma, 'contracts.md'), '# gamma contracts\n');
    });
    expect(findings).toEqual([
      finding('L001', 'modules/gamma/_module.md', 1, 'gamma',
        'module folder modules/gamma/ has no _module.md',
        'add modules/gamma/_module.md with id, prefix, domain and status'),
    ]);
  });

  it('LNT-005/S11 A feature in an external module', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, betaModule, 'status: active\n', 'status: active\nexternal: true\n');
    });
    expect(findings).toEqual([
      finding('L001', betaFeature, 1, 'BET-001',
        'BET-001 is in external module beta; an external module holds only the contracts this product uses',
        'move the feature to the module of this product that does the work'),
    ]);
  });

  it('LNT-005/S12 A hand-written derived link', async () => {
    const { findings, code } = await lint((dir) => {
      replaceIn(dir, alphaFeature, 'writes: [alpha.Widget]\n', 'writes: [alpha.Widget]\nemits: [alpha.WidgetMade]\n');
    });
    expect(findings).toEqual([
      finding('L001', alphaFeature, 7, 'ALP-001',
        'emits is derived from the steps; the frontmatter lists only writes, provides and observes',
        'remove emits: the steps that cite alpha.WidgetMade link them', 'warning'),
    ]);
    expect(code).toBe(0);
  });
});

describe('LNT-009 Report links to retired units and broken replacements (L005, L016)', () => {
  it('LNT-009/S1 A live link to a removed member', async () => {
    const { findings } = await lint((dir) => {
      setSizeStatus(dir, 'removed · Superseded by: alpha.Widget.name');
    });
    expect(findings).toEqual([
      finding('L005', betaFeature, 14, 'BET-001', 'active BET-001 reads alpha.Widget.size, which is removed', 'point to alpha.Widget.name instead'),
      finding('L005', betaFeature, 14, 'BET-001/S1', 'active BET-001/S1 cites alpha.Widget.size, which is removed', 'point to alpha.Widget.name instead'),
    ]);
  });

  it('LNT-009/S2 A live link to a deprecated member', async () => {
    const { findings, code } = await lint((dir) => {
      setSizeStatus(dir, 'deprecated · Superseded by: alpha.Widget.name');
    });
    expect(findings).toMatchObject([
      { rule: 'L005', severity: 'warning', file: betaFeature, line: 14, id: 'BET-001', message: 'active BET-001 reads alpha.Widget.size, which is deprecated' },
      { rule: 'L005', severity: 'warning', file: betaFeature, line: 14, id: 'BET-001/S1', message: 'active BET-001/S1 cites alpha.Widget.size, which is deprecated' },
    ]);
    expect(code).toBe(0);
  });

  it('LNT-009/S3 A removed unit with no replacement', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, invariants, 'No widget is stored without a size.', 'Status: removed\nNo widget is stored without a size.');
    });
    expect(findings).toEqual([
      finding('L005', alphaFeature, 7, 'ALP-001', 'active ALP-001 invariants INV-001, which is removed', 'point to the unit that replaces INV-001'),
      finding('L005', alphaFeature, 23, 'ALP-001/R1', 'active ALP-001/R1 cites INV-001, which is removed', 'point to the unit that replaces INV-001'),
    ]);
  });

  it('LNT-009/S4 Live units in a deprecated module', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, betaModule, 'status: active', 'status: deprecated');
    });
    expect(findings).toEqual([
      finding('L005', betaContracts, 3, 'beta.Order', 'active beta.Order is in deprecated module beta', 'move beta.Order to the module that replaces beta', 'warning'),
      finding('L005', betaFeature, 1, 'BET-001', 'active BET-001 is in deprecated module beta', 'move BET-001 to the module that replaces beta', 'warning'),
    ]);
  });

  it('LNT-009/S5 Live units in a removed module', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, betaModule, 'status: active', 'status: removed');
    });
    expect(findings).toMatchObject([
      { rule: 'L005', severity: 'error', id: 'beta.Order', message: 'active beta.Order is in removed module beta',
        fix: 'remove beta.Order too (status: removed), or move it to a live module' },
      { rule: 'L005', severity: 'error', id: 'BET-001', message: 'active BET-001 is in removed module beta',
        fix: 'remove BET-001 too (status: removed), or move it to a live module' },
    ]);
  });

  it('LNT-009/S6 A replacement of another kind', async () => {
    const { findings } = await lint((dir) => {
      appendInvariants(dir,
        removedBlueWidgets,
        '### INV-003: Widgets are round\nStatus: removed · Superseded by: ADR-001\nWidgets used to be round.');
    });
    expect(findings).toEqual([
      finding('L016', invariants, 12, 'INV-003', 'INV-003 is superseded by ADR-001, which is a decision', 'point superseded_by to another invariant'),
    ]);
  });

  it('LNT-009/S7 A removed unit may have no replacement', async () => {
    const { findings } = await lint((dir) => {
      appendInvariants(dir, removedBlueWidgets);
    });
    expect(findings).toEqual([]);
  });

  it('LNT-009/S8 An active unit with a replacement', async () => {
    const { findings } = await lint((dir) => {
      replaceIn(dir, invariants, 'No widget is stored without a size.', 'Status: active · Superseded by: INV-001\nNo widget is stored without a size.');
    });
    expect(findings).toEqual([
      finding('L016', invariants, 4, 'INV-001', 'active INV-001 has superseded_by', 'deprecate it, or remove superseded_by'),
    ]);
  });

  it('LNT-009/S9 A replacement chain that loops', async () => {
    const { findings } = await lint((dir) => {
      appendInvariants(dir,
        '### INV-002: Widgets are blue\nStatus: removed · Superseded by: INV-003\nWidgets used to be blue.',
        '### INV-003: Widgets are round\nStatus: removed · Superseded by: INV-002\nWidgets used to be round.');
    });
    const fix = 'point the last unit of the chain to the current, active unit';
    expect(findings).toEqual([
      finding('L016', invariants, 8, 'INV-002', 'INV-002 is superseded in a cycle: INV-002 → INV-003 → INV-002', fix),
      finding('L016', invariants, 12, 'INV-003', 'INV-003 is superseded in a cycle: INV-003 → INV-002 → INV-003', fix),
    ]);
  });

  it('LNT-009/S10 A deprecated unit whose chain ends at a removed one', async () => {
    const { findings } = await lint((dir) => {
      appendInvariants(dir,
        '### INV-002: Widgets are blue\nStatus: deprecated · Superseded by: INV-003\nWidgets used to be blue.',
        '### INV-003: Widgets are round\nStatus: removed · Superseded by: INV-004\nWidgets used to be round.',
        '### INV-004: Widgets are small\nStatus: removed\nWidgets used to be small.');
    });
    expect(findings).toEqual([
      finding('L016', invariants, 8, 'INV-002',
        'deprecated INV-002 is superseded by INV-003, whose chain ends at INV-004, which is removed; point it at the unit that replaces it now',
        'callers of a deprecated unit need a live replacement'),
    ]);
  });
});

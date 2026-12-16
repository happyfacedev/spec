import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitFixture, LINT_BASE } from '../helpers';

const CONTRACTS = 'modules/alpha/contracts.md';
const NAME_DESCRIPTION = "The widget's name.";
const TYPE_FIX = `write it in the spec's type language: string, int, number, decimal, bool, bytes, date, datetime, duration, null, "literals", <module>.<Name>, T[], map<K, V>, A | B, and on a member T? for "may be absent" (docs/FORMAT.md)`;
const MEMBERS_FIX = 'give it #### members, or make it a Kind: type';

function finding(line: number, id: string, message: string, fix: string) {
  return { rule: 'L022', severity: 'error', file: CONTRACTS, line, id, message, fix };
}

async function lintContracts(edit: (text: string) => string) {
  const fx = gitFixture('spec-lint-types', { fixture: LINT_BASE });
  const file = join(fx.repo, 'spec', CONTRACTS);
  writeFileSync(file, edit(readFileSync(file, 'utf8')));
  const out = await fx.spec('', 'lint', '--format', 'json');
  expect(out.code, out.stderr).toBe(1);
  return (JSON.parse(out.stdout) as { findings: unknown[] }).findings;
}

function lintNameType(type: string) {
  return lintContracts((text) => text.replace(
    `${NAME_DESCRIPTION} Type: string`,
    `${NAME_DESCRIPTION} Type: ${type}`,
  ));
}

function lintFirstContract(contract: string) {
  return lintContracts((text) => text.replace('### alpha.Widget\n', `${contract}\n\n### alpha.Widget\n`));
}

describe('LNT-016: Report types outside the spec\'s notation', () => {
  it('LNT-016/S1 A name the spec never defines', async () => {
    expect(await lintNameType('Label')).toEqual([
      finding(8, 'alpha.Widget.name',
        '"Label" is not a spec type: Label is not defined; add it as a type contract and write <module>.Label',
        TYPE_FIX),
    ]);
  });

  it('LNT-016/S2 A defined type written bare', async () => {
    const findings = await lintContracts((text) =>
      `${text.replace("The widget's size. Type: number", "The widget's size. Type: Size").trimEnd()}\n\n` +
      '### alpha.Size\nKind: type · Status: active\nA size. Type: number\n');
    expect(findings).toContainEqual(finding(11, 'alpha.Widget.size',
      '"Size" is not a spec type: Size is written bare; write alpha.Size',
      TYPE_FIX));
  });

  it('LNT-016/S3 A native spelling', async () => {
    expect(await lintNameType('List<string>')).toEqual([
      finding(8, 'alpha.Widget.name',
        '"List<string>" is not a spec type: List is not a spec type; write string[]',
        TYPE_FIX),
    ]);
  });

  it('LNT-016/S4 A lowercase name that is no primitive', async () => {
    expect(await lintNameType('text')).toEqual([
      finding(8, 'alpha.Widget.name',
        '"text" is not a spec type: text is not a primitive (string, int, number, decimal, bool, bytes, date, datetime, duration, null)',
        TYPE_FIX),
    ]);
  });

  it('LNT-016/S5 An inline object', async () => {
    expect(await lintNameType('{ a: string }')).toEqual([
      finding(8, 'alpha.Widget.name',
        '"{ a: string }" is not a spec type: an inline object; name it as a Kind: type contract with members',
        TYPE_FIX),
    ]);
  });

  it('LNT-016/S6 An optional union without parentheses', async () => {
    expect(await lintNameType('string | null?')).toEqual([
      finding(8, 'alpha.Widget.name',
        '"string | null?" is not a spec type: ? makes the whole type optional; write (string | null)?',
        TYPE_FIX),
    ]);
  });

  it('LNT-016/S7 An optional type on a contract', async () => {
    const findings = await lintFirstContract('### alpha.Size\nKind: type · Status: active\nA size. Type: number?');
    expect(findings).toContainEqual(finding(5, 'alpha.Size',
      '"number?" is not a spec type: only a member may be optional (?)',
      TYPE_FIX));
  });

  it('LNT-016/S8 A member without a type', async () => {
    const findings = await lintContracts((text) => text.replace(`${NAME_DESCRIPTION} Type: string`, NAME_DESCRIPTION));
    expect(findings).toEqual([
      finding(7, 'alpha.Widget.name', 'alpha.Widget.name has no Type:', 'end its description with "Type: <type>"'),
    ]);
  });

  it('LNT-016/S9 A member with two types', async () => {
    const findings = await lintContracts((text) => text.replace(
      `${NAME_DESCRIPTION} Type: string`,
      `${NAME_DESCRIPTION} Type: string\nType: int`,
    ));
    expect(findings).toEqual([
      finding(9, 'alpha.Widget.name',
        'alpha.Widget.name has 2 Type: lines; a member has one type',
        'keep the one that is true; write any union as one expression, A | B'),
    ]);
  });

  it('LNT-016/S10 An entity with a type line', async () => {
    const findings = await lintContracts((text) => text.replace('One widget.', 'One widget. Type: string'));
    expect(findings).toEqual([
      finding(5, 'alpha.Widget',
        'entity alpha.Widget has a Type: line; an entity is described by its members',
        MEMBERS_FIX),
    ]);
  });

  it('LNT-016/S11 A type with both a type line and members', async () => {
    const findings = await lintFirstContract(
      '### alpha.Size\nKind: type · Status: active\nType: number\n\n#### alpha.Size.cm\nA size in centimetres. Type: number',
    );
    expect(findings).toContainEqual(finding(5, 'alpha.Size',
      'type alpha.Size has both a Type: and members; it is one or the other',
      'keep the Type: for a value like an ID or a union, or the members for a record'));
  });

  it('LNT-016/S12 A type with neither', async () => {
    const findings = await lintFirstContract('### alpha.Size\nKind: type · Status: active\nA size.');
    expect(findings).toContainEqual(finding(3, 'alpha.Size',
      'type alpha.Size has neither a Type: nor members',
      'add "Type: <type>", or #### members with their types'));
  });

  it('LNT-016/S13 An operation with a type line', async () => {
    const findings = await lintFirstContract(
      '### alpha.MakeWidget\nKind: operation · Status: active\nMakes one. Type: null\nOutput: null',
    );
    expect(findings).toContainEqual(finding(5, 'alpha.MakeWidget',
      'operation alpha.MakeWidget has a Type: line; an operation has members and an Output:',
      'write its result as "Output: <type>"'));
  });

  it('LNT-016/S14 An error with a type line', async () => {
    const findings = await lintContracts((text) =>
      `${text.trimEnd()}\n\n### alpha.Gone\nKind: error · Status: active\nThe widget is gone. Type: string\n`);
    expect(findings).toContainEqual(finding(22, 'alpha.Gone',
      'error alpha.Gone has a Type: line; an error is described by its members',
      MEMBERS_FIX));
  });

  it('LNT-016/S15 Optional names both readings', async () => {
    expect(await lintNameType('Optional<string>')).toEqual([
      finding(8, 'alpha.Widget.name',
        '"Optional<string>" is not a spec type: Optional is not a spec type; write string? (may be absent) or string | null (may be null)',
        TYPE_FIX),
    ]);
  });

  it('LNT-016/S16 Set keeps uniqueness as a rule', async () => {
    expect(await lintNameType('Set<string>')).toEqual([
      finding(8, 'alpha.Widget.name',
        '"Set<string>" is not a spec type: Set is not a spec type; write string[], and state that items are unique as a rule',
        TYPE_FIX),
    ]);
  });
});

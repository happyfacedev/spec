// Lint scenarios through the CLI, on a throwaway git copy of the lint-case base spec.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LINT_BASE, REPO, fillTree, gitFixture, runCliLimited, tempDir } from '../helpers';

type Fx = ReturnType<typeof gitFixture>;
const made: Fx[] = [];
const externalDirs: string[] = [];
afterAll(() => {
  for (const fx of made) fx.cleanup();
  for (const dir of externalDirs) rmSync(dir, { recursive: true, force: true });
});

/** The base spec with `edit` applied to the project directory before git sees it. */
function base(edit?: (dir: string) => void): Fx {
  const fx = gitFixture('spec-lint-scenarios', {
    fixture: LINT_BASE,
    setup: (dir) => {
      setConfig(dir, (cfg) => (cfg.delegation = { 'claude-code': { 'spec-writer': 'opus', tester: 'sonnet', implementer: 'sonnet', reviewer: 'opus' } }));
      edit?.(dir);
    },
  });
  made.push(fx);
  return fx;
}

const read = (dir: string, path: string) => readFileSync(join(dir, path), 'utf8');
const patch = (dir: string, path: string, f: (text: string) => string) => { writeFileSync(join(dir, path), f(read(dir, path))); return true; };
const setConfig = (dir: string, f: (cfg: Record<string, unknown>) => void) => { patch(dir, 'spec/config.json', (t) => {
    const cfg = JSON.parse(t) as Record<string, unknown>;
    f(cfg);
    return `${JSON.stringify(cfg, null, 2)}\n`;
  }); };

interface Finding {
  rule: string;
  severity: string;
  file: string;
  line: number;
  id: string | null;
  message: string;
  fix: string;
}
const lintJson = async (fx: Fx, ...flags: string[]) => {
  const out = await fx.spec('', 'lint', ...flags, '--format', 'json');
  return { code: out.code, report: JSON.parse(out.stdout) as { spec: string; findings: Finding[] } };
};

const REFUNDED = (dir: string) => { patch(dir, 'spec/modules/beta/contracts.md', (t) => `${t.trimEnd()}\n\n### beta.Refunded\nKind: event · Status: active\nA refund was made.\n`); };
const FORMAT4 = (dir: string) => { setConfig(dir, (cfg) => (cfg.formatVersion = 4)); };
const MISPLACED_CONTRACTS = (dir: string) => {
  patch(dir, 'spec/modules/beta/contracts.md', (t) => `${t.trimEnd()}\n\n#### alpha.Widget.colour\nThe colour. Type: string\n\n### alpha.Gizmo\nKind: event · Status: active\nA gizmo.\n`);
};

describe('LNT-001: Lint the spec and the tickets', () => {
  it('LNT-001/S1 The base spec lints clean', async () => {
    const out = await base().spec('', 'lint');
    expect(out.stdout).toBe('lint clean\n');
    expect(out.code).toBe(0);
  });

  it('LNT-001/S2 JSON output of a clean spec', async () => {
    const { code, report } = await lintJson(base());
    expect(report.spec).toMatch(/^spec@[0-9a-f]{8}$/);
    expect(report.findings).toEqual([]);
    expect(code).toBe(0);
  });

  it('LNT-001/S3 An error without a unit', async () => {
    const out = await base(FORMAT4).spec('', 'lint');
    expect(out.stdout).toBe('config.json:1 error L001: config.json is format 4, newer than this spec CLI (format 3)\n  fix: update the spec CLI\n1 error, 0 warnings\n');
    expect(out.code).toBe(1);
  });

  it('LNT-001/S4 Warnings alone pass', async () => {
    const out = await base(REFUNDED).spec('', 'lint');
    expect(out.stdout).toBe(
      'modules/beta/contracts.md:10 warning L012 beta.Refunded: nothing references beta.Refunded\n  fix: reference it from the features that read or write it, or deprecate it\n0 errors, 1 warning\n',
    );
    expect(out.code).toBe(0);
  });

  it('LNT-001/S5 Findings are sorted by file, then line, then rule', async () => {
    const fx = base(MISPLACED_CONTRACTS);
    const out = await fx.spec('', 'lint');
    const { report } = await lintJson(fx);
    expect(report.findings.map((f) => [f.rule, f.severity, f.file, f.line, f.id])).toEqual([
      ['L019', 'error', 'modules/beta/contracts.md', 10, 'alpha.Widget.colour'],
      ['L012', 'warning', 'modules/beta/contracts.md', 13, 'alpha.Gizmo'],
      ['L019', 'error', 'modules/beta/contracts.md', 13, 'alpha.Gizmo'],
    ]);
    expect(out.stdout.replace(/\n$/, '').split('\n').at(-1)).toBe('2 errors, 1 warning');
  });

  it("LNT-006/S14 A contract in another module's contracts file", async () => {
    const { report } = await lintJson(base(MISPLACED_CONTRACTS));
    expect(report.findings).toContainEqual({
      rule: 'L019', severity: 'error', file: 'modules/beta/contracts.md', line: 13, id: 'alpha.Gizmo',
      message: 'alpha.Gizmo is defined in the beta contracts file',
      fix: 'move it to modules/alpha/contracts.md, or rename it beta.Gizmo',
    });
  });

  it('LNT-001/S6 JSON keys of a finding', async () => {
    const { code, report } = await lintJson(base(REFUNDED));
    expect(report.findings).toHaveLength(1);
    expect(Object.keys(report.findings[0] ?? {})).toEqual(['rule', 'severity', 'file', 'line', 'id', 'message', 'fix']);
    expect(Object.values(report.findings[0] ?? {})).toEqual(['L012', 'warning', 'modules/beta/contracts.md', 10, 'beta.Refunded', 'nothing references beta.Refunded', 'reference it from the features that read or write it, or deprecate it']);
    expect(code).toBe(0);
  });

  it('LNT-001/S7 JSON output exits 1 on an error', async () => {
    const { code, report } = await lintJson(base(FORMAT4));
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({ rule: 'L001', severity: 'error', file: 'config.json', line: 1, message: 'config.json is format 4, newer than this spec CLI (format 3)' });
    expect(code).toBe(1);
  });

  it('LNT-001/S8 Ticket findings name the file from the project root', async () => {
    const fx = base((dir) => { patch(dir, 'tickets/TASK-001.md', (t) => t.replace('default: widget-utils', 'default: null')); });
    const { report } = await lintJson(fx);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({ rule: 'L010', severity: 'error', file: 'tickets/TASK-001.md', line: 11 });
  });

  it('LNT-001/S9 L013 is retired', async () => {
    const fx = base((dir) => { patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md', (t) => t.replace('ui: [UI-001]\n', 'ui: [UI-001]\nrequires: [BET-001]\n')); });
    const { report } = await lintJson(fx);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({ rule: 'L001', line: 10, message: 'unknown field requires in feature', fix: 'remove requires or fix its spelling' });
    expect(report.findings.some((f) => f.rule === 'L013')).toBe(false);
  });

  it('LNT-001/S10 L015 is retired', async () => {
    const fx = base((dir) => { patch(dir, 'spec/core/overview.md', (t) => `${t}\n## Modules\n- alpha\n- gamma\n`); });
    const out = await fx.spec('', 'lint');
    expect(out.stdout).toBe('lint clean\n');
    expect((await lintJson(fx)).report.findings.some((f) => f.rule === 'L015')).toBe(false);
  });
});

describe('LNT-004: Report broken frontmatter and config (L001)', () => {
  const alpha = 'modules/alpha/features/ALP-001-make-a-widget.md';
  const editAlpha = (edit: (text: string) => string) => base((dir) => { patch(dir, `spec/${alpha}`, edit); });
  const l001 = { rule: 'L001', severity: 'error' };
  const configFinding = { ...l001, file: 'config.json', line: 1, id: null };
  const flowSequenceMessage = /^invalid YAML: Flow sequence in block collection/;
  const flowMapMessage = /^invalid YAML: Flow map in block collection/;
  const unresolvedAliasMessage = /^invalid YAML: Unresolved alias/;

  function alphaWithLines(...edits: [line: number, replacement: string][]): Fx {
    const fx = editAlpha((text) => {
      const lines = text.split('\n');
      for (const [line, replacement] of edits) lines[line - 1] = replacement;
      return lines.join('\n');
    });
    const written = read(fx.repo, `spec/${alpha}`).split('\n');
    for (const [line, replacement] of edits) {
      const expected = replacement.split('\n');
      expect(written.slice(line - 1, line - 1 + expected.length)).toEqual(expected);
    }
    return fx;
  }

  const alphaYamlFinding = (line: number, message: RegExp) => ({
    ...l001, file: alpha, line, id: null, fix: 'fix the YAML syntax',
    message: expect.stringMatching(message) as unknown,
  });
  const isAlphaError = (f: Finding) => f.file === alpha && f.rule === 'L001' && f.severity === 'error';

  async function expectInvalidYaml(edit: (text: string) => string, line: number, message: RegExp) {
    const { code, report } = await lintJson(editAlpha(edit));
    const syntaxFindings = report.findings.filter((finding) => message.test(finding.message));
    expect(syntaxFindings).toContainEqual(expect.objectContaining({
      ...l001, file: alpha, line, id: null, fix: 'fix the YAML syntax',
    }));
    expect(code).toBe(1);
  }

  async function expectConfigFinding(fx: Fx, message: string | RegExp, fix: string) {
    const { code, report } = await lintJson(fx);
    expect(report.findings).toHaveLength(1);
    const [finding] = report.findings;
    expect(finding).toMatchObject({ ...configFinding, fix });
    if (typeof message === 'string') expect(finding?.message).toBe(message);
    else expect(finding?.message).toMatch(message);
    expect(code).toBe(1);
  }

  const withConfig = (edit: (cfg: Record<string, unknown>) => void) => base((dir) => { setConfig(dir, edit); });
  const schemaFix = 'match the config schema in docs/FORMAT.md';

  it('LNT-004/S1 A status that is not one of the statuses', async () => {
    const { code, report } = await lintJson(editAlpha((text) => text.replace('status: active', 'status: live')));
    expect(report.findings).toContainEqual({
      ...l001, file: alpha, line: 5, id: 'ALP-001',
      message: 'status: Invalid option: expected one of "active"|"deprecated"|"removed"',
      fix: 'use one of: active, deprecated, removed',
    });
    expect(code).toBe(1);
  });

  it('LNT-004/S2 An unknown frontmatter field', async () => {
    const { code, report } = await lintJson(editAlpha((text) => text.replace('status: active\n', 'status: active\nowner: bob\n')));
    expect(report.findings).toContainEqual({
      ...l001, file: alpha, line: 6, id: 'ALP-001',
      message: 'unknown field owner in feature', fix: 'remove owner or fix its spelling',
    });
    expect(code).toBe(1);
  });

  it('LNT-004/S3 A required field is missing', async () => {
    const { code, report } = await lintJson(editAlpha((text) => text.replace('title: Make a widget\n', '')));
    expect(report.findings).toEqual([{
      ...l001, file: alpha, line: 1, id: 'ALP-001',
      message: 'feature is missing required field title', fix: 'add title to the frontmatter',
    }]);
    expect(code).toBe(1);
  });

  it('LNT-004/S4 A file with no frontmatter', async () => {
    const { code, report } = await lintJson(editAlpha((text) => text.replace(/^---\n[\s\S]*?\n---\n/, '')));
    expect(report.findings).toContainEqual({
      ...l001, file: alpha, line: 1, id: null,
      message: 'feature has no YAML frontmatter', fix: 'start the file with a --- frontmatter block',
    });
    expect(report.findings).toContainEqual(expect.objectContaining({ rule: 'L008', severity: 'error', file: alpha, line: 10 }));
    expect(code).toBe(1);
  });

  it('LNT-004/S5 Frontmatter that is not valid YAML', async () => {
    await expectInvalidYaml(
      (text) => text.replace('title: Make a widget\nmodule: alpha', 'module: alpha\ntitle: [Make'),
      4, /^invalid YAML: /,
    );
  });

  it('LNT-004/S6 No config.json', async () => {
    const fx = base((dir) => { rmSync(join(dir, 'spec/config.json')); });
    await expectConfigFinding(fx, 'the spec has no config.json', 'add config.json; spec init writes a starter');
  });

  it('LNT-004/S7 config.json is not JSON', async () => {
    const fx = base((dir) => { writeFileSync(join(dir, 'spec/config.json'), '{'); });
    await expectConfigFinding(fx, /^config\.json is not valid JSON: /, 'fix the JSON syntax');
  });

  it('LNT-004/S8 A config value of the wrong type', async () => {
    const fx = withConfig((cfg) => (cfg.baseBranch = 3));
    await expectConfigFinding(fx, 'config.json baseBranch: Invalid input: expected string, received number', schemaFix);
  });

  it('LNT-004/S9 An unknown config key', async () => {
    const fx = withConfig((cfg) => (cfg.extra = 1));
    await expectConfigFinding(fx, 'config.json (root): Unrecognized key: "extra"', schemaFix);
  });

  it('LNT-004/S10 config.json has no formatVersion', async () => {
    const fx = withConfig((cfg) => { delete cfg.formatVersion; });
    await expectConfigFinding(fx, 'config.json has no formatVersion; this spec CLI reads format 3',
      'migrate the spec to format 3 (docs/FORMAT.md, "From format 1"), then add "formatVersion": 3');
  });

  it('LNT-004/S11 An older format version', async () => {
    const fx = withConfig((cfg) => (cfg.formatVersion = 1));
    await expectConfigFinding(fx, 'config.json is format 1; this spec CLI reads format 3',
      'migrate the spec (docs/FORMAT.md), then set "formatVersion": 3');
  });

  it('LNT-004/S12 A newer format version', async () => {
    await expectConfigFinding(base(FORMAT4), 'config.json is format 4, newer than this spec CLI (format 3)', 'update the spec CLI');
  });

  it('LNT-004/S13 No test command', async () => {
    const fx = withConfig((cfg) => { delete cfg.testCommand; });
    await expectConfigFinding(fx, 'config.json testCommand: Invalid input: expected string, received undefined', schemaFix);
  });

  it('LNT-004/S14 A project name that is not a slug', async () => {
    const fx = withConfig((cfg) => (cfg.name = 'My App'));
    await expectConfigFinding(fx, 'config.json name: Invalid string: must match pattern /^[a-z][a-z0-9_-]*$/', schemaFix);
  });

  it('LNT-004/S15 A budget of zero', async () => {
    const fx = withConfig((cfg) => (cfg.budgets = { 'size.feature': 0 }));
    await expectConfigFinding(fx, 'config.json budgets.size.feature: Too small: expected number to be >0', schemaFix);
  });

  it('LNT-004/S16 A command store without its command', async () => {
    const fx = withConfig((cfg) => (cfg.tickets = { adapter: 'command' }));
    await expectConfigFinding(fx, 'config.json tickets: Invalid input', schemaFix);
  });

  it('LNT-004/S17 An unknown field in a module', async () => {
    const file = 'modules/beta/_module.md';
    const fx = base((dir) => { patch(dir, `spec/${file}`, (text) => text.replace('status: active\n', 'status: active\ndepends_on: [alpha]\n')); });
    const { code, report } = await lintJson(fx);
    expect(report.findings).toEqual([{
      ...l001, file, line: 6, id: 'beta',
      message: 'unknown field depends_on in module', fix: 'remove depends_on or fix its spelling',
    }]);
    expect(code).toBe(1);
  });

  it('LNT-004/S18 An unclosed flow sequence nested in a block list', async () => {
    await expectInvalidYaml(
      (text) => text.replace('writes: [alpha.Widget]', 'writes:\n  - [alpha.Widget'),
      7, flowSequenceMessage,
    );
  });

  it('LNT-004/S19 An unclosed flow map', async () => {
    await expectInvalidYaml(
      (text) => text.replace('title: Make a widget', 'title: {name: Make'),
      3, /^invalid YAML: Flow map in block collection/,
    );
  });

  it('LNT-004/S20 An unclosed flow sequence on the writes key', async () => {
    await expectInvalidYaml(
      (text) => text.replace('writes: [alpha.Widget]', 'writes: [alpha.Widget'),
      6, flowSequenceMessage,
    );
  });

  it('LNT-004/S21 An unclosed flow sequence followed by another block item', async () => {
    await expectInvalidYaml(
      (text) => text.replace('writes: [alpha.Widget]', 'writes:\n  - [alpha.Widget\n  - beta.Order'),
      7, flowSequenceMessage,
    );
  });

  it('LNT-004/S22 An unclosed multi-line flow sequence in a block item', async () => {
    await expectInvalidYaml(
      (text) => text.replace('writes: [alpha.Widget]', 'writes:\n  - [\n    alpha.Widget'),
      7, flowSequenceMessage,
    );
  });

  it('LNT-004/S23 A duplicate YAML key', async () => {
    await expectInvalidYaml(
      (text) => text.replace('ui: [UI-001]', 'writes: alpha.Widget\nui: [UI-001]'),
      9, /^invalid YAML: /,
    );
  });

  it('LNT-004/S24 A YAML alias without an anchor', async () => {
    const manifest = JSON.parse(read(REPO, 'package.json')) as { dependencies: Record<string, string> };
    expect(manifest.dependencies['yaml']).toBe('2.9.1');

    const fx = alphaWithLines([5, 'status: *nope']);
    const { code, report } = await lintJson(fx);
    expect(report.findings).toContainEqual(expect.objectContaining(alphaYamlFinding(5, unresolvedAliasMessage)));
    expect(code).toBe(1);
  });

  it('LNT-004/S25 Two independent unclosed flow collections', async () => {
    const fx = alphaWithLines([3, 'title: {name: Make'], [6, 'writes: [alpha.Widget']);
    const { report } = await lintJson(fx);
    expect(report.findings.filter(isAlphaError)).toMatchObject([
      alphaYamlFinding(3, flowMapMessage),
      alphaYamlFinding(6, flowSequenceMessage),
    ]);
  });

  it('LNT-004/S26 An unclosed multi-line flow map', async () => {
    const fx = alphaWithLines([3, 'title: {\n  name: Make a widget']);
    const { report } = await lintJson(fx);
    expect(report.findings).toContainEqual(expect.objectContaining(alphaYamlFinding(3, flowMapMessage)));
  });

  it('LNT-004/S27 An unclosed flow sequence inside a flow map', async () => {
    const fx = alphaWithLines([3, 'title: {name:\n  [Make a widget']);
    const { report } = await lintJson(fx);
    expect(report.findings).toContainEqual(expect.objectContaining(alphaYamlFinding(4, flowSequenceMessage)));
    expect(report.findings).toContainEqual(expect.objectContaining({
      ...l001, file: alpha, line: 3, message: expect.stringMatching(flowMapMessage) as unknown,
    }));
  });

  it('LNT-004/S28 An unclosed root flow collection', async () => {
    const frontmatter = '---\n[\n  alpha.Widget\n---';
    const fx = editAlpha((text) => text.replace(/^---\n[\s\S]*?\n---\n/, `${frontmatter}\n`));
    expect(read(fx.repo, `spec/${alpha}`).split('\n').slice(0, 4).join('\n')).toBe(frontmatter);

    const { report } = await lintJson(fx);
    expect(report.findings).toContainEqual(expect.objectContaining(
      alphaYamlFinding(2, /^invalid YAML: Flow sequence must end with/),
    ));
  });

  it('LNT-004/S29 An excessive YAML alias count', async () => {
    const aliases = Array<string>(101).fill('*widget').join(', ');
    const fx = alphaWithLines([3, 'title: &widget alpha.Widget'], [6, `writes: [${aliases}]`]);
    const { report } = await lintJson(fx);
    const finding = report.findings.find((f) => isAlphaError(f) && f.message.startsWith('invalid YAML: Excessive alias count'));
    expect(finding).toMatchObject({ line: 1, id: null, fix: 'fix the YAML syntax' });
    expect(finding?.message).not.toContain('widget');
  });

  it('LNT-004/S30 Several unresolved YAML aliases in one file', async () => {
    const fx = alphaWithLines([3, 'title: *first'], [5, 'status: *second']);
    const { report } = await lintJson(fx);
    expect(report.findings.filter(isAlphaError)).toMatchObject([alphaYamlFinding(3, unresolvedAliasMessage)]);
  });

  it('LNT-004/S31 A YAML anchor after its alias', async () => {
    const fx = alphaWithLines([3, 'title: *later'], [5, 'status: &later active']);
    const { report } = await lintJson(fx);
    expect(report.findings).toContainEqual(expect.objectContaining(alphaYamlFinding(3, unresolvedAliasMessage)));
  });

  it('LNT-004/S32 A valid YAML alias', async () => {
    const fx = alphaWithLines([3, 'title: &live active'], [5, 'status: *live']);
    const { code, report } = await lintJson(fx);
    expect(report.findings).toEqual([]);
    expect(code).toBe(0);

    const shown = await fx.spec('', 'show', 'ALP-001', '--format', 'json');
    expect(shown.code, shown.stderr).toBe(0);
    expect(JSON.parse(shown.stdout)).toMatchObject({ status: 'active' });
  });
});

describe('LNT-003: Check generated files, code pointers and allowed commands in CI', () => {
  it('LNT-003/S1 index.md is missing', async () => {
    const { report } = await lintJson(base(), '--ci');
    expect(report.findings).toEqual([missingHookWarning, { rule: 'L017', severity: 'error', file: 'index.md', line: 1, id: null, message: 'index.md is missing', fix: 'run spec build and commit the result' }]);
  });

  it('LNT-003/S2 Plain lint does not check index.md', async () => {
    expect((await lintJson(base())).report.findings).toEqual([]);
  });

  it('LNT-003/S3 index.md is stale', async () => {
    const fx = base();
    expect((await fx.spec('', 'build')).code).toBe(0);
    patch(fx.repo, 'spec/modules/alpha/features/ALP-001-make-a-widget.md', (t) => t.replace('title: Make a widget', 'title: Make one widget'));
    const { report } = await lintJson(fx, '--ci');
    expect(report.findings).toEqual([missingHookWarning, { rule: 'L017', severity: 'error', file: 'index.md', line: 1, id: null, message: 'index.md is stale', fix: 'run spec build and commit the result' }]);
  });

  const withCode = (dir: string) => {
    setConfig(dir, (cfg) => (cfg.codeGlobs = ['src/**']));
    patch(dir, 'spec/modules/alpha/contracts.md', (t) => t.replace('One widget.\n', 'One widget.\nCode: Widget.make\n'));
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src/widget.ts'), 'export class Widget {\n  make(): number {\n    return 1;\n  }\n}\n');
  };
  const renamed = (dir: string) => {
    withCode(dir);
    writeFileSync(join(dir, 'src/widget.ts'), 'export class Widget {\n  build(): number {\n    return 1;\n  }\n}\n');
    mkdirSync(join(dir, 'tests'), { recursive: true });
    writeFileSync(join(dir, 'tests/w.ts'), "// Widget.make\nexport const w = 'Widget.make';\n");
  };

  it('LNT-003/S7 A Code: line whose symbol the code still holds', async () => {
    const fx = base(withCode);
    expect((await fx.spec('', 'build')).code).toBe(0);
    expect((await lintJson(fx, '--ci')).report.findings).toEqual([missingHookWarning]);
  });

  it('LNT-003/S8 A Code: line whose symbol the code no longer holds', async () => {
    const fx = base(renamed);
    expect((await fx.spec('', 'build')).code).toBe(0);
    const { code, report } = await lintJson(fx, '--ci');
    expect(report.findings).toEqual([
      missingHookWarning,
      {
        rule: 'L024',
        severity: 'warning',
        file: 'modules/alpha/contracts.md',
        line: 6,
        id: 'alpha.Widget',
        message: 'Code: Widget.make is not in the code',
        fix: 'update the Code: line to where the code implements it now, or restore the code',
      },
    ]);
    expect(code).toBe(0);
  });

  it('LNT-003/S9 No code globs, no code check', async () => {
    const fx = base((dir) => {
      renamed(dir);
      setConfig(dir, (cfg) => (cfg.codeGlobs = []));
    });
    expect((await fx.spec('', 'build')).code).toBe(0);
    expect((await lintJson(fx, '--ci')).report.findings).toEqual([missingHookWarning]);
  });

  it('LNT-003/S29 A file Git ignores does not hold a Code: symbol', async () => {
    const fx = base((dir) => {
      renamed(dir);
      rmSync(join(dir, 'tests'), { recursive: true, force: true });
      writeFileSync(join(dir, '.gitignore'), 'src/gen/\n');
      mkdirSync(join(dir, 'src/gen'), { recursive: true });
      writeFileSync(join(dir, 'src/gen/widget.ts'), 'export class Widget {\n  make(): number {\n    return 1;\n  }\n}\n');
    });
    expect((await fx.spec('', 'build')).code).toBe(0);
    const { code, report } = await lintJson(fx, '--ci');
    expect(report.findings).toEqual([
      missingHookWarning,
      {
        rule: 'L024',
        severity: 'warning',
        file: 'modules/alpha/contracts.md',
        line: 6,
        id: 'alpha.Widget',
        message: 'Code: Widget.make is not in the code',
        fix: 'update the Code: line to where the code implements it now, or restore the code',
      },
    ]);
    expect(code).toBe(0);
  });

  it('LNT-003/S30 A large ignored tree does not stop the CI check', { timeout: 120_000 }, async () => {
    const fx = base((dir) => {
      withCode(dir);
      setConfig(dir, (cfg) => (cfg.codeGlobs = ['src/**', 'build/**']));
      writeFileSync(join(dir, '.gitignore'), 'build/\n');
      fillTree(join(dir, 'build'));
    });
    expect((await fx.spec('', 'build')).code).toBe(0);
    const out = runCliLimited(fx.repo, 'lint', '--ci', '--format', 'json');
    expect(out.stderr).not.toContain('heap out of memory');
    expect((JSON.parse(out.stdout) as { findings: Finding[] }).findings).toEqual([missingHookWarning]);
    expect(out.code).toBe(0);
  });

  const withLegacyDispatch = (dir: string) => {
    setConfig(dir, (cfg) => {
      cfg.dispatchCommand = 'claude -p {ticket}';
      cfg.models = { small: 'sonnet', large: 'opus', threshold: 4 };
    });
  };
  const legacyFindings = [
    {
      rule: 'L028',
      severity: 'warning',
      file: 'config.json',
      line: 1,
      id: null,
      message: 'dispatchCommand is ignored since X139; the session drives stages with spec next',
      fix: 'remove dispatchCommand from config.json',
    },
    {
      rule: 'L028',
      severity: 'warning',
      file: 'config.json',
      line: 1,
      id: null,
      message: 'models is ignored since X139; the session drives stages with spec next',
      fix: 'remove models from config.json',
    },
  ];

  it('LNT-003/S15 Legacy keys warn on plain lint', async () => {
    const fx = base(withLegacyDispatch);
    expect((await fx.spec('', 'build')).code).toBe(0);
    const { code, report } = await lintJson(fx);
    expect(report.findings).toEqual(legacyFindings);
    expect(code).toBe(0);
  });

  const missingHookWarning = {
    rule: 'L033',
    severity: 'warning',
    file: 'config.json',
    line: 1,
    id: null,
    message: 'Git enforcement hooks are not installed or integrated: pre-commit, pre-merge-commit, commit-msg',
    fix: 'run .spec/bin/spec upgrade and add the reported lines to the configured hook files',
  };

  it('LNT-003/S16 CI includes both compatibility warnings', async () => {
    const fx = base(withLegacyDispatch);
    expect((await fx.spec('', 'build')).code).toBe(0);
    const { code, report } = await lintJson(fx, '--ci');
    expect(report.findings).toEqual([...legacyFindings, missingHookWarning]);
    expect(code).toBe(0);
  });

  it('LNT-003/S17 A config without legacy keys has no compatibility warning', async () => {
    const fx = base();
    expect((await fx.spec('', 'build')).code).toBe(0);
    expect((await lintJson(fx)).report.findings).toEqual([]);
  });

  it('LNT-003/S26 CI warns when Git enforcement hooks are missing: CI warns when the common hooks directory has no enforcement hooks', async () => {
    const fx = base();
    expect((await fx.spec('', 'build')).code).toBe(0);
    const { code, report } = await lintJson(fx, '--ci');
    expect(report.findings).toEqual([missingHookWarning]);
    expect(code).toBe(0);
  });

  it('LNT-003/S26 CI warns when Git enforcement hooks are missing: CI warns when an in-tree hooksPath has no integration lines', async () => {
    const fx = base((dir) => {
      mkdirSync(join(dir, '.husky'), { recursive: true });
      writeFileSync(join(dir, '.husky/pre-commit'), '#!/bin/sh\n# .spec/bin/spec hook git pre-commit "$@"\necho user hook\n');
    });
    fx.git('config', 'core.hooksPath', '.husky');
    expect((await fx.spec('', 'build')).code).toBe(0);
    const { code, report } = await lintJson(fx, '--ci');
    expect(report.findings).toEqual([missingHookWarning]);
    expect(code).toBe(0);
  });

  it('LNT-003/S26 CI warns when Git enforcement hooks are missing: CI warns when an external hooksPath has no integration lines', async () => {
    const fx = base();
    const globalHooks = tempDir('spec-lint-external-hooks-');
    externalDirs.push(globalHooks);
    writeFileSync(join(globalHooks, 'pre-commit'), '#!/bin/sh\\necho global hook\\n');
    fx.git('config', 'core.hooksPath', globalHooks);
    expect((await fx.spec('', 'build')).code).toBe(0);
    const { code, report } = await lintJson(fx, '--ci');
    expect(report.findings).toEqual([missingHookWarning]);
    expect(code).toBe(0);
  });

  it('LNT-003/S26 CI warns when Git enforcement hooks are missing: CI is quiet when all three common hooks contain spec integration lines', async () => {
    const fx = base();
    const hooks = join(fx.repo, '.git/hooks');
    mkdirSync(hooks, { recursive: true });
    for (const name of ['pre-commit', 'pre-merge-commit', 'commit-msg']) {
      writeFileSync(join(hooks, name), `#!/bin/sh\n.spec/bin/spec hook git ${name} "$@"\n`);
    }
    expect((await fx.spec('', 'build')).code).toBe(0);
    const { code, report } = await lintJson(fx, '--ci');
    expect(report.findings).toEqual([]);
    expect(code).toBe(0);
  });

  it('LNT-003/S27 Lint warns when afterMerge has no generated globs: plain lint warns when afterMerge has no generated globs', async () => {
    const fx = base((dir) => {
      setConfig(dir, (config) => { config.afterMerge = 'npm run build'; config.generatedGlobs = []; });
    });
    const { code, report } = await lintJson(fx);
    expect(report.findings.filter((entry) => entry.rule === 'L034')).toEqual([
      expect.objectContaining({
        severity: 'warning',
        file: 'config.json',
        line: 1,
        message: 'afterMerge is configured but generated is not set; history only authorizes its generated-path commits',
        fix: 'set generated.globs to the project-relative patterns written by afterMerge, or remove afterMerge',
      }),
    ]);
    expect(code).toBe(0);
  });

  it('LNT-003/S27 Lint warns when afterMerge has no generated globs: CI lint also warns when afterMerge has no generated globs', async () => {
    const fx = base((dir) => {
      setConfig(dir, (config) => { config.afterMerge = 'npm run build'; config.generatedGlobs = []; });
    });
    expect((await fx.spec('', 'build')).code).toBe(0);
    const { code, report } = await lintJson(fx, '--ci');
    expect(report.findings.some((entry) => entry.rule === 'L034' && entry.severity === 'warning')).toBe(true);
    expect(report.findings.filter((entry) => entry.severity === 'error')).toEqual([]);
    expect(code).toBe(0);
  });

  it('LNT-003/S27 Lint warns when afterMerge has no generated globs: omits the warning when afterMerge is not set', async () => {
    const { report } = await lintJson(base());
    expect(report.findings.some((entry) => entry.rule === 'L034')).toBe(false);
  });

  it('LNT-003/S27 Lint warns when afterMerge has no generated globs: omits the warning when generatedGlobs is non-empty', async () => {
    const fx = base((dir) => {
      setConfig(dir, (config) => { config.afterMerge = 'npm run build'; config.generatedGlobs = ['src/generated/**']; });
    });
    const { report } = await lintJson(fx);
    expect(report.findings.some((entry) => entry.rule === 'L034')).toBe(false);
  });

  it('LNT-003/S27 Lint warns when afterMerge has no generated globs: omits the warning when generated is set, with or without a command', async () => {
    for (const generated of [{ globs: ['src/generated/**'] }, { globs: ['src/generated/**'], command: 'npm run build' }]) {
      const fx = base((dir) => {
        setConfig(dir, (config) => { config.afterMerge = 'npm run build'; config.generated = generated; });
      });
      const { report } = await lintJson(fx);
      expect(report.findings.some((entry) => entry.rule === 'L034'), JSON.stringify(generated)).toBe(false);
    }
  });

  it('LNT-003/S27 Lint warns when afterMerge has no generated globs: CI lint words L034 by the generated key too', async () => {
    const fx = base((dir) => {
      setConfig(dir, (config) => { config.afterMerge = 'npm run build'; });
    });
    expect((await fx.spec('', 'build')).code).toBe(0);
    const { report } = await lintJson(fx, '--ci');
    expect(report.findings.filter((entry) => entry.rule === 'L034')).toEqual([
      expect.objectContaining({
        severity: 'warning',
        file: 'config.json',
        line: 1,
        message: 'afterMerge is configured but generated is not set; history only authorizes its generated-path commits',
        fix: 'set generated.globs to the project-relative patterns written by afterMerge, or remove afterMerge',
      }),
    ]);
  });

  const l036 = {
    rule: 'L036',
    severity: 'warning',
    file: 'config.json',
    line: 1,
    message: 'generatedGlobs is replaced by generated; it is read as generated.globs without a command',
    fix: 'move its globs into generated.globs and remove generatedGlobs',
  };

  it('LNT-003/S28 A legacy generatedGlobs warns that generated replaces it: plain lint and CI', async () => {
    const fx = base((dir) => {
      setConfig(dir, (config) => { config.generatedGlobs = ['plugin/generated/**']; });
    });
    const plain = await lintJson(fx);
    expect(plain.report.findings.filter((entry) => entry.rule === 'L036')).toEqual([expect.objectContaining(l036)]);
    expect(plain.code).toBe(0);
    expect((await fx.spec('', 'build')).code).toBe(0);
    const ci = await lintJson(fx, '--ci');
    expect(ci.report.findings.filter((entry) => entry.rule === 'L036')).toEqual([expect.objectContaining(l036)]);
    expect(ci.code).toBe(0);
  });

  it('LNT-003/S28 A legacy generatedGlobs warns that generated replaces it: no L036 when generatedGlobs is absent or holds no glob', async () => {
    const absent = await lintJson(base());
    expect(absent.report.findings.some((entry) => entry.rule === 'L036')).toBe(false);
    const empty = await lintJson(base((dir) => { setConfig(dir, (config) => { config.generatedGlobs = []; }); }));
    expect(empty.report.findings.some((entry) => entry.rule === 'L036')).toBe(false);
  });

  it('LNT-003/S28 A legacy generatedGlobs warns that generated replaces it: L036 is one warning even with generated set, and generated alone does not warn', async () => {
    const both = await lintJson(base((dir) => {
      setConfig(dir, (config) => { config.generated = { globs: ['src/generated/**'] }; config.generatedGlobs = ['plugin/generated/**', 'build/**']; });
    }));
    expect(both.report.findings.filter((entry) => entry.rule === 'L036')).toEqual([expect.objectContaining(l036)]);
    expect(both.code).toBe(0);
    const only = await lintJson(base((dir) => { setConfig(dir, (config) => { config.generated = { globs: ['src/generated/**'] }; }); }));
    expect(only.report.findings.some((entry) => entry.rule === 'L036')).toBe(false);
  });

  const ticketFile = 'tickets/TASK-001.md';
  const emptyHistory = 'history: []\n';
  const stageHistory = [
    'history:',
    '  - at: "2026-12-16T08:30:00Z"',
    '    role: implementer',
    '    result: done',
    '    summary: Finished the widget helpers',
    '    assumed: []',
    '    verdict: null',
    '',
  ].join('\n');
  const inlineHistoryFindings = async (fx: Fx, ...flags: string[]) => {
    const { code, report } = await lintJson(fx, ...flags);
    return { code, warnings: report.findings.filter((finding) => finding.rule === 'L039') };
  };

  it('LNT-003/S31 Inline ticket history warns at the configuration file', async () => {
    const fx = base((dir) => {
      setConfig(dir, (cfg) => { cfg.formatVersion = 3; });
      patch(dir, ticketFile, (text) => text.replace(emptyHistory, stageHistory));
    });
    expect((await fx.spec('', 'build')).code).toBe(0);
    const warning = {
      rule: 'L039',
      severity: 'warning',
      file: 'config.json',
      line: 1,
      id: null,
      message: 'the file ticket store still has inline stage history in tickets/TASK-001.md',
      fix: 'run spec migrate tickets, then spec migrate tickets --write',
    };

    for (const flags of [[], ['--ci'], ['--files', 'spec/config.json'], ['--files', join(fx.repo, 'spec/config.json')]]) {
      expect(await inlineHistoryFindings(fx, ...flags), JSON.stringify(flags)).toEqual({ code: 0, warnings: [warning] });
    }
    expect(await inlineHistoryFindings(fx, '--files', ticketFile)).toEqual({ code: 0, warnings: [] });
  });

  it('LNT-003/S32 The inline history warning depends on the spec format', async () => {
    const cases = [
      { version: undefined, history: stageHistory, count: 1 },
      { version: 1, history: stageHistory, count: 1 },
      { version: 2, history: stageHistory, count: 1 },
      { version: undefined, history: emptyHistory, count: 0 },
      { version: 1, history: emptyHistory, count: 0 },
      { version: 2, history: emptyHistory, count: 0 },
      { version: 3, history: emptyHistory, count: 1 },
      { version: 3, history: '', count: 0 },
      { version: 4, history: stageHistory, count: 0 },
    ];
    const fx = base();
    const definition = read(fx.repo, ticketFile);
    for (const { version, history, count } of cases) {
      setConfig(fx.repo, (cfg) => {
        if (version === undefined) delete cfg.formatVersion;
        else cfg.formatVersion = version;
      });
      writeFileSync(join(fx.repo, ticketFile), definition.replace(emptyHistory, history));
      const { warnings } = await inlineHistoryFindings(fx);
      expect(warnings, `format ${version ?? 'absent'}, history ${JSON.stringify(history)}`).toHaveLength(count);
      expect(warnings.every((finding) => finding.severity === 'warning')).toBe(true);
    }
  });

  it('LNT-003/S33 Command-backed ticket history does not warn', async () => {
    const fx = base((dir) => {
      setConfig(dir, (cfg) => {
        cfg.formatVersion = 3;
        cfg.tickets = { adapter: 'command', command: 'node tracker.mjs' };
      });
      const reply = JSON.stringify({ tickets: [{ id: 'TASK-001', text: read(dir, ticketFile) }] });
      writeFileSync(join(dir, 'tracker.mjs'), `process.stdout.write(${JSON.stringify(reply)});\n`);
    });

    expect(await inlineHistoryFindings(fx)).toEqual({ code: 0, warnings: [] });
  });
});

describe('LNT-006: Report malformed IDs and misplaced units', () => {
  const hasFinding = (findings: Finding[], expected: Partial<Finding>) => {
    expect(findings).toContainEqual(expect.objectContaining(expected));
  };

  it('LNT-006/S2 A frontmatter link that is not an ID', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/beta/features/BET-001-order-a-widget.md',
      (text) => text.replace('writes: [beta.Order.total]', 'writes: [beta.Order.total]\ndecisions: [adr-1]'))));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'modules/beta/features/BET-001-order-a-widget.md', line: 7, id: 'BET-001', message: 'decisions[0]: "adr-1" is not a valid decision ID', fix: 'write it like ADR-001' });
  });

  it('LNT-006/S3 A frontmatter link to an ID of another kind', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('invariants: [INV-001]', 'invariants: [INV-001, ADR-001]'))));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'modules/alpha/features/ALP-001-make-a-widget.md', line: 7, id: 'ALP-001', message: 'invariants[1]: "ADR-001" is not a valid invariant ID', fix: 'write it like INV-001' });
  });

  it('LNT-006/S4 A feature whose module is not its folder', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('module: alpha', 'module: beta'))));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'modules/alpha/features/ALP-001-make-a-widget.md', line: 4, id: 'ALP-001', message: 'module is beta but the file is in modules/alpha/', fix: 'set module: alpha, or move the file' });
  });

  it('LNT-006/S5 A module id that is not its folder', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/beta/_module.md',
      (text) => text.replace('id: beta', 'id: betas'))));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'modules/beta/_module.md', line: 2, id: 'betas', message: 'module id betas does not match its folder modules/beta/', fix: 'set id: beta, or rename the folder' });
  });

  it('LNT-006/S6 A decision file not named after its ID', async () => {
    const { report } = await lintJson(base((dir) => { renameSync(join(dir, 'spec/decisions/ADR-001-widgets-have-sizes.md'), join(dir, 'spec/decisions/widgets.md')); }));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'decisions/widgets.md', line: 2, id: 'ADR-001', message: 'file name widgets.md does not start with ADR-001', fix: 'rename the file to ADR-001-<slug>.md' });
  });

  it('LNT-006/S7 A screen file not named after its ID', async () => {
    const { report } = await lintJson(base((dir) => { renameSync(join(dir, 'spec/ui/UI-001-widget-card.md'), join(dir, 'spec/ui/card.md')); }));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'ui/card.md', line: 2, id: 'UI-001', message: 'file name card.md does not start with UI-001', fix: 'rename the file to UI-001-<slug>.md' });
  });

  it('LNT-006/S8 A contract heading that is not module and name', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/contracts.md',
      (text) => text.replace('### alpha.WidgetMade', '### alpha.widget_made'))));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'modules/alpha/contracts.md', line: 13, id: 'alpha.widget_made', message: 'contract heading "alpha.widget_made" is not <module>.<Name>', fix: 'write the heading as "### <module>.<Name>"' });
  });

  it('LNT-006/S9 A member heading that is not module, name and member', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/contracts.md',
      (text) => text.replace('#### alpha.Widget.size', '#### alpha.Widget'))));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'modules/alpha/contracts.md', line: 10, id: 'alpha.Widget', message: 'field heading "alpha.Widget" is not <module>.<Name>.<field>', fix: 'write the heading as "#### alpha.Widget.<field>"' });
  });

  it('LNT-006/S10 A Decisions line that names no decision', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/contracts.md',
      (text) => text.replace('One widget.', 'One widget.\nDecisions: adr-1'))));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'modules/alpha/contracts.md', line: 6, id: 'alpha.Widget', message: '"adr-1" in the Decisions line is not an ADR ID', fix: 'list ADR-<NNN> IDs, comma-separated' });
  });

  it('LNT-006/S11 An invariant heading without an INV ID', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/core/invariants.md',
      (text) => text.replace('### INV-001: A widget always has a size', '### INV-1 A widget always has a size'))));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'core/invariants.md', line: 3, id: 'INV-1 A widget always has a size', message: 'invariant heading "INV-1 A widget always has a size" is not "INV-<NNN>: <title>"', fix: 'write the heading as "### INV-<NNN>: <title>"' });
  });

  it('LNT-006/S12 A file in no known place', async () => {
    const { report } = await lintJson(base((dir) => {
      mkdirSync(join(dir, 'spec/notes'), { recursive: true });
      writeFileSync(join(dir, 'spec/notes/todo.md'), 'Todo.\n');
    }));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'notes/todo.md', line: 1, id: null, message: 'notes/todo.md is not in a known place in the spec', fix: 'move it to core/, modules/<m>/, ui/ or decisions/, or delete it' });
  });

  it('LNT-006/S13 A role file not named after its role', async () => {
    const { report } = await lintJson(base((dir) => {
      mkdirSync(join(dir, 'spec/roles'), { recursive: true });
      writeFileSync(join(dir, 'spec/roles/review.md'), '---\nrole: reviewer\ndescription: Reviewer prompt\ncapabilities: [read]\n---\nReviewer prompt.\n');
    }), '--ci');
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'roles/review.md', line: 1, id: 'reviewer', message: 'role file roles/review.md is not named reviewer.md', fix: 'rename it roles/reviewer.md' });
  });

  it('LNT-006/S15 A member under another contract', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/beta/contracts.md',
      (text) => text.replace('The price. Type: number', 'The price. Type: number\n\n#### alpha.Widget.colour\nThe colour. Type: string'))));
    hasFinding(report.findings, { rule: 'L019', severity: 'error', file: 'modules/beta/contracts.md', line: 10, id: 'alpha.Widget.colour', message: 'field alpha.Widget.colour sits under beta.Order', fix: 'rename it beta.Order.colour, or move it under its entity' });
  });

  it('LNT-006/S16 Role files are checked only with --ci', async () => {
    const fx = base((dir) => {
      mkdirSync(join(dir, 'spec/roles'), { recursive: true });
      writeFileSync(join(dir, 'spec/roles/review.md'), '---\nrole: reviewer\ndescription: Reviewer prompt\ncapabilities: [read]\n---\nReviewer prompt.\n');
    });
    expect((await lintJson(fx)).report.findings.some((finding) => finding.file === 'roles/review.md' && finding.rule === 'L002')).toBe(false);
    const { report } = await lintJson(fx, '--ci');
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'roles/review.md', line: 1, id: 'reviewer', message: 'role file roles/review.md is not named reviewer.md', fix: 'rename it roles/reviewer.md' });
  });

  it('LNT-006/S17 A file name that starts with a longer number', async () => {
    const { report } = await lintJson(base((dir) => { renameSync(join(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md'), join(dir, 'spec/modules/alpha/features/ALP-0011-widget.md')); }));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'modules/alpha/features/ALP-0011-widget.md', line: 2, id: 'ALP-001', message: 'file name ALP-0011-widget.md does not start with ALP-001', fix: 'rename the file to ALP-001-<slug>.md' });
  });

  it('LNT-006/S18 A retired entry that is not a scenario or rule number', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('ui: [UI-001]', 'ui: [UI-001]\nretired: [S0x]'))));
    hasFinding(report.findings, { rule: 'L002', severity: 'error', file: 'modules/alpha/features/ALP-001-make-a-widget.md', line: 10, id: 'ALP-001', message: 'retired[0]: "S0x" is not a valid retired scenario or rule number (S<n> or R<n>) ID', fix: 'write a valid retired scenario or rule number (S<n> or R<n>) ID' });
  });

  it('LNT-006/S20 CI checks stage-role files and skips shared and local prompts', async () => {
    const files = ['roles/review.md', 'roles/_shared.md', 'roles/review.local.md'];
    const role = '---\nrole: reviewer\ndescription: Reviewer prompt\ncapabilities: [read]\n---\nReviewer prompt.\n';
    const fx = base((dir) => {
      mkdirSync(join(dir, 'spec/roles'), { recursive: true });
      for (const file of files) writeFileSync(join(dir, 'spec', file), role);
    });
    expect((await fx.spec('', 'build')).code).toBe(0);

    const { code, report } = await lintJson(fx, '--ci');
    expect(report.findings.filter((finding) => files.includes(finding.file))).toEqual([{
      rule: 'L002',
      severity: 'error',
      file: 'roles/review.md',
      line: 1,
      id: 'reviewer',
      message: 'role file roles/review.md is not named reviewer.md',
      fix: 'rename it roles/reviewer.md',
    }]);
    expect(code).toBe(1);
  });

  it('INS-005/S24 Shared role text can omit role frontmatter', async () => {
    const fx = base((dir) => {
      mkdirSync(join(dir, 'spec/roles'), { recursive: true });
      const text = 'Read the project instructions before editing.\n';
      writeFileSync(join(dir, 'spec/roles/_shared.md'), text);
      writeFileSync(join(dir, 'spec/roles/tester.md'), text);
    });
    const { report } = await lintJson(fx, '--ci');
    expect(report.findings.some(({ file }) => file === 'roles/tester.md')).toBe(true);
    expect(report.findings.some(({ file }) => file === 'roles/_shared.md')).toBe(false);
  });
});

describe('FMT-004/R3 and LNT-010/R2: Behaviour None requires no live scenarios', () => {
  const alp = 'spec/modules/alpha/features/ALP-001-make-a-widget.md';

  it('FMT-004/R3 An active feature with Rules content cannot say Behaviour None', async () => {
    const { code, report } = await lintJson(base((dir) => patch(dir, alp,
      (text) => text.replace(/## Behaviour[\s\S]*?(?=## Rules)/, '## Behaviour\nNone\n\n'))));
    expect(report.findings).toContainEqual({
      rule: 'L006',
      severity: 'error',
      file: 'modules/alpha/features/ALP-001-make-a-widget.md',
      line: 14,
      id: 'ALP-001',
      message: 'section "## Behaviour" cannot be None',
      fix: 'fill it in',
    });
    expect(code).toBe(1);
  });

  it('format.Split All moved scenarios may leave Behaviour None', async () => {
    const { report } = await lintJson(base((dir) => {
      patch(dir, alp, (text) => text.replace('ui: [UI-001]', 'ui: [UI-001]\nretired: [S1]\nmoved: {S1: ALP-002/S1}')
        .replace(/## Behaviour[\s\S]*?(?=## Rules)/, '## Behaviour\nNone\n\n'));
      const destination = join(dir, 'spec/modules/alpha/features/ALP-002-moved.md');
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, '---\nid: ALP-002\ntitle: Moved\nmodule: alpha\nstatus: active\n---\n## Intent\nMoved\n\n## Behaviour\n### S1: Moved\nGiven a widget\nWhen it moves\nThen it remains\n\n## Rules\nNone\n\n## Out of scope\nNone\n');
    }));
    expect(report.findings.filter((finding) => finding.rule === 'L006' && finding.file === 'modules/alpha/features/ALP-001-make-a-widget.md')).toEqual([]);
  });
});

describe('LNT-010: Report missing, extra and malformed sections', () => {
  const l006 = (file: string, line: number, id: string, message: string, fix: string): Finding =>
    ({ rule: 'L006', severity: 'error', file, line, id, message, fix });
  it('LNT-010/S3 A section that may not say None', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('Make a widget when the user asks for one.', 'None'))));
    expect(report.findings).toContainEqual(l006('modules/alpha/features/ALP-001-make-a-widget.md', 11, 'ALP-001', 'section "## Intent" cannot be None', 'fill it in'));
  });

  it('LNT-010/S4 A section that is missing', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('\n## Out of scope\nNone', ''))));
    expect(report.findings).toContainEqual(l006('modules/alpha/features/ALP-001-make-a-widget.md', 23, 'ALP-001', 'missing section "## Out of scope"', 'add "## Out of scope", or write None under it'));
  });

  it('LNT-010/S5 A section that does not belong', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('## Out of scope\nNone', '## Notes\nNone\n\n## Out of scope\nNone'))));
    expect(report.findings).toContainEqual(l006('modules/alpha/features/ALP-001-make-a-widget.md', 25, 'ALP-001', 'unexpected section "## Notes"', 'use only these sections, in order: ## Intent, ## Behaviour, ## Rules, ## Out of scope'));
  });

  it('LNT-010/S6 A section written twice', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('## Out of scope\nNone', '## Out of scope\nNone\n\n## Rules\n- R2: Another rule'))));
    expect(report.findings).toContainEqual(l006('modules/alpha/features/ALP-001-make-a-widget.md', 28, 'ALP-001', 'section "## Rules" appears twice', 'merge the two sections'));
    expect(report.findings).toContainEqual(l006('modules/alpha/features/ALP-001-make-a-widget.md', 11, 'ALP-001', 'sections are out of order', 'order them: ## Intent, ## Behaviour, ## Rules, ## Out of scope'));
  });

  it('LNT-010/S7 Text before the first section', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('## Intent', 'Stray text.\n## Intent'))));
    expect(report.findings).toContainEqual(l006('modules/alpha/features/ALP-001-make-a-widget.md', 11, 'ALP-001', 'content before "## Intent"', 'move it into a section'));
  });

  it('LNT-010/S8 An Intent of two paragraphs', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('Make a widget when the user asks for one.', 'Make a widget.\n\nIt is made when asked.'))));
    expect(report.findings).toContainEqual(l006('modules/alpha/features/ALP-001-make-a-widget.md', 11, 'ALP-001', '"## Intent" is one paragraph', 'merge it into one paragraph'));
  });

  it('LNT-010/S9 Text before the first scenario', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('## Behaviour\n', '## Behaviour\nSome text.\n'))));
    expect(report.findings).toContainEqual(l006('modules/alpha/features/ALP-001-make-a-widget.md', 15, 'ALP-001', 'content before the first scenario', 'move it into a "### S<n>: <title>" scenario'));
  });

  it('LNT-010/S10 A Behaviour with no scenarios', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('### S1: Widget made\n', ''))));
    expect(report.findings).toContainEqual(l006('modules/alpha/features/ALP-001-make-a-widget.md', 14, 'ALP-001', '"## Behaviour" has no scenarios', 'add "### S1: <title>" with Given / When / Then steps'));
  });

  it('LNT-010/S11 Rules written as prose', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('- R1: Every widget has a size (INV-001)', 'Rules are prose.'))));
    expect(report.findings).toContainEqual(l006('modules/alpha/features/ALP-001-make-a-widget.md', 23, 'ALP-001', '"## Rules" holds "- R<n>: …" lines, or None', 'turn this text into a "- R<n>: …" line'));
  });

  it('LNT-010/S12 A rule without its number', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('- R1: Every widget has a size (INV-001)', '- R1: Every widget has a size (INV-001)\n- Every widget is blue'))));
    expect(report.findings).toContainEqual(l006('modules/alpha/features/ALP-001-make-a-widget.md', 24, 'ALP-001', 'rule "Every widget is blue" is not "R<n>: <text>"', 'write the rule as "- R<n>: <text>"'));
  });

  it('LNT-010/S13 An Out of scope that is not bullets', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md',
      (text) => text.replace('## Out of scope\nNone', '## Out of scope\nBulk orders.'))));
    expect(report.findings).toContainEqual(l006('modules/alpha/features/ALP-001-make-a-widget.md', 26, 'ALP-001', '"## Out of scope" holds bullets or None', 'turn this text into a bullet, or write None'));
  });

  it('LNT-010/S15 A module with no responsibility paragraph', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/beta/_module.md',
      (text) => text.replace('Takes orders for widgets.\n', ''))));
    expect(report.findings).toContainEqual(l006('modules/beta/_module.md', 8, 'beta', 'the module has no responsibility paragraph', 'start the body with one paragraph on what this module owns'));
  });

  it('LNT-010/S16 A module that owns None', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/modules/beta/_module.md',
      (text) => text.replace('## Owns\n- Orders', '## Owns\nNone'))));
    expect(report.findings).toContainEqual(l006('modules/beta/_module.md', 9, 'beta', 'section "## Owns" cannot be None', 'fill it in'));
  });

  it('LNT-010/S17 Text before the first section of a decision or a screen', async () => {
    const fx = base((dir) => {
      patch(dir, 'spec/decisions/ADR-001-widgets-have-sizes.md', (text) => text.replace('## Decision', 'Stray.\n## Decision'));
      patch(dir, 'spec/ui/UI-001-widget-card.md', (text) => text.replace('## Layout', 'Stray.\n## Layout'));
    });
    const { report } = await lintJson(fx);
    expect(report.findings).toEqual([
      l006('decisions/ADR-001-widgets-have-sizes.md', 7, 'ADR-001', 'content before "## Decision"', 'move it into a section'),
      l006('ui/UI-001-widget-card.md', 6, 'UI-001', 'content before "## Layout"', 'move it into a section'),
    ]);
  });

  it('LNT-010/S18 A decision with a section missing', async () => {
    const { report } = await lintJson(base((dir) => patch(dir, 'spec/decisions/ADR-001-widgets-have-sizes.md',
      (text) => text.replace('\n## Alternatives\nNone', ''))));
    expect(report.findings).toContainEqual(l006('decisions/ADR-001-widgets-have-sizes.md', 14, 'ADR-001', 'missing section "## Alternatives"', 'add "## Alternatives", or write None under it'));
  });
});

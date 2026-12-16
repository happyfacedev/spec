import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import * as fsOps from '../../src/io/fs';
import { parseDocument } from 'yaml';
import { run } from '../../src/cli/run';
import { REPO, tempDir } from '../helpers';

const dirs: string[] = [];
afterAll(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });
interface Project { root: string; write: (path: string, value: string) => void; read: (path: string) => string; edit: (path: string, f: (s: string) => string) => void; cli: (...argv: string[]) => ReturnType<typeof run> }
function project(edit?: (p: Project) => void) {
  const dir = tempDir('spec-split-');
  dirs.push(dir);
  const spec = join(dir, 'spec');
  cpSync(join(REPO, 'spec'), spec, { recursive: true });
  const p = {
    root: spec,
    read: (path: string) => readFileSync(join(spec, path), 'utf8'),
    write: (path: string, value: string) => { mkdirSync(dirname(join(spec, path)), { recursive: true }); writeFileSync(join(spec, path), value); },
    edit: (path: string, f: (s: string) => string) => { p.write(path, f(p.read(path))); },
    cli: (...argv: string[]) => run({ argv: [...argv, '--root', spec], env: {}, cwd: dir, scriptPath: undefined }),
  };
  p.write(file, baseFeature);
  edit?.(p);
  return p;
}
const file = 'modules/format/features/FMT-006-contracts.md';
const scenario = (id: number, cite: string) => `### S${id}: Scenario ${id}
Given a widget
When it moves
Then alpha.Widget holds size 2 (${cite})

`;
const fence = String.fromCharCode(96).repeat(3);
const literalScenario = [
  '### S2: Literal example', 'Given a widget', 'When copied', 'Then the data is:',
  fence + 'text', '### S4: copied heading', 'FMT-006/R1', fence,
  'And alpha.Widget exists (FMT-006/R1)', 'And the code is ' + String.fromCharCode(96) + 'FMT-006/R1' + String.fromCharCode(96),
  'And the quoted value is "FMT-006/R1"', '', '',
].join('\n');
const retired = 'retired: [S8, S9, S10, S11, S12, S13, R6, R7]';
const baseFeature = `---
id: FMT-006
title: Split test source
module: format
status: active
${retired}
---
## Intent
A feature for split tests.

## Behaviour
${scenario(1, 'R5')}${scenario(4, 'R1')}${scenario(2, 'R5')}## Rules
- R1: The first existing rule
- R5: The rule moved by S17

## Out of scope
None
`;
const movedFeature = `---
id: FMT-016
title: Moved
module: format
status: active
---
## Intent
Moved.
## Behaviour
### S1: Moved
Given a widget
When it moves
Then it remains
## Rules
None
## Out of scope
None
`;
function treeSnapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (folder: string) => {
    for (const name of readdirSync(folder).sort()) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(root, path).split(sep).join('/')] = readFileSync(path).toString('base64');
    }
  };
  walk(root);
  return files;
}

describe('PROP-127 spec split proposal', () => {
  it('FMT-005/S17 Split units in source-file order and update live cites', async () => {
    const p = project((q) => { q.edit('modules/format/features/FMT-007-type-notation.md', (text) => text.replace('When `spec lint` runs', 'When `spec lint` runs for FMT-006/S2')); });
    const out = await p.cli('split', 'FMT-006', 'FMT-006/S2', 'FMT-006/R5', 'FMT-006/S4', '--into', 'Move feature files');
    expect(out.code, out.stderr).toBe(0);
    expect(out.stdout).toBe('FMT-006/S4 -> FMT-016/S1\nFMT-006/S2 -> FMT-016/S2\nFMT-006/R5 -> FMT-016/R1\n');
    const moved = p.read('modules/format/features/FMT-016-move-feature-files.md');
    expect(moved).toContain('### S1: Scenario 4');
    expect(moved).toContain('### S2: Scenario 2');
    expect(moved).toContain('- R1: The rule moved by S17');
    expect(moved).toContain('Then alpha.Widget holds size 2 (R1)');
    expect(moved).toContain('Then alpha.Widget holds size 2 (FMT-006/R1)');
    const source = p.read(file);
    expect(source).toContain('retired: [S8, S9, S10, S11, S12, S13, R6, R7, S2, S4, R5]');
    expect(source).toContain('moved: {S2: FMT-016/S2, S4: FMT-016/S1, R5: FMT-016/R1}');
    expect(source).toContain('Then alpha.Widget holds size 2 (FMT-016/R1)');
    const movedCitation = p.read('modules/format/features/FMT-007-type-notation.md');
    expect(movedCitation).toContain('When `spec lint` runs for FMT-016/S2');
    expect(movedCitation).not.toContain('FMT-006/S2');
    const lint = JSON.parse((await p.cli('lint', '--format', 'json')).stdout) as { findings: { rule: string; id: string | null }[] };
    expect(lint.findings.filter((finding) => finding.rule === 'L005' && ['FMT-006/S2', 'FMT-006/R5', 'FMT-006/S4'].includes(finding.id ?? ''))).toEqual([]);
  });

  it('FMT-005/S18 Literal data is not moved or rewritten', async () => {
    const p = project((q) => { q.edit(file, (s) => s.replace(scenario(2, 'R5'), literalScenario)); });
    const out = await p.cli('split', 'FMT-006', 'FMT-006/S2', 'FMT-006/R1', '--into', 'Move feature files');
    expect(out.code, out.stderr).toBe(0);
    const moved = p.read('modules/format/features/FMT-016-move-feature-files.md');
    expect(moved).toContain('### S4: copied heading\nFMT-006/R1');
    expect(moved).toContain('And alpha.Widget exists (FMT-016/R1)');
    expect(moved).toContain('And the code is `FMT-006/R1`');
    expect(moved).toContain('And the quoted value is "FMT-006/R1"');
  });

  it('FMT-005/S19 A moved scenario cites a rule left behind', async () => {
    const p = project((q) => { q.edit(file, (s) => s.replace(scenario(2, 'R5'), scenario(2, 'R1'))); });
    const out = await p.cli('split', 'FMT-006', 'FMT-006/S2', '--into', 'Move one scenario');
    expect(out.code, out.stderr).toBe(0);
    expect(p.read('modules/format/features/FMT-016-move-one-scenario.md')).toContain('(FMT-006/R1)');
    expect(p.read(file)).toContain('- R1: The first existing rule');
  });

  it('FMT-005/S20 Refuse invalid feature and unit selections', async () => {
    const p = project((q) => { q.edit(file, (s) => s.replace(retired, retired.replace(']', ', S3]') + '\n' + 'moved: {S3: FMT-016/S1}')); });
    const entries = [
      ['FMT-999', 'FMT-999/S1', 'spec split: unknown feature FMT-999; nothing written'],
      ['FMT-006', 'FMT-006/S99', 'spec split: unknown unit FMT-006/S99; nothing written'],
      ['FMT-006', 'FMT-006/S2', 'FMT-006/S2', 'spec split: duplicate unit FMT-006/S2; nothing written'],
      ['FMT-006', 'format.Feature', 'spec split: format.Feature is not a scenario or rule of FMT-006; nothing written'],
      ['FMT-006', 'FMT-006/S3', 'spec split: FMT-006/S3 is already retired or moved; nothing written'],
    ];
    for (const row of entries) {
      const expected = row[row.length - 1] ?? '';
      const args = row.slice(0, -1);
      const before = p.read(file);
      const out = await p.cli('split', ...args, '--into', 'Move');
      expect(out.code).toBe(1);
      expect(out.stderr.startsWith(expected)).toBe(true);
      expect(p.read(file)).toBe(before);
    }
  });

  it('CLI-005/R3 format.Split write failures roll back and are internal errors', async () => {
    const citePath = 'modules/format/features/FMT-007-type-notation.md';
    const p = project((q) => {
      q.edit(citePath, (text) => text.replace('When `spec lint` runs', 'When `spec lint` runs for FMT-006/S2'));
    });
    const before = treeSnapshot(p.root);
    const realReplace = fsOps.replaceFileSync;
    const writes: string[] = [];
    const spy = vi.spyOn(fsOps, 'replaceFileSync').mockImplementation((path, text, mode, refusePublish) => {
      const specPath = fsOps.relativeInside(path, p.root);
      writes.push(specPath ?? path);
      if (specPath === file) throw new Error('injected write failure');
      return realReplace(path, text, mode, refusePublish);
    });
    let out: Awaited<ReturnType<Project['cli']>>;
    try {
      out = await p.cli('split', 'FMT-006', 'FMT-006/S2', 'FMT-006/R5', '--into', 'Move feature files');
    } finally {
      spy.mockRestore();
    }
    expect(out.code).toBe(2);
    expect(out.stdout).toBe('');
    expect(out.stderr.startsWith('spec: internal error:')).toBe(true);
    expect(writes).toContain(citePath);
    expect(treeSnapshot(p.root)).toEqual(before);
  });

  it('FMT-005/S21 Refuse an empty or multiline title', async () => {
    const p = project();
    const titles: [string, string][] = [['', 'spec split: new feature title must not be empty; nothing written'], ['line\nbreak', 'spec split: new feature title must be one line; nothing written'], ['!!!', 'spec split: new feature title must contain a letter or digit; nothing written']];
    for (const [title, expected] of titles) {
      const before = p.read(file);
      const out = await p.cli('split', 'FMT-006', 'FMT-006/S2', '--into', title);
      expect(out.code).toBe(1);
      expect(out.stderr.startsWith(expected)).toBe(true);
      expect(p.read(file)).toBe(before);
    }
  });

  it('FMT-005/S22 Missing split arguments are usage errors', async () => {
    const p = project();
    for (const args of [['split', 'FMT-006', '--into', 'Move feature files'], ['split', 'FMT-006', 'FMT-006/S2']]) {
      const out = await p.cli(...args);
      expect(out.code).toBe(2);
      expect(out.stderr).toContain('usage: spec split <feature> <scenario or rule IDs...> --into <new feature title>');
    }
  });

  it('Split refuses repeated --into and options for other commands without writing', async () => {
    const p = project();
    const before = treeSnapshot(p.root);
    for (const [option, message] of [
      ['--into=Another title', '--into may only be given once'],
      ['--ci', 'unknown option --ci'],
    ] as const) {
      const out = await p.cli('split', 'FMT-006', 'FMT-006/S2', '--into', 'Move feature files', option);
      expect(out.code).toBe(2);
      expect(out.stderr).toContain(message);
    }
    const lint = await p.cli('lint', '--into', 'Move feature files');
    expect(lint.code).toBe(2);
    expect(lint.stderr).toContain('unknown option --into');
    expect(treeSnapshot(p.root)).toEqual(before);
  });

  it('FMT-005/S23 Quote a title with a colon and double quote in YAML', async () => {
    const p = project();
    const title = 'Move: "units" \\ archive';
    const out = await p.cli('split', 'FMT-006', 'FMT-006/S2', `--into=${title}`);
    expect(out.code, out.stderr).toBe(0);
    const moved = p.read('modules/format/features/FMT-016-move-units-archive.md');
    expect(moved).toContain('title: "Move: \\"units\\" \\\\ archive"');
    const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(moved)?.[1] ?? '';
    expect(parseDocument(frontmatter).get('title')).toBe(title);
  });

  it('FMT-005/S25 A split accepts a title longer than 80 characters', async () => {
    const p = project();
    const title = 'a'.repeat(81);
    const out = await p.cli('split', 'FMT-006', 'FMT-006/S2', '--into', title);
    expect(out.code, out.stderr).toBe(0);
    expect(p.read('modules/format/features/FMT-016-' + title + '.md')).toContain(`title: "${title}"`);
  });

  it('FMT-004/S12 A moved scenario keeps its old ID as a tombstone', async () => {
    const p = project((q) => {
      q.edit(file, (s) => s.replace(retired, retired.replace(']', ', S3]') + '\n' + 'moved: {S3: FMT-016/S1}'));
      q.write('modules/format/features/FMT-016-moved.md', movedFeature);
    });
    const out = await p.cli('build');
    expect(out.code).toBe(0);
    const graph = JSON.parse(p.read('_generated/graph.json')) as { edges: unknown[] };
    expect((await p.cli('show', 'FMT-006/S3', '--format', 'json')).stdout).toContain('"status": "removed"');
    expect(graph.edges).toContainEqual({ from: 'FMT-006/S3', to: 'FMT-016/S1', kind: 'superseded_by' });
  });

  it('GRF-005/S20 Show a moved scenario through its old ID', async () => {
    const p = project((q) => {
      q.edit(file, (s) => s.replace(retired, retired.replace(']', ', S3]') + '\n' + 'moved: {S3: FMT-016/S1}'));
      q.write('modules/format/features/FMT-016-moved.md', movedFeature);
    });
    const shown = JSON.parse((await p.cli('show', 'FMT-006/S3', '--format', 'json')).stdout) as { text: string; status: string };
    expect(shown.status).toBe('removed');
    expect(shown.text).toBe('Status: removed · Superseded by: FMT-016/S1');
  });

  it('LNT-006/S19 A moved entry is retired and points to an existing unit of the same kind', async () => {
    const p = project((q) => {
      q.edit(file, (s) => s.replace('retired: [S8, S9, S10, S11, S12, S13, R6, R7]',
        'retired: [S8, S9, S10, S11, S12, S13, R6, R7, R2]\nmoved: {S2: FMT-006/R1, R2: FMT-006/S1}'));
    });
    const out = await p.cli('lint', '--format', 'json');
    const findings = (JSON.parse(out.stdout) as { findings: { rule: string; file: string; message: string; fix: string }[] }).findings
      .filter((f) => f.rule === 'L038' && f.file === file);
    expect(findings.map((f) => `${f.message} — ${f.fix}`).sort()).toEqual([
      'moved[R2]: FMT-006/S1 is not an existing rule ID — map R2 to an existing rule ID',
      'moved[S2]: FMT-006/R1 is not an existing scenario ID — map S2 to an existing scenario ID',
      'moved[S2]: S2 is not listed in retired — add S2 to retired, or remove moved[S2]',
    ].sort());
    expect(out.code).toBe(1);
  });

  it('TKT-008/S15 A moved scenario in a ticket is refused with its replacement', async () => {
    const p = project((q) => {
      q.edit(file, (s) => s.replace(/### S2:[\s\S]*?(?=\n### S\d+:|\n## Rules)/, '').replace('retired: [S8, S9, S10, S11, S12, S13, R6, R7]',
        'retired: [S8, S9, S10, S11, S12, S13, R6, R7, S2]\nmoved: {S2: FMT-016/S1}'));
      q.write('modules/format/features/FMT-016-moved.md', '---\nid: FMT-016\ntitle: Moved\nmodule: format\nstatus: active\n---\n## Intent\nMoved\n\n## Behaviour\n### S1: Moved scenario\nGiven a widget\nWhen moved\nThen it remains\n\n## Rules\nNone\n\n## Out of scope\nNone\n');
      q.write('../tickets/TASK-938.md', '---\nid: TASK-938\ntype: task\ntitle: Gate moved scenario\nstatus: open\nstage: null\ntouches: [FMT-006/S2]\nviolates: []\ndepends_on: []\nchanged: []\nquestions: []\n---\n');
    });
    const out = await p.cli('gate', 'TASK-938', '--format', 'json');
    const result = JSON.parse(out.stdout) as { blockers: { kind: string; id: string; text: string }[] };
    expect(result.blockers).toEqual([{ kind: 'removed', id: 'FMT-006/S2', text: 'FMT-006/S2 is removed; use FMT-016/S1' }]);
    expect(out.code).toBe(1);
  });

  it('FMT-005/S24 A test named after a moved scenario remains a test for no scenario', async () => {
    const p = project((q) => {
      q.edit(file, (s) => {
        const kept = s.replace(/### S(?:2|4):[\s\S]*?(?=\n### S\d+:|\n## Rules)/g, '').replace('- R5: The rule moved by S17\n', '');
        return kept.replace(retired, retired.replace(']', ', S2, S4, R5]') + '\n' + 'moved: {S2: FMT-016/S2, S4: FMT-016/S1, R5: FMT-016/R1}');
      });
      q.write('modules/format/features/FMT-016-moved.md', '---\nid: FMT-016\ntitle: Moved\nmodule: format\nstatus: active\n---\n## Intent\nMoved\n\n## Behaviour\n### S1: One\nGiven x\nWhen y\nThen z\n\n### S2: Two\nGiven x\nWhen y\nThen z\n\n## Rules\n- R1: New rule\n\n## Out of scope\nNone\n');
      q.write('tests/old-scenario.test.ts', "it('FMT-006/S2 moved scenario', () => {});\n");
      q.edit('config.json', (text) => {
        const config = JSON.parse(text) as { testCommand: string };
        config.testCommand = `printf '%s' '{"testResults":[{"assertionResults":[{"title":"FMT-006/S2 moved scenario","status":"passed"}]}]}' > "{report}"`;
        return JSON.stringify(config, null, 2) + '\n';
      });
    });
    const out = await p.cli('gaps', '--format', 'json');
    expect(out.code).toBe(0);
    const gaps = JSON.parse(out.stdout) as { testsWithoutScenario: string[]; scenariosWithoutTests: string[] };
    expect(gaps.testsWithoutScenario).toEqual(['FMT-006/S2 moved scenario']);
    expect(gaps.scenariosWithoutTests).toContain('FMT-016/S1');
    expect(gaps.scenariosWithoutTests).toContain('FMT-016/S2');
  });
});

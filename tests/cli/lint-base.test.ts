// LNT-018: lint --base and --ci report IDs a branch reuses or drops against its base (L035).
// Each scenario starts from the base spec of LNT-001, committed on "main" in a git repository, with the
// branch "ticket/TASK-001" made from it and checked out.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { run } from '../../src/cli/run';
import { saveStageStart } from '../../src/io/ticket-state';
import { LINT_BASE, gitFixture, tempDir } from '../helpers';
import { commit, config, g, invoke } from './next-waits-fixture';

type Fx = ReturnType<typeof gitFixture>;
const made: Fx[] = [];
const dirs: string[] = [];
afterAll(() => {
  for (const fx of made) fx.cleanup();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

interface Finding {
  rule: string;
  severity: string;
  file: string;
  line: number;
  id: string | null;
  message: string;
  fix: string;
}

const ALP = 'modules/alpha/features/ALP-001-make-a-widget.md';
const CONTRACTS = 'modules/alpha/contracts.md';
const SCREEN = 'ui/UI-001-widget-card.md';
const LINT_FEATURE = 'modules/lint/features/LNT-018-id-reuse.md';
const LINT_CONTRACTS = 'modules/lint/contracts.md';

const read = (dir: string, path: string) => readFileSync(join(dir, 'spec', path), 'utf8');
/** Edit one spec file of a checkout. */
const patch = (dir: string, path: string, f: (text: string) => string) => {
  writeFileSync(join(dir, 'spec', path), f(read(dir, path)));
};
/** Replace `from` by `to` in a spec file; the text must be there. */
const replace = (dir: string, path: string, from: string, to: string) => {
  patch(dir, path, (t) => {
    if (!t.includes(from)) throw new Error(`${path} has no ${JSON.stringify(from)}`);
    return t.replace(from, to);
  });
};

const scenario = (n: number, title: string, when = 'the user sells a widget') =>
  `### S${n}: ${title}\nGiven no widget exists\nWhen ${when}\nThen alpha.Widget holds a widget of size 2 (R1)\n\n`;
/** Add scenarios ahead of "## Rules" in ALP-001. */
const addScenarios = (dir: string, ...scenarios: string[]) => { replace(dir, ALP, '## Rules', `${scenarios.join('')}## Rules`); };
/** Add R2 to ALP-001 and have S1 show it, so no other finding comes with it. */
const sellS2 = (d: string) => { addScenarios(d, scenario(2, 'Widget sold')); };
const paintS2 = (d: string) => { addScenarios(d, scenario(2, 'Widget painted', 'the user paints a widget')); };
const addRule = (dir: string, text: string) => {
  replace(dir, ALP, '\n## Out of scope', `${text}\n\n## Out of scope`);
  replace(dir, ALP, 'size 2 (R1)', 'size 2 (R1, R2)');
};
const addGizmo = (dir: string, text: string) => {
  patch(dir, CONTRACTS, (t) => `${t.trimEnd()}\n\n### alpha.Gizmo\nKind: entity · Status: active\n${text}\n`);
};

function addLintFeature(dir: string, title: string, rule: string): void {
  mkdirSync(join(dir, 'spec/modules/lint/features'), { recursive: true });
  writeFileSync(join(dir, 'spec/modules/lint/_module.md'), [
    '---', 'id: lint', 'prefix: LNT', 'domain: check', 'status: active', '---',
    'Checks the spec.', '', '## Owns', '- Lint findings', '', '## Non-goals', 'None', '',
  ].join('\n'));
  writeFileSync(join(dir, 'spec', LINT_FEATURE), [
    '---', 'id: LNT-018', 'title: Compare IDs', 'module: lint', 'status: active', '---',
    '## Intent', 'Check for reused IDs.', '',
    '## Behaviour', `### S1: ${title}`, 'Given a spec', 'When lint runs', 'Then lint reports reused IDs (R1)', '',
    '## Rules', `- R1: ${rule}`, '', '## Out of scope', 'None', '',
  ].join('\n'));
}

/**
 * The base spec on "main" with "ticket/TASK-001" made from it. `mainEdit` is committed on main after the
 * branch was made (so the two parted); `branchEdit` is applied to the branch's working tree, uncommitted.
 */
function scene(mainEdit: (dir: string) => void, branchEdit: (dir: string) => void): Fx {
  const fx = gitFixture('spec-lint-base', { fixture: LINT_BASE });
  made.push(fx);
  fx.git('checkout', '-q', '-b', 'ticket/TASK-001');
  fx.git('checkout', '-q', 'main');
  mainEdit(fx.repo);
  fx.git('add', '-A');
  fx.git('commit', '-q', '-m', 'main moves on');
  fx.git('checkout', '-q', 'ticket/TASK-001');
  branchEdit(fx.repo);
  return fx;
}

const lintJson = async (fx: Fx, ...flags: string[]) => {
  const out = await fx.spec('', 'lint', ...flags, '--format', 'json');
  return { code: out.code, stdout: out.stdout, stderr: out.stderr, findings: (JSON.parse(out.stdout || '{"findings":[]}') as { findings: Finding[] }).findings };
};
const l035 = (findings: Finding[]) => findings.filter((f) => f.rule === 'L035');
/** The 1-based line of the first line in `file` that starts with `heading`. */
const lineOf = (dir: string, file: string, heading: string) => read(dir, file).split('\n').findIndex((l) => l.startsWith(heading)) + 1;

describe('LNT-018: Report IDs a branch reuses against its base (L035)', () => {
  it('LNT-018/S1 A scenario number both sides added with different titles', async () => {
    const fx = scene(sellS2, paintS2);
    const out = await lintJson(fx, '--base', 'main');
    const line = lineOf(fx.repo, ALP, '### S2');
    const findings = [
      {
        rule: 'L035',
        severity: 'error',
        file: ALP,
        line,
        id: 'ALP-001/S2',
        message: "ALP-001/S2 is 'Widget painted' here and 'Widget sold' on main, and each side added it after they parted",
        fix: 'IDs are never reused: give this one an ID that main does not have',
      },
    ];
    expect(out.findings).toEqual(findings);
    expect(out.code).toBe(1);

    g(fx.repo, 'switch', '--detach');
    const built = await fx.spec('', 'build');
    expect(built.code, built.stderr).toBe(0);
    const explicit = await lintJson(fx, '--ci', '--base', 'main');
    expect(explicit.findings.filter((finding) => finding.severity === 'error')).toEqual(findings);

    const detached = await lintJson(fx, '--ci');
    expect.soft(detached.code, detached.stderr || detached.stdout).toBe(0);
    expect.soft(detached.stdout).not.toBe('');
    expect.soft(detached.findings.filter((finding) => finding.rule === 'L035' || finding.severity === 'error')).toEqual([]);
    g(fx.repo, 'switch', 'ticket/TASK-001');

    const id = 'TASK-001';
    const configPath = 'spec/config.json';
    config(fx.repo, { baseBranch: 'side' });
    const tip = commit(fx.repo, 'Ticket changes the base and adds its scenario', 'spec/' + ALP, configPath);
    g(fx.repo, 'branch', 'side', tip);
    g(fx.repo, 'switch', '-q', 'main');
    const checkout = tempDir('lint-ci-ticket-');
    g(fx.repo, 'worktree', 'add', '-q', checkout, 'ticket/' + id);
    const ci = (...args: string[]) => invoke(checkout, ['lint', '--ci', '--format', 'json', ...args]);
    const defaultCi = await ci();
    expect.soft(defaultCi.code, defaultCi.stderr || defaultCi.stdout).toBe(1);
    expect.soft(l035((JSON.parse(defaultCi.stdout || '{}') as { findings?: Finding[] }).findings ?? [])).toEqual(findings);

    saveStageStart(checkout, id, 'implementer', '2026-10-27T12:00:00Z', null, 0, 'main');
    g(fx.repo, 'branch', '-m', 'main', 'former-main');
    const missing = await ci();
    expect.soft(missing).toMatchObject({ code: 2, stdout: '' });
    expect.soft(missing.stderr).toContain('base ref main does not exist');

    g(checkout, 'switch', '--detach');
    const diagnostic = await ci('--base', 'former-main');
    expect.soft(diagnostic.code, diagnostic.stderr || diagnostic.stdout).toBe(1);
    expect.soft(l035((JSON.parse(diagnostic.stdout) as { findings: Finding[] }).findings)).toEqual(
      findings.map((finding) => ({
        ...finding, message: finding.message.replace('on main,', 'on former-main,'),
        fix: finding.fix.replace('main does not have', 'former-main does not have'),
      })),
    );
    g(checkout, 'switch', 'ticket/' + id);

    g(fx.repo, 'branch', '-m', 'former-main', 'main');
    for (const version of [undefined, 1]) {
      config(fx.repo, { formatVersion: version });
      commit(fx.repo, 'Change only the committed base format version', configPath);
      const unreadable = await ci();
      expect.soft(unreadable, `formatVersion=${version}`).toMatchObject({ code: 2, stdout: '' });
      expect.soft(unreadable.stderr).toContain('cannot read stage policy from committed config spec/config.json on main');
    }
  });

  it('LNT-018/S2 A rule number both sides added with different text', async () => {
    const fx = scene((d) => { addRule(d, '- R2: Every widget has a name'); }, (d) => { addRule(d, '- R2: A widget is red'); });
    const out = await lintJson(fx, '--base', 'main');
    const line = lineOf(fx.repo, ALP, '- R2:');
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]).toMatchObject({
      rule: 'L035',
      severity: 'error',
      file: ALP,
      line,
      id: 'ALP-001/R2',
      message: "ALP-001/R2 is 'A widget is red' here and 'Every widget has a name' on main, and each side added it after they parted",
    });

    const gizmo = scene((d) => { addGizmo(d, 'A gizmo from main.'); }, (d) => { addGizmo(d, 'A gizmo from the branch.'); });
    const g = await lintJson(gizmo, '--base', 'main');
    const found = l035(g.findings).filter((f) => f.id === 'alpha.Gizmo');
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toBe('alpha.Gizmo is defined differently here and on main, and each side added it after they parted');
  });

  it('LNT-018/S2 A feature both sides added with the same title and intent but different links', async () => {
    const ALP2 = 'modules/alpha/features/ALP-002-sell-a-widget.md';
    const addFeature = (writes: string) => (d: string) => {
      writeFileSync(
        join(d, 'spec', ALP2),
        `---\nid: ALP-002\ntitle: Sell a widget\nmodule: alpha\nstatus: active\nwrites: [${writes}]\n---\n## Intent\nSell a widget.\n\n## Behaviour\nNone\n\n## Rules\nNone\n\n## Out of scope\nNone\n`,
      );
    };
    const fx = scene(addFeature('alpha.Widget'), addFeature('alpha.WidgetMade'));
    const out = await lintJson(fx, '--base', 'main');
    const found = l035(out.findings).filter((f) => f.id === 'ALP-002');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      severity: 'error',
      file: ALP2,
      message: 'ALP-002 is defined differently here and on main, and each side added it after they parted',
    });
  });

  it('LNT-018/S3 A renamed scenario is not a reused one', async () => {
    const fx = scene(
      (d) => {
        replace(d, ALP, '### S1: Widget made', '### S1: Widget built');
        addScenarios(d, scenario(2, 'Widget sold'), scenario(3, 'Widget painted', 'the user paints a widget'));
      },
      (d) => {
        replace(d, ALP, '### S1: Widget made', '### S1: A widget is made');
        replace(d, ALP, 'When the user makes a widget of size 2', 'When the user makes a widget of size 3 on request');
        addScenarios(d, scenario(3, 'Widget painted', 'the user paints a widget'));
      },
    );
    const out = await lintJson(fx, '--base', 'main');
    expect(l035(out.findings)).toEqual([]);
    expect(out.stderr).toBe('');
  });

  it('LNT-018/S4 A scenario dropped without retiring its number', async () => {
    const dropS1 = (d: string) => {
      patch(d, ALP, (t) => t.replace(/### S1: Widget made\n[\s\S]*?\n\n(?=## Rules)/, ''));
    };
    const fx = scene(() => undefined, dropS1);
    expect(read(fx.repo, ALP)).not.toContain('### S1');
    const out = await lintJson(fx, '--base', 'main');
    const dropped = l035(out.findings);
    expect(dropped).toHaveLength(1);
    expect(dropped[0]).toMatchObject({
      severity: 'error',
      file: ALP,
      line: 1,
      id: 'ALP-001/S1',
      message: 'ALP-001/S1 is on main but not here; add S1 to retired in ALP-001, so its number is never reused',
    });
    expect(out.code).toBe(1);

    const retired = scene(() => undefined, (d) => {
      dropS1(d);
      replace(d, ALP, 'module: alpha\n', 'module: alpha\nretired: [S1]\n');
    });
    expect(l035((await lintJson(retired, '--base', 'main')).findings)).toEqual([]);

    const event = scene(() => undefined, (d) => {
      replace(d, ALP, 'And alpha.WidgetMade is emitted\n', '');
      patch(d, CONTRACTS, (t) => t.replace(/### alpha\.WidgetMade\n[\s\S]*$/, ''));
    });
    const e = await lintJson(event, '--base', 'main');
    const gone = l035(e.findings).filter((f) => f.id === 'alpha.WidgetMade');
    expect(gone).toHaveLength(1);
    expect(gone[0]).toMatchObject({
      file: CONTRACTS,
      line: 1,
      message: 'alpha.WidgetMade is on main but not here; keep it as a tombstone with status: removed',
    });
  });

  it('LNT-018/S5 Nothing to compare with', async () => {
    const dir = tempDir('spec-lint-nogit-');
    dirs.push(dir);
    cpSync(LINT_BASE, dir, { recursive: true });
    const outside = await run({ argv: ['lint', '--ci', '--format', 'json', '--root', join(dir, 'spec')], env: {}, cwd: dir, scriptPath: undefined });
    const parsed = JSON.parse(outside.stdout) as { findings: Finding[] };
    expect(l035(parsed.findings)).toEqual([]);

    const fx = scene(sellS2, paintS2);
    const plain = await lintJson(fx);
    expect(l035(plain.findings)).toEqual([]);
  });

  it('LNT-018/S6 A base that cannot be read is refused', async () => {
    const fx = scene(() => undefined, () => undefined);
    const out = await fx.spec('', 'lint', '--base', 'nope');
    expect(out.code).toBe(2);
    expect(out.stdout).toBe('');
    expect(out.stderr.startsWith('--base nope is not a commit in this repository')).toBe(true);
  });

  it('LNT-018/S7 A malformed screen ID collides with a scenario ID', async () => {
    const fx = scene(
      (dir) => { addLintFeature(dir, 'Detect reused IDs', 'Lint reports reused IDs'); },
      (dir) => { replace(dir, SCREEN, 'id: UI-001\n', 'id: LNT-018/S1\n'); },
    );

    const out = await lintJson(fx, '--base', 'main');
    expect(out.findings).toContainEqual(expect.objectContaining({
      rule: 'L035',
      severity: 'error',
      file: SCREEN,
      line: 1,
      id: 'LNT-018/S1',
      message: 'LNT-018/S1 is defined differently here and on main, and each side added it after they parted',
    }));
    expect(out.code).toBe(1);
  });

  it('LNT-018/S8 Only the children differ in independently added definitions', async () => {
    const addDefinitions = (title: string, rule: string, message: string) => (dir: string) => {
      addLintFeature(dir, title, rule);
      writeFileSync(join(dir, 'spec', LINT_CONTRACTS), [
        '# Contracts', '', '### lint.Finding', 'Kind: entity · Status: active', 'A finding from lint.', '',
        '#### lint.Finding.message', `${message} Type: string`, '',
      ].join('\n'));
    };
    const fx = scene(
      addDefinitions('A new ID is reused', 'Lint compares the base ref', 'What went wrong.'),
      addDefinitions('Two definitions share an ID', 'Lint compares each side with the merge base', 'The text shown to the user.'),
    );

    const out = await lintJson(fx, '--base', 'main');
    const collisions = l035(out.findings);
    for (const [id, file, heading] of [
      ['LNT-018/S1', LINT_FEATURE, '### S1:'],
      ['LNT-018/R1', LINT_FEATURE, '- R1:'],
      ['lint.Finding.message', LINT_CONTRACTS, '#### lint.Finding.message'],
    ] as const) {
      expect(collisions).toContainEqual(expect.objectContaining({ severity: 'error', id, file, line: lineOf(fx.repo, file, heading) }));
    }
    expect(collisions.map((finding) => finding.id)).not.toContain('LNT-018');
    expect(collisions.map((finding) => finding.id)).not.toContain('lint.Finding');
    expect(out.code).toBe(1);
  });
});

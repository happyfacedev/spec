import { spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it, vi } from 'vitest';
import { syncWithBase } from '../../src/cli/tickets';
import { git } from '../../src/io/git';
import * as locks from '../../src/io/lock';
import { loadWorkspace } from '../../src/io/workspace';
import { REPO, report, tempDir, trackChild, validTesterMutations } from '../helpers';
import { stageRecordPath } from './model-lists-helpers';
import { commit, config, delegate, g, hook, invoke, next, read, ticket, ticketPath, tree, treeState, wait, write } from './next-waits-fixture';
import { finishedHistory, head, history, mergeEntries, overlapTicket, setState, start } from './overlap-fixture';
import { barrier } from './start-barrier';
import { cli, quote, testRunClock, waitFor } from './stage-selection-fixture';
import {
  ADVISER, ALP, ALP2, AMBIGUOUS, CONTRACTS, FIRST_TEST, INDEX, INVARIANTS, LEFT, OTHER, RIGHT, SECOND_TEST, TIMEOUT,
  alp, alphaFeature, assertCleanMerge, baseWork, collision, group, mapping, project, renumberTrailers, revise, rule1, scene, subject, titled,
} from './sync-renumber-fixture';
import { s16, unitClash } from './sync-merge-units-fixture';
import { testGitEnv } from '../git-environment';

const merge = (dir: string, id = RIGHT) => invoke(dir, ['merge', id, '--format', 'json']);
const show = (dir: string, path: string, rev = 'HEAD') => g(dir, 'show', `${rev}:${path}`);
function unitFile(dir: string, folder: string, id: string, rev = 'HEAD') {
  const files = g(dir, 'ls-tree', '-r', '--name-only', rev, '--', folder).split('\n');
  const found = files.filter((file) => file.startsWith(`${folder}/${id}-`));
  expect(found, id + ' is defined in one renamed file').toHaveLength(1);
  return found[0] ?? '';
}
const sorted = (ids: string[]) => ids.toSorted();
const snapshot = (dir: string) => treeState(dir, g(dir, 'ls-files').split('\n'));
const firstScenario = titled('Stable widget', 'ALP-001/S1', 42);

function verifyRenumber(s: ReturnType<typeof collision>, expected = mapping) {
  expect(g(s.wt, 'log', '-2', '--format=%s').split('\n')).toEqual([subject(), RIGHT + ': sync with main']);
  expect(g(s.wt, 'log', '-1', '--format=%P', 'HEAD^').split(' ')).toEqual([s.tip, s.baseTip]);
  expect(g(s.wt, 'log', '-1', '--format=%B').split('\n').filter((line) => line.startsWith('Spec-Ticket:'))).toEqual(['Spec-Ticket: ' + RIGHT]);
  expect(sorted(renumberTrailers(s.wt))).toEqual(sorted(expected));
}

it.each(['matching subject', 'subject names the other ticket'] as const)(
  'INS-026/S5 Only the renumber commit can carry mapping trailers (%s)', async (variant) => {
    const landed = 'PROP-208';
    const incoming = 'PROP-209';
    const fx = project('renumber-history', (dir) => {
      for (const id of [landed, incoming]) write(dir, ticketPath(id), overlapTicket(id, { touches: ['ALP-001'] }));
    });
    const baseline = head(fx.repo);
    const scratch = tempDir('renumber-history-trees-');
    const left = tree(fx, landed, join(scratch, landed));
    const right = tree(fx, incoming, join(scratch, incoming));
    const mergeTicket = (id: string) => g(fx.repo, 'merge', '--no-ff', '-qm', `Merge ${id}\n\nSpec-Ticket: ${id}`, `ticket/${id}`);
    const proposals = [
      { dir: left, id: landed, label: 'Landed', rule: 'R1', path: 'tests/landed.test.ts' },
      { dir: right, id: incoming, label: 'Incoming', rule: 'R2', path: 'tests/incoming.test.ts' },
    ];
    for (const { dir, id, label, rule, path } of proposals) {
      const titles = [`${label} second widget`, `${label} third widget`] as const;
      const scenarios = scene(2, titles[0], rule) + scene(3, titles[1], rule);
      // Separate insertion points leave a clean Git merge with duplicate scenario IDs.
      revise(dir, ALP, (text) => id === landed
        ? text.replace('### S4:', scenarios + '### S4:')
        : text.replace('## Rules', scenarios + '## Rules')
          .replace(rule1, rule1 + '\n- R2: The incoming widgets are ready.'));
      write(dir, path, titled(titles[0], 'ALP-001/S2', 2) + titled(titles[1], 'ALP-001/S3', 3));
      const history = id === landed ? finishedHistory(id) : finishedHistory(id).slice(0, -1);
      write(dir, ticketPath(id), overlapTicket(id, {
        status: id === landed ? 'done' : 'open',
        touches: ['ALP-001'], changed: ['ALP-001/S2', 'ALP-001/S3'], history,
      }));
      commit(dir, `${id}: Add widgets\n\nSpec-Ticket: ${id}`, ALP, path, ticketPath(id));
    }
    mergeTicket(landed);
    const workspace = await loadWorkspace(join(right, 'spec'), null, right);
    const sync = await syncWithBase(workspace, incoming, `ticket/${incoming}`, 'main', 'merge');
    expect(sync, JSON.stringify(sync)).toMatchObject({ ok: true, synced: true });

    const expectedMappings = ['Renumbered: ALP-001/S2 -> ALP-001/S5', 'Renumbered: ALP-001/S3 -> ALP-001/S6'];
    const renumberBody = g(right, 'log', '-1', '--format=%B');
    expect(renumberBody.split('\n')[0]).toBe(subject(incoming));
    const footer = renumberBody.split('\n\n').at(-1)?.split('\n') ?? [];
    expect(footer.toSorted()).toEqual([...expectedMappings, `Spec-Ticket: ${incoming}`].toSorted());
    const wrongSubject = variant === 'subject names the other ticket';
    if (wrongSubject) {
      g(right, 'commit', '--amend', '-qm', [subject(landed), '', ...footer].join('\n'));
    }
    const renumber = head(right).slice(0, 12);
    const ticket = read(right, ticketPath(incoming));
    write(right, ticketPath(incoming), ticket.replace('status: open', 'status: done')
      .replace(/^history: .*$/m, 'history: ' + JSON.stringify(finishedHistory(incoming))));
    commit(right, `${incoming}: Finish widgets\n\nSpec-Ticket: ${incoming}`, ticketPath(incoming));
    mergeTicket(incoming);

    const out = await fx.spec('', 'verify-history', '--base', 'main', '--since', baseline);
    if (wrongSubject) {
      expect.soft(out.code, out.stdout + out.stderr).toBe(1);
      const row = out.stdout.split('\n').find((line) => line.startsWith(`- ${renumber} ${subject(landed)}`)) ?? '';
      expect.soft(row, out.stdout).toContain('unknown trailer');
      expect.soft(expectedMappings.some((mapping) => row.includes(mapping)), row).toBe(true);
    } else {
      expect(out, out.stdout + out.stderr).toEqual({ code: 0, stdout: 'history clean (2 first-parent commits checked on main)\n', stderr: '' });
    }
  }, TIMEOUT,
);

it("PIP-035/S1 A stage starts after the branch's new numbers are reassigned", async () => {
  for (const command of ['start', 'next', 'hook'] as const) {
    const reverse = command === 'hook';
    const second = reverse ? 7 : 6;
    const third = reverse ? 6 : 7;
    const s = collision('renumber-s1-' + command, { reverse, ticket(dir) {
      revise(dir, ALP, (text) => text.replace('Then ticket fifth widget', 'Then ticket fifth widget\nAnd it follows ALP-001/S2 and ALP-001/S3'));
    } });
    assertCleanMerge(s.fx.repo, s.baseTip, s.tip);
    if (command === 'hook') {
      const out = await hook(s.fx, RIGHT);
      expect.soft(out.decision, out.reason).toBe('allow');
      expect.soft(out.prompt).toContain('role: reviewer');
    } else {
      const out = command === 'start' ? await start(s.wt, RIGHT, 'reviewer', '--format', 'json') : await next(s.fx.repo, RIGHT);
      expect.soft(out.code, out.stderr || out.stdout).toBe(0);
      if (out.code === 0) {
        if (command === 'next') delegate(out, RIGHT, 'reviewer');
        else expect(JSON.parse(out.stdout)).toMatchObject({ stage: 'reviewer', ticket: RIGHT });
      }
    }
    expect.soft(ticket(s.wt, RIGHT)).toMatchObject({ stage: 'reviewer', status: 'in_progress' });
    const spec = read(s.wt, ALP);
    for (const line of ['retired: [S4]', scene(2, 'Landed second widget', 'R2').trimEnd(), scene(3, 'Landed third widget', 'R2').trimEnd(),
      scene(5, 'Ticket fifth widget').trimEnd(), scene(second, 'Ticket second widget', 'R3').trimEnd(), scene(third, 'Ticket third widget', 'R3').trimEnd(),
      '- R2: The base uses its own widget.', '- R3: The ticket uses a widget.', rule1]) expect.soft(spec, command).toContain(line);
    expect.soft(spec.match(/^### S[234567]:/gm)?.toSorted()).toEqual(['### S2:', '### S3:', '### S5:', '### S6:', '### S7:']);
    expect.soft(spec.indexOf('### S6:')).toBeLessThan(spec.indexOf('### S7:'));
    expect.soft(read(s.wt, FIRST_TEST)).toBe(titled('Ticket second widget', `ALP-001/S${second}`, 17) + firstScenario);
    expect.soft(read(s.wt, SECOND_TEST)).toBe(titled('Ticket third widget', `ALP-001/S${third}`, 18));
    expect.soft(spec).toContain(`And it follows ALP-001/S${second} and ALP-001/S${third}`);
    expect.soft(read(s.wt, 'tests/landed.test.ts')).toBe(read(s.fx.repo, 'tests/landed.test.ts'));
    expect.soft(g(s.wt, 'log', '-2', '--format=%s').split('\n')).toEqual([subject(), RIGHT + ': sync with main']);
    if (renumberTrailers(s.wt).length) verifyRenumber(s, [
      `Renumbered: ALP-001/S2 -> ALP-001/S${second}`, `Renumbered: ALP-001/S3 -> ALP-001/S${third}`,
      'Renumbered: ALP-001/R2 -> ALP-001/R3',
    ]);
    expect(head(s.fx.repo)).toBe(s.baseTip);
  }
  for (const base of ['distinct', 'contained'] as const) {
    const s = collision('renumber-s1-' + base, { base });
    const out = await start(s.wt, RIGHT, 'reviewer');
    expect(out.code, out.stderr).toBe(0);
    expect(renumberTrailers(s.wt)).toEqual([]);
    if (base === 'contained') expect(head(s.wt)).toBe(s.tip);
    else expect(g(s.wt, 'log', '-1', '--format=%P').split(' ')).toEqual([s.tip, s.baseTip]);
  }
}, TIMEOUT);

const ADR = (id: string, side: string) => `spec/decisions/${id}-${side}.md`;
const decision = (id: string, side: string) => `---\nid: ${id}\ntitle: ${side} decision\nstatus: accepted\n---\n## Decision\nChoose ${side}.\n\n## Consequences\n- Keep ${side}.\n\n## Context\nA fixture.\n\n## Alternatives\n- None.\n`;
const invariant = (id: string, side: string) => `### ${id}: ${side} invariant\nShown by: fixture audit\nThe ${side} widget remains.\n`;
const scope = ['ALP-004', 'alpha.Widget.limit', 'INV-901', 'ADR-901'];
const sourceCites = 'ALP-004/S1 alpha.Widget.limit INV-901 ADR-901';
const newCites = 'ALP-005/S1 alpha.Widget.limit2 INV-902 ADR-902';

it("PIP-035/S2 A sync renames the branch's new feature and decision files", async () => {
  const localReport = 'worktrees/PROP-202-tester-report.md';
  const trackedReport = 'worktrees/PROP-202-spec-writer-report.md';
  const paths = (side: string) => [alp('ALP-004', side), ADR('ADR-901', side)];
  const fx = project('renumber-top-level', (dir) => { write(dir, 'worktrees/.gitignore', '/PROP-202-tester-report.md\n'); });
  const dir = tempDir('renumber-top-level-trees-');
  const wt = tree(fx, RIGHT, join(dir, RIGHT));
  const other = tree(fx, LEFT, join(dir, LEFT));
  const tag = 'tests/top-level.test.ts';
  const baseTag = 'tests/base-top-level.test.ts';
  function add(where: string, side: string, test: string) {
    const [featurePath, decisionPath] = paths(side) as [string, string];
    const spec = alphaFeature('ALP-004', [scene(1, side + ' display')])
      .replace('status: active', 'status: active\ndecisions: [ADR-901]\ninvariants: [INV-901]')
      .replace('Then ' + side + ' display', 'Then alpha.Widget.limit supplies the display (INV-901, ADR-901)');
    write(where, featurePath, spec);
    expect(read(where, featurePath)).toContain('Then alpha.Widget.limit');
    write(where, decisionPath, decision('ADR-901', side));
    revise(where, CONTRACTS, (text) => {
      const member = `#### alpha.Widget.limit\nThe ${side} limit. Type: number\n\n`;
      return side === 'ticket' ? text + '\n' + member : text.replace('#### alpha.Widget.size', member + '#### alpha.Widget.size');
    });
    revise(where, INVARIANTS, (text) => side === 'ticket' ? text + '\n' + invariant('INV-901', side)
      : text.replace('### INV-001', invariant('INV-901', side) + '\n### INV-001'));
    write(where, test, titled(side + ' display', 'ALP-004/S1', 19) + '// ' + sourceCites + '\n');
    expect(read(where, test)).toContain(sourceCites);
  }
  add(wt, 'ticket', tag);
  write(wt, ticketPath(RIGHT), overlapTicket(RIGHT, { touches: scope, changed: scope, history: history(RIGHT, 'spec-writer', 'spec-review') })
    .replace('Ticket body.', 'Ticket body cites ' + sourceCites + '.'));
  write(wt, trackedReport, report(`role: tester\nticket: ${RIGHT}\nresult: done\nsummary: Cites ${sourceCites}\nchanged: [ALP-004/S1, alpha.Widget.limit, INV-901, ADR-901]`));
  expect(read(wt, trackedReport)).toContain(sourceCites);
  const old = commit(wt, 'Ticket adds four units');
  write(wt, localReport, sourceCites + '\n');
  expect(g(wt, 'status', '--porcelain', '--ignored', '--', localReport)).toBe('!! ' + localReport);
  write(other, 'tests/other.test.ts', '// ' + sourceCites + '\n');
  const otherTip = commit(other, 'Other ticket cites unchanged IDs');
  add(fx.repo, 'base', baseTag);
  const baseTip = commit(fx.repo, 'Base adds different units under the same IDs');
  assertCleanMerge(fx.repo, baseTip, old);

  const out = await start(wt, RIGHT, 'tester');
  expect(out.code, out.stderr).toBe(0);
  expect(g(wt, 'log', '-1', '--format=%s')).toBe(subject());
  expect(sorted(renumberTrailers(wt))).toEqual(sorted([
    'Renumbered: ALP-004 -> ALP-005', 'Renumbered: alpha.Widget.limit -> alpha.Widget.limit2',
    'Renumbered: INV-901 -> INV-902', 'Renumbered: ADR-901 -> ADR-902',
  ]));
  const newFeature = unitFile(wt, 'spec/modules/alpha/features', 'ALP-005');
  const newDecision = unitFile(wt, 'spec/decisions', 'ADR-902');
  expect(show(wt, newFeature)).toContain('Then alpha.Widget.limit2 supplies the display (INV-902, ADR-902)');
  const committedDecision = git(wt, ['show', 'HEAD:' + newDecision]);
  expect(committedDecision.code, committedDecision.stderr).toBe(0);
  expect(committedDecision.stdout).toBe(decision('ADR-902', 'ticket'));
  for (const path of paths('ticket')) expect(existsSync(join(wt, path)), path).toBe(false);
  for (const path of [...paths('base'), baseTag]) expect(show(wt, path)).toBe(show(fx.repo, path));
  expect(show(wt, CONTRACTS)).toContain('#### alpha.Widget.limit2\nThe ticket limit.');
  expect(show(wt, CONTRACTS)).toContain('#### alpha.Widget.limit\nThe base limit.');
  expect(show(wt, INVARIANTS)).toContain(invariant('INV-902', 'ticket').trimEnd());
  expect(show(wt, INVARIANTS)).toContain(invariant('INV-901', 'base').trimEnd());
  for (const path of [trackedReport, tag, ticketPath(RIGHT)]) {
    expect(show(wt, path), path).toContain(newCites);
    expect(show(wt, path), path).not.toContain(sourceCites);
  }
  expect(show(wt, tag)).toContain(titled('ticket display', 'ALP-005/S1', 19));
  const index = show(wt, INDEX);
  for (const id of ['ALP-004', 'ALP-005']) expect(index).toContain(id);
  expect(g(wt, 'diff', '--name-only', 'HEAD^', 'HEAD').split('\n')).toContain(INDEX);
  expect(read(wt, localReport)).toBe(sourceCites + '\n');
  expect(head(fx.repo)).toBe(baseTip);
  expect(head(other)).toBe(otherTip);
  expect(read(other, 'tests/other.test.ts')).toBe('// ' + sourceCites + '\n');
}, TIMEOUT);

it('PIP-035/S3 An unsafe renumbering takes the ordinary sync refusal path', async () => {
  for (const mode of ['start', 'next']) {
    const s = collision('renumber-ambiguous-' + mode, { ambiguous: true });
    assertCleanMerge(s.fx.repo, s.baseTip, s.tip);
    const before = snapshot(s.wt);
    const paths = g(s.wt, 'ls-files').split('\n').filter((path) => path !== ticketPath(RIGHT));
    const files = treeState(s.wt, paths).files;
    if (mode === 'next') {
      const result = await next(s.fx.repo, RIGHT);
      const held = wait(result, RIGHT, 'sync-conflict');
      expect(sorted(held.reason?.paths ?? [])).toEqual(AMBIGUOUS);
      expect(held.blockers?.map(({ text }) => text).join('\n')).toContain(ALP2);
      expect(held).not.toHaveProperty('task');
      expect(snapshot(s.wt)).toEqual(before);
    } else {
      const result = await start(s.wt, RIGHT, 'reviewer');
      expect(result.code, result.stdout || result.stderr).toBe(1);
      expect(result.stderr).toContain(ALP2);
      expect(ticket(s.wt, RIGHT)).toMatchObject({ status: 'blocked', stage: null });
      expect(ticket(s.wt, RIGHT)?.questions.at(-1)).toMatchObject({ kind: 'blocker', text: expect.stringContaining(ALP2) as unknown });
      expect(treeState(s.wt, paths).files).toEqual(files);
      expect(g(s.wt, 'status', '--porcelain')).toBe(' M ' + ticketPath(RIGHT));
      expect(head(s.wt)).toBe(s.tip);
    }
    expect(renumberTrailers(s.wt)).toEqual([]);
    expect(head(s.fx.repo)).toBe(s.baseTip);
    expect(existsSync(stageRecordPath(s.fx, RIGHT))).toBe(false);
  }
}, TIMEOUT);

async function expectDirectSyncRefusal(wt: string, citedFiles: readonly string[]) {
  const file = ticketPath(RIGHT);
  const paths = g(wt, 'ls-files').split('\n').filter((path) => path !== file);
  const before = treeState(wt, paths);
  const out = await start(wt, RIGHT, 'reviewer');
  expect(out.code, out.stderr || out.stdout).toBe(1);
  const blocked = ticket(wt, RIGHT);
  expect(blocked).toMatchObject({ status: 'blocked', stage: null });
  const blocker = blocked?.questions.at(-1);
  expect(blocker).toMatchObject({ kind: 'blocker', answer: null });
  for (const cite of [ALP2, ...citedFiles]) {
    expect(out.stderr).toContain(cite);
    expect(blocker?.text).toContain(cite);
  }
  expect(treeState(wt, paths)).toEqual({ ...before, status: ' M ' + file });
  return out.stderr;
}

it('PIP-035/S3 An unsafe renumbering takes the ordinary sync refusal path — shared citations after a clean merge', async () => {
  const texts = AMBIGUOUS.map((path, i) => ({
    path, shared: titled('Shared widget', ALP2, i) + '\n// original content retained by both sides\n',
  }));
  const prefix = '// ticket prepends a note\n';
  const suffix = '// base appends a note\n';
  const s = collision('renumber-ambiguous-clean', { base: 'later',
    baseSetup(dir) {
      for (const { path, shared } of texts) write(dir, path, shared);
    },
    ticket(dir) {
      for (const { path, shared } of texts) write(dir, path, prefix + shared);
    },
  });
  baseWork(s.fx.repo);
  for (const { path } of texts) revise(s.fx.repo, path, (text) => text + suffix);
  const baseTip = commit(s.fx.repo, 'Land base widgets and append notes to the shared tests');
  for (const { path, shared } of texts) {
    expect(show(s.fx.repo, path, s.before)).toBe(shared.trimEnd());
    expect(show(s.wt, path, s.tip)).toBe((prefix + shared).trimEnd());
    expect(show(s.fx.repo, path, baseTip)).toBe((shared + suffix).trimEnd());
  }
  assertCleanMerge(s.fx.repo, baseTip, s.tip);

  const before = snapshot(s.wt);
  const held = wait(await next(s.fx.repo, RIGHT), RIGHT, 'sync-conflict');
  expect(sorted(held.reason?.paths ?? [])).toEqual(AMBIGUOUS);
  const diagnostic = held.blockers?.map(({ text }) => text).join('\n') ?? '';
  expect(diagnostic).toContain(ALP2);
  expect(diagnostic).toMatch(/ambiguous|cannot be attributed/i);
  expect(held).not.toHaveProperty('task');
  expect(snapshot(s.wt)).toEqual(before);

  const direct = await expectDirectSyncRefusal(s.wt, AMBIGUOUS);
  expect(direct).toMatch(/ambiguous|cannot be attributed/i);
  expect(head(s.wt)).toBe(s.tip);
  expect(head(s.fx.repo)).toBe(baseTip);
  expect(existsSync(stageRecordPath(s.fx, RIGHT))).toBe(false);
}, TIMEOUT);

it('PIP-035/S3 An unsafe renumbering takes the ordinary sync refusal path — citation outside the rewrite set', async () => {
  const s = collision('renumber-outside-rewrite-set', {
    baseSetup(dir) { config(dir, { testGlobs: [] }); },
    ticket(dir) { write(dir, SECOND_TEST, firstScenario); },
  });
  expect(JSON.parse(show(s.wt, 'spec/config.json'))).toMatchObject({ testGlobs: [] });
  const excluded = show(s.wt, FIRST_TEST, s.tip);
  expect(excluded).toContain(`it('${ALP2} Ticket second widget'`);
  expect(excluded).toContain(`// scenario ${ALP2}`);
  expect(show(s.wt, SECOND_TEST, s.tip)).toBe(firstScenario.trimEnd());
  assertCleanMerge(s.fx.repo, s.baseTip, s.tip);

  await expectDirectSyncRefusal(s.wt, [FIRST_TEST]);
  expect(head(s.wt)).toBe(s.tip);
  expect(head(s.fx.repo)).toBe(s.baseTip);
  expect(existsSync(stageRecordPath(s.fx, RIGHT))).toBe(false);
}, TIMEOUT);

it('PIP-035/S4 The stage uses the renumbered work without claiming its edits', async () => {
  for (const late of [true, false]) {
    const directory = tempDir('tester-sync-run-');
    const seen = join(directory, 'seen');
    const script = 'test-fixture.cjs';
    const newTest = 'tests/tester-widgets.test.ts';
    const s = collision('renumber-tester', { role: 'tester', base: late ? 'later' : 'collision', baseSetup(dir) {
      config(dir, { testCommand: `node ${script} "{report}"` });
      write(dir, script, `
        const fs = require('node:fs');
        const text = fs.readFileSync('${newTest}', 'utf8');
        const rows = text.split('\\n').filter(line => /^.. (pass|fail) /.test(line)).map(line => ({
          title: line.slice(8), status: line.startsWith('// pass') ? 'passed' : 'failed',
          ...(line.startsWith('// fail') ? { failureMessages: ['AssertionError: widget behaviour not implemented'] } : {})
        }));
        fs.appendFileSync(${JSON.stringify(seen)}, rows.map(row => row.title).join('\\n') + '\\n');
        fs.writeFileSync(process.argv[2], JSON.stringify({ testResults: [{ name: '${newTest}', assertionResults: rows }] }));
        process.exitCode = rows.some(row => row.status === 'failed') ? 1 : 0;
      `);
    } });
    const prior = ticket(s.wt, RIGHT)?.history[0];
    const started = await start(s.wt, RIGHT, 'tester');
    expect(started.code, started.stderr).toBe(0);
    if (!late) verifyRenumber(s);
    else expect(head(s.wt)).toBe(s.tip);
    const startTip = head(s.wt);
    const second = late ? ALP2 : 'ALP-001/S6';
    const third = late ? 'ALP-001/S3' : 'ALP-001/S7';
    const fifth = 'ALP-001/S5';
    const committed = ticket(s.wt, RIGHT);
    expect(committed?.changed).toContain(second);
    expect(committed?.touches).toContain(second);
    expect(committed?.history[0]).toEqual({ ...prior, documents: [second] });
    if (!late) {
      expect(committed?.changed).not.toContain(ALP2);
      expect(committed?.touches).not.toContain(ALP2);
    }
    let baseAfterStart = s.baseTip;
    if (late) {
      baseWork(s.fx.repo);
      baseAfterStart = commit(s.fx.repo, 'Base changes while tester runs');
    }
    const rows = [
      `// pass ${second} Ticket second widget`, `// fail ${third} Ticket third widget`, `// fail ${fifth} Ticket fifth widget`,
      '// pass ALP-001/S1 Stable widget',
      ...(late ? ['// pass ALP-001/S4 Retired widget'] : ['// pass ALP-001/S2 Landed second widget', '// pass ALP-001/S3 Landed third widget']),
    ];
    // PIP-033/R1: the proof run finds a claimed scenario's test by a literal title in the source, so each row is also defined.
    const checks = rows.join('\n') + '\n' + rows.map((row) => `test(${JSON.stringify(row.slice(8))}, () => {});\n`).join('');
    write(s.wt, newTest, checks);
    expect(read(s.wt, newTest)).toBe(checks);
    const summary = 'Cover the ticket widgets';
    const out = await invoke(s.wt, ['ticket', 'advance', RIGHT, '--format', 'json'], { stdin: report(
      `role: tester\nticket: ${RIGHT}\nresult: done\nsummary: ${summary}\nchanged: [${second}, ${third}, ${fifth}]\n`
      + validTesterMutations(second, third, fifth),
    ) });
    expect(out.code, out.stderr || out.stdout).toBe(0);
    expect(JSON.parse(out.stdout)).toMatchObject({ ticket: RIGHT, next: 'implementer', status: 'open', problems: [] });
    expect(read(directory, 'seen')).toContain(third);
    if (!late) expect(read(directory, 'seen')).not.toContain('ALP-001/S3 Ticket third widget');
    expect(g(s.wt, 'log', '-1', '--format=%s')).toBe(`${RIGHT} tester: ${summary}`);
    expect(g(s.wt, 'log', '-1', '--format=%P')).toBe(startTip);
    expect(g(s.wt, 'log', '-1', '--format=%B').split('\n').filter((line) => line.startsWith('Spec-Ticket:'))).toEqual(['Spec-Ticket: ' + RIGHT]);
    expect(renumberTrailers(s.wt)).toEqual([]);
    expect(g(s.wt, 'diff', '--name-only', 'HEAD^', 'HEAD').split('\n')).toContain(newTest);
    expect(g(s.wt, 'diff', '--name-only', 'HEAD^', 'HEAD').split('\n')).not.toContain(ALP);
    expect(head(s.fx.repo)).toBe(baseAfterStart);
    if (late) {
      const next = await start(s.wt, RIGHT, 'implementer');
      expect(next.code, next.stderr).toBe(0);
      expect.soft(sorted(renumberTrailers(s.wt))).toEqual(sorted(mapping));
    }
  }
}, TIMEOUT);

it('PIP-035/S5 An admission refusal undoes both commits from the start', async () => {
  const s = collision('renumber-admission', { role: 'tester', overlap: true });
  const scope = { touches: ['ALP-010'], changed: ['ALP-010/R1'] };
  setState(s.other, LEFT, {
    ...scope, status: 'in_progress', stage: 'reviewer', history: history(RIGHT, 'spec-writer', 'spec-review', 'tester', 'implementer')
      .map((record, i) => ({ ...record, at: `2026-10-28T${String(14 + i)}:00:00.000Z` })),
  });
  assertCleanMerge(s.fx.repo, s.baseTip, s.tip);
  assertCleanMerge(s.fx.repo, s.baseTip, head(s.other));
  const before = snapshot(s.wt);
  const admit = barrier();
  const ready = barrier();
  const original = locks.waitForLock;
  const lock = join(realpathSync(s.fx.repo), '.git/spec/start.lock');
  let paused = false;
  const spy = vi.spyOn(locks, 'waitForLock').mockImplementation(async (path, ms) => {
    if (path === lock && !paused) {
      paused = true;
      ready.resolve();
      await admit.promise;
    }
    return original(path, ms);
  });
  const contender = start(s.wt, RIGHT, 'tester');
  try {
    expect(await Promise.race([ready.promise.then(() => 'admission'), contender.then((out) => out.stderr || out.stdout)])).toBe('admission');
    expect.soft(g(s.wt, 'log', '-2', '--format=%s').split('\n')).toEqual([subject(), RIGHT + ': sync with main']);
    expect.soft(sorted(renumberTrailers(s.wt))).toEqual(sorted(mapping));
    setState(s.other, LEFT, {
      ...scope, status: 'done', history: finishedHistory(RIGHT)
        .map((record, i) => ({ ...record, at: `2026-10-28T${String(14 + i)}:00:00.000Z` })),
    });
    const winnerState = snapshot(s.other);
    admit.resolve();
    const out = await contender;
    expect(out.code, out.stderr).toBe(1);
    expect(out.stderr).toContain(LEFT + ' is done; merge ticket/' + LEFT + ' first');
    expect(snapshot(s.wt)).toEqual(before);
    expect(existsSync(stageRecordPath(s.fx, RIGHT))).toBe(false);
    expect(snapshot(s.other)).toEqual(winnerState);
    expect(ticket(s.other, LEFT)).toMatchObject({ status: 'done', stage: null });
  } finally {
    admit.resolve();
    await contender;
    spy.mockRestore();
  }
}, TIMEOUT);

function mergePair({ gate = 'pass', conflict = false } = {}) {
  const scratch = tempDir('renumber-merge-gate-');
  const f = project('renumber-merge-pair', (dir) => {
    const runner = 'candidate-fixture.cjs';
    config(dir, {
      testCommand: `node ${runner} "{report}" "{filter}"`,
      stageTestCommand: `node ${runner} {report} stage-selection`,
      flakyRerun: false,
    });
    write(dir, runner, `
      const fs = require('node:fs');
      const path = require('node:path');
      const { execFileSync } = require('node:child_process');
      const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
      const p = process.argv[2];
      const spec = fs.readFileSync('${ALP}', 'utf8');
      const second = spec.includes('Younger widget');
      const record = {
        cwd: process.cwd(), base: git('rev-parse', 'main'), parents: git('log', '-1', '--format=%P'),
        spec, features: fs.readdirSync(path.dirname('${ALP}')).sort(),
        filter: process.argv[3] || '',
      };
      fs.appendFileSync(${JSON.stringify(join(scratch, 'runs'))}, JSON.stringify(record) + '\\n');
      const passed = !second || ${JSON.stringify(gate)} !== 'tests';
      fs.writeFileSync(p, JSON.stringify({ testResults: [{ assertionResults: [{
        title: 'candidate widget fixture', status: passed ? 'passed' : 'failed',
        ...(passed ? {} : { failureMessages: ['AssertionError: candidate widget fixture'] })
      }] }] }));
      const release = ${JSON.stringify(join(scratch, 'release'))};
      const finish = () => { process.exitCode = passed ? 0 : 1; };
      if (second || fs.existsSync(release)) finish();
      else {
        const poll = setInterval(() => {
          if (fs.existsSync(release)) { clearInterval(poll); finish(); }
        }, 20);
        setTimeout(() => { clearInterval(poll); process.exitCode = 2; }, 70_000).unref();
      }
    `);
    if (conflict) write(dir, 'src/shared.ts', '// original\n');
  });
  const worktrees = [tree(f, LEFT, join(scratch, LEFT)), tree(f, RIGHT, join(scratch, RIGHT))] as const;
  const file = (id: string, side: string) => alp(id, side);
  const base = head(f.repo);
  for (const [i, id] of [LEFT, RIGHT].entries()) {
    const dir = worktrees[i];
    if (!dir) throw new Error('missing worktree for ' + id);
    const side = i === 0 ? 'older' : 'younger';
    revise(dir, ALP, (text) => text.replace('## Rules', scene(2, i === 0 ? 'Older widget' : 'Younger widget') +
      (i === 1 && gate === 'lint' ? '### S3: Unresolved widget\nGiven alpha.MissingWidget\nWhen the widget is requested\nThen it is missing\n\n' : '') + '## Rules'));
    const filename = file('ALP-002', side);
    write(dir, filename, alphaFeature('ALP-002', [scene(1, side + ' display')]));
    if (conflict) write(dir, 'src/shared.ts', '// ' + side + '\n');
    setState(dir, id, {
      status: 'done', touches: ['ALP-001', 'ALP-002'], changed: [ALP2, 'ALP-002'], history: finishedHistory(id),
    }, ALP, filename, ...(conflict ? ['src/shared.ts'] : []));
    expect(show(dir, filename)).toContain(side + ' display');
  }
  return { f, scratch, older: worktrees[0], younger: worktrees[1], base, release: join(scratch, 'release') };
}

it('PIP-035/S6 A second merge uses the numbers the first actually landed', async () => {
  for (const options of [{}, { gate: 'tests' }, { gate: 'lint' }, { conflict: true }]) {
    const s = mergePair(options);
    const olderTip = head(s.older);
    const youngerTip = head(s.younger);
    const log = join(s.scratch, 'runs');
    const first = runChild(s.f.repo, ['merge', LEFT, '--format', 'json']);
    let second: ReturnType<typeof merge> | undefined;
    let stopClock: (() => void) | undefined;
    let firstLanded: string;
    let waiting = '';
    try {
      const running = await Promise.race([
        first.then((out) => out.stderr || out.stdout),
        waitFor(() => existsSync(log), first, 'first candidate entered the full test suite').then(() => 'running'),
      ]);
      expect(running).toBe('running');
      expect(head(s.f.repo)).toBe(s.base);
      stopClock = testRunClock({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      second = cli(s.f.repo, join(s.f.repo, 'spec'), '', ['merge', RIGHT, '--format', 'json'], {}, (chunk) => { waiting += chunk; });
      await waitFor(() => vi.getTimerCount() > 0, second, 'second merge queued during the first gate');
      await vi.advanceTimersByTimeAsync(61_000);
      expect(waiting).toContain(`${RIGHT}: waiting for merge lock held by ${LEFT}`);
      expect(head(s.f.repo)).toBe(s.base);
      write(s.scratch, 'release', '');
      const landed = await first;
      expect(landed.code, landed.stderr || landed.stdout).toBe(0);
      expect(mergeEntries(landed)).toMatchObject([{ ticket: LEFT, ok: true }]);
      firstLanded = head(s.f.repo);
    } finally {
      write(s.scratch, 'release', '');
      await first;
      if (second) await vi.advanceTimersByTimeAsync(1_000);
      stopClock?.();
      if (second) await second;
    }
    expect(g(s.f.repo, 'rev-parse', 'ticket/' + LEFT)).toBe(olderTip);
    const outcome = await second;
    const [firstRun, secondRun] = read(s.scratch, 'runs').trim().split('\n').map((line) => JSON.parse(line) as {
      base: string; parents: string; spec: string; features: string[]; filter: string;
    });
    expect(firstRun?.base).toBe(s.base);
    expect(firstRun?.filter).toBe('');
    expect(g(s.f.repo, 'merge-base', olderTip, firstLanded)).toBe(olderTip);
    expect(show(s.f.repo, ALP, firstLanded)).toContain('### S2: Older widget');
    const ticketTip = g(s.f.repo, 'rev-parse', 'ticket/' + RIGHT);
    if (!options.conflict) {
      expect.soft(sorted(renumberTrailers(s.f.repo, ticketTip)), outcome.stdout || outcome.stderr).toEqual(sorted([
        'Renumbered: ALP-001/S2 -> ALP-001/S5', 'Renumbered: ALP-002 -> ALP-003',
      ]));
      if (ticketTip !== youngerTip) {
        expect(g(s.f.repo, 'log', '-1', '--format=%s', ticketTip)).toBe(subject());
        expect(g(s.f.repo, 'log', '-1', '--format=%P', ticketTip + '^').split(' ')).toEqual([youngerTip, firstLanded]);
        expect(g(s.f.repo, 'diff', '--name-only', ticketTip + '^', ticketTip).split('\n')).toContain(INDEX);
        expect(show(s.f.repo, INDEX, ticketTip)).toContain('ALP-003');
        const renamed = unitFile(s.f.repo, 'spec/modules/alpha/features', 'ALP-003', ticketTip);
        expect(show(s.f.repo, renamed, ticketTip)).toContain('### S1: younger display');
      }
    }
    if (!options.conflict && options.gate !== 'lint') {
      expect.soft(secondRun?.spec ?? '', outcome.stdout || outcome.stderr).toContain('### S2: Older widget');
      expect.soft(secondRun?.spec ?? '').toContain('### S5: Younger widget');
      expect.soft(secondRun?.features.some((file) => file.startsWith('ALP-003-')) ?? false).toBe(true);
      expect.soft(secondRun?.parents.split(' ')).toEqual([firstLanded, ticketTip]);
      expect.soft(secondRun?.base).toBe(firstLanded);
      expect.soft(secondRun?.filter).toBe('');
    }
    if (options.conflict || options.gate) {
      expect(outcome.code, outcome.stdout || outcome.stderr).toBe(1);
      expect(mergeEntries(outcome)).toMatchObject([{ ticket: RIGHT, ok: false }]);
      const error = mergeEntries(outcome)[0]?.error;
      expect.soft(error).toMatch(options.conflict ? /conflict.*src\/shared\.ts/i :
        options.gate === 'lint' ? /lint errors/i : /tests fail.*candidate widget fixture/i);
      expect(head(s.f.repo)).toBe(firstLanded);
      if (options.conflict || options.gate === 'lint') expect(secondRun).toBeUndefined();
    } else {
      expect.soft(outcome.code, outcome.stdout || outcome.stderr).toBe(0);
      expect.soft(mergeEntries(outcome)).toMatchObject([{ ticket: RIGHT, ok: true }]);
      expect.soft(g(s.f.repo, 'log', '-1', '--format=%P').split(' ')).toEqual([firstLanded, ticketTip]);
    }
  }
}, TIMEOUT);

it('PIP-035/S7 A merge cannot publish an ambiguous collision', async () => {
  const s = collision('renumber-merge-ambiguous', { role: 'done', ambiguous: true });
  const before = snapshot(s.wt);
  const other = snapshot(s.other);
  assertCleanMerge(s.fx.repo, s.baseTip, s.tip);
  const out = await merge(s.fx.repo);
  expect(out.code, out.stderr || out.stdout).toBe(1);
  const [result] = mergeEntries(out);
  expect(result).toMatchObject({ ticket: RIGHT, ok: false });
  expect.soft(result?.error).toContain(ALP2);
  expect.soft(result?.error).toMatch(/manual sync|person must merge|resolve.*before retry/i);
  expect(snapshot(s.wt)).toEqual(before);
  expect(snapshot(s.other)).toEqual(other);
  expect(head(s.fx.repo)).toBe(s.baseTip);
}, TIMEOUT);

it('PIP-035/S15 A held start lock refuses a merge that needs to renumber', async () => {
  const scratch = tempDir('renumber-merge-lock-');
  const checkRan = join(scratch, 'check-ran');
  const testRan = join(scratch, 'test-ran');
  const s = collision('renumber-merge-busy', {
    role: 'done',
    baseSetup(dir) {
      config(dir, { checkCommands: [`touch ${quote(checkRan)}`], testCommand: `touch ${quote(testRan)} && exit 1` });
    },
  });
  assertCleanMerge(s.fx.repo, s.baseTip, s.tip);
  const path = join(realpathSync(s.fx.repo), '.git/spec/start', RIGHT + '.lock');
  const held = locks.tryLock(path);
  if (!held.ok) throw new Error('test could not take the ticket start lock');
  const owner = readFileSync(path, 'utf8');
  const refusal = `another start of ${RIGHT} (pid ${process.pid}) holds ${path}; try again once it ends`;
  try {
    const text = await invoke(s.fx.repo, ['merge', RIGHT]);
    expect(text.code, text.stderr || text.stdout).toBe(1);
    expect(text.stdout).toBe(`${RIGHT}: not merged, ${refusal}\n`);
    expect(g(s.fx.repo, 'rev-parse', 'main', `ticket/${RIGHT}`).split('\n')).toEqual([s.baseTip, s.tip]);
    expect(readFileSync(path, 'utf8')).toBe(owner);

    const json = await merge(s.fx.repo);
    expect(json.code, json.stderr || json.stdout).toBe(1);
    expect(mergeEntries(json)).toMatchObject([{ ticket: RIGHT, ok: false, error: refusal }]);
    expect(g(s.fx.repo, 'rev-parse', 'main', `ticket/${RIGHT}`).split('\n')).toEqual([s.baseTip, s.tip]);
    expect(readFileSync(path, 'utf8')).toBe(owner);
    expect(existsSync(checkRan)).toBe(false);
    expect(existsSync(testRan)).toBe(false);
  } finally {
    held.release();
  }

  // R7, R8: the same refusal when the branch needs the sync only to merge a file by unit.
  const units = unitClash('units-merge-busy', { ...s16(), done: true });
  const unitsLock = join(realpathSync(units.fx.repo), '.git/spec/start', LEFT + '.lock');
  const taken = locks.tryLock(unitsLock);
  if (!taken.ok) throw new Error('test could not take the ticket start lock');
  const busy = `another start of ${LEFT} (pid ${process.pid}) holds ${unitsLock}; try again once it ends`;
  try {
    const text = await invoke(units.fx.repo, ['merge', LEFT]);
    expect(text.stdout).toBe(`${LEFT}: not merged, ${busy}\n`);
    expect(text.code).toBe(1);
    const json = await merge(units.fx.repo, LEFT);
    expect(json.code, json.stderr || json.stdout).toBe(1);
    expect(mergeEntries(json)).toMatchObject([{ ticket: LEFT, ok: false, error: busy }]);
    expect(g(units.fx.repo, 'rev-parse', 'main', `ticket/${LEFT}`).split('\n')).toEqual([units.tip, units.head]);
    expect(units.checkRuns()).toBe(0);
    expect(units.testRuns()).toBe(0);
  } finally {
    taken.release();
  }
}, TIMEOUT);

it('PIP-035/S8 The spec-writer sees taken and free IDs',async () => {
  const scratch = tempDir('renumber-advice-');
  const departed = 'PROP-093';
  const fx = project('renumber-advice', (dir) => {
    config(dir, { budgets: { 'brief.spec-writer': 30_000 } });
    revise(dir, ALP, (text) => text.replace(scene(4, 'Retired widget'), '')
      .replace('status: active', 'status: active\nretired: [S4, R3]'));
    revise(dir, CONTRACTS, (text) => text + '\n#### alpha.Widget.limit2\nTaken suffix. Type: number\n');
    for (const id of [ADVISER, departed]) write(dir, ticketPath(id), overlapTicket(id, { touches: ['ALP-001'] }));
  });
  const adviser = tree(fx, ADVISER, join(scratch, ADVISER));
  const merged = tree(fx, departed, join(scratch, departed));
  const wt = tree(fx, RIGHT, join(scratch, RIGHT));
  const record = (where: string, id: string, fields: string[]) => setState(where, id, {
    history: history(id, 'spec-writer'), changed: ['ALP-001/S99', 'ALP-099'], touches: ['ALP-001'],
  }, ...fields);
  revise(adviser, ALP, (text) => text.replace('## Rules', scene(3, 'Advisory case', 'R2') + '## Rules')
    .replace(rule1, rule1 + '\n- R2: The advisory widget is ready.'));
  revise(adviser, CONTRACTS, (text) => text + '\n#### alpha.Widget.limit\nTaken stem. Type: number\n');
  write(adviser, alp('ALP-002'), alphaFeature('ALP-002', [scene(1, 'Advisory feature')]));
  const tip = record(adviser, ADVISER, [ALP, CONTRACTS, alp('ALP-002')]);
  expect(show(adviser, ALP, tip)).toContain('### S3: Advisory case');
  write(adviser, alp('ALP-098'), alphaFeature('ALP-098', [scene(1, 'Uncommitted feature')]));
  expect(g(adviser, 'status', '--porcelain')).toContain('ALP-098');
  revise(merged, ALP, (text) => text.replace('## Rules', scene(2, 'Previously landed scenario') + '## Rules'));
  record(merged, departed, [ALP]);
  g(fx.repo, 'merge', '-q', '--ff-only', 'ticket/' + departed);
  g(wt, 'merge', '-q', '--ff-only', 'main');
  write(wt, alp('ALP-003'), alphaFeature('ALP-003', [scene(1, 'Current branch feature')]));
  setState(wt, RIGHT, { touches: ['ALP-001', 'alpha.Widget'] }, alp('ALP-003'));
  const out = await invoke(wt, ['brief', 'spec-writer', RIGHT]);
  expect(out.code, out.stderr).toBe(0);
  expect(out.stdout).toContain('## Features in scope');
  expect.soft(group(out.stdout, 'IDs in flight')).toBe([
    '- ALP-001 scenarios: ALP-001/S3 (PROP-092); next free: ALP-001/S5',
    '- ALP-001 rules: ALP-001/R2 (PROP-092); next free: ALP-001/R4',
    '- alpha.Widget members: alpha.Widget.limit (PROP-092); next free: alpha.Widget.limit3',
    '- ALP features: ALP-002 (PROP-092); next free: ALP-004',
  ].join('\n'));
  const uncommitted = alp('ALP-098');
  const draft = read(adviser, uncommitted);
  rmSync(join(adviser, uncommitted));
  const reserved = await invoke(adviser, ['reserve', 'alpha']);
  write(adviser, uncommitted, draft);
  expect(reserved.code, reserved.stderr).toBe(0);
  expect(reserved.stdout).toBe('ALP-004\n');
  const withReservation = await invoke(wt, ['brief', 'spec-writer', RIGHT]);
  expect(withReservation.code, withReservation.stderr).toBe(0);
  expect(group(withReservation.stdout, 'IDs in flight')).toBe([
    '- ALP-001 scenarios: ALP-001/S3 (PROP-092); next free: ALP-001/S5',
    '- ALP-001 rules: ALP-001/R2 (PROP-092); next free: ALP-001/R4',
    '- alpha.Widget members: alpha.Widget.limit (PROP-092); next free: alpha.Widget.limit3',
    '- ALP features: ALP-002 (PROP-092), ALP-004 (PROP-092); next free: ALP-005',
  ].join('\n'));
  for (const role of ['spec-review', 'tester', 'implementer', 'reviewer']) {
    expect((await invoke(wt, ['brief', role, RIGHT])).stdout).not.toContain('## IDs in flight');
  }
}, TIMEOUT);

it('PIP-035/S9 A different spelling of the worktree gives the same mapping', async () => {
  for (const form of ['absolute', 'relative', 'symlink']) {
    const s = collision('renumber-root-' + form, { baseSetup(dir) {
      write(dir, 'worktrees/.gitignore', '/PROP-202-tester-report.md\n');
    } });
    const outside = tempDir('renumber-root-scope-');
    const unrelated = 'PROP-202-tester-report.md';
    write(outside, unrelated, ALP2);
    const alias = join(outside, 'alias');
    symlinkSync(s.wt, alias, 'dir');
    const root = form === 'relative' ? relative(s.wt, join(s.wt, 'spec')) :
      join(form === 'absolute' ? s.wt : alias, 'spec');
    const untracked = 'worktrees/PROP-202-tester-report.md';
    write(s.wt, untracked, ALP2);
    const oldBranch = snapshot(s.other);
    const out = await invoke(s.wt, ['ticket', 'start', RIGHT, 'reviewer'], { root });
    expect(out.code, out.stderr).toBe(0);
    expect.soft(sorted(renumberTrailers(s.wt)), form).toEqual(sorted(mapping));
    expect.soft(read(s.wt, FIRST_TEST), form).toBe(titled('Ticket second widget', 'ALP-001/S6', 17) + firstScenario);
    expect(read(s.wt, untracked)).toBe(ALP2);
    expect(read(outside, unrelated)).toBe(ALP2);
    expect(snapshot(s.other)).toEqual(oldBranch);
  }
}, TIMEOUT);

function runChild(wt: string, args: string[], overrides: Record<string, string> = {}) {
  const env = { ...process.env, ...overrides };
  delete env.SPEC_ROOT;
  delete env.CLAUDE_PROJECT_DIR;
  const child = trackChild(spawn(process.execPath, [
    '--import', join(REPO, 'node_modules/tsx/dist/loader.mjs'), join(REPO, 'src/cli/main.ts'), ...args, '--root', join(wt, 'spec'),
  ], { cwd: wt, env: testGitEnv(env), stdio: ['ignore', 'pipe', 'pipe'] }));
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => { resolve({ code: code ?? 1, stdout, stderr }); });
  });
}

it('PIP-035/S10 The base moves between the merge and the renumber commit', async () => {
  const s = collision('renumber-moving-base', { baseSetup(dir) {
    write(dir, ticketPath(OTHER), overlapTicket(OTHER, { touches: ['PRV-001'] }));
  } });
  const other = tree(s.fx, OTHER, join(s.dir, OTHER));
  write(other, 'src/move-base.ts', '// another ticket lands\n');
  const otherTip = setState(other, OTHER, {
    status: 'done', touches: ['PRV-001'], history: history(OTHER, 'implementer', 'reviewer'),
  }, 'src/move-base.ts');
  const before = snapshot(s.wt);
  const pause = join(s.dir, 'sync-pause');
  expect(existsSync(pause)).toBe(false);
  const first = runChild(s.wt, ['ticket', 'start', RIGHT, 'reviewer'], { SPEC_TEST_SYNC_PAUSE: pause });
  let main: string;
  try {
    const state = await Promise.race([
      first.then((out) => `start returned before SPEC_TEST_SYNC_PAUSE: ${out.stderr || out.stdout}`),
      waitFor(() => existsSync(pause), first, 'start created SPEC_TEST_SYNC_PAUSE').then(() => 'paused'),
    ]);
    expect(state).toBe('paused');
    expect(g(s.wt, 'log', '-1', '--format=%P').split(' ')).toEqual([s.tip, s.baseTip]);
    expect(renumberTrailers(s.wt)).toEqual([]);
    const landed = await merge(s.fx.repo, OTHER);
    expect(landed.code, landed.stderr || landed.stdout).toBe(0);
    main = head(s.fx.repo);
    expect(main).not.toBe(s.baseTip);
    expect(g(s.fx.repo, 'merge-base', main, otherTip)).toBe(otherTip);
  } finally {
    rmSync(pause, { force: true });
    await first;
  }
  const out = await first;
  expect(out.code, out.stderr || out.stdout).toBe(1);
  expect(out.stderr).toContain('main moved during sync; run it again');
  expect(snapshot(s.wt)).toEqual(before);
  expect(existsSync(stageRecordPath(s.fx, RIGHT))).toBe(false);
  expect(head(s.fx.repo)).toBe(main);
  expect(read(s.fx.repo, 'src/move-base.ts')).toBe('// another ticket lands\n');
}, TIMEOUT);

it('PIP-035/S11 A ticket or report cannot claim a base unit as an addition', async () => {
  const tracked = 'worktrees/PROP-202-spec-writer-report.md';
  const s = collision('renumber-forged-claims', { ticket(dir) {
    revise(dir, ticketPath(RIGHT), (text) => text.replace('touches: ["ALP-001",', 'touches: ["ALP-001","ALP-001/S1",')
      .replace('changed: [', 'changed: ["ALP-001/S1",'));
    write(dir, tracked, report('role: spec-writer\nticket: PROP-202\nresult: done\nsummary: Added widget\nchanged: [ALP-001/S1, ALP-001/S2]'));
  } });
  const ticketBefore = ticket(s.wt, RIGHT);
  expect(ticketBefore?.touches).toContain('ALP-001/S1');
  expect(ticketBefore?.changed).toContain('ALP-001/S1');
  expect(show(s.wt, tracked)).toContain('changed: [ALP-001/S1, ALP-001/S2]');
  const out = await start(s.wt, RIGHT, 'reviewer');
  expect(out.code, out.stderr).toBe(0);
  verifyRenumber(s);
  expect(show(s.wt, tracked)).toContain('changed: [ALP-001/S1, ALP-001/S6]');
  expect(show(s.wt, ALP)).toContain(scene(1, 'Stable widget', 'R1').trimEnd());
  expect(read(s.wt, FIRST_TEST)).toContain(firstScenario);
  expect(ticket(s.wt, RIGHT)?.touches).toContain('ALP-001/S1');
}, TIMEOUT);

function crossed(hasCollision: boolean, done = false) {
  const fx = project('renumber-criss-cross');
  const scratch = tempDir('renumber-criss-cross-tree-');
  const wt = tree(fx, RIGHT, join(scratch, RIGHT));
  const path = alp('ALP-009');
  if (!hasCollision) write(wt, path, alphaFeature('ALP-009', [scene(1, 'Common ancestor widget')]));
  write(wt, 'left-parent.txt', 'left common parent\n');
  const a = commit(wt, 'Common ancestor A');
  write(fx.repo, 'right-parent.txt', 'right common parent\n');
  const b = commit(fx.repo, 'Common ancestor B');
  g(wt, 'merge', '-q', '--no-ff', '-m', 'Merge B into A', b);
  const unified = g(wt, 'rev-parse', 'HEAD^{tree}');
  const reverse = g(fx.repo, 'commit-tree', unified, '-p', b, '-p', a, '-m', 'Merge A into B independently');
  g(fx.repo, 'merge', '-q', '--ff-only', reverse);
  const baseFile = alp('ALP-002', 'base');
  const branchFile = alp(hasCollision ? 'ALP-002' : 'ALP-003', 'ticket');
  write(fx.repo, baseFile, alphaFeature('ALP-002', [scene(1, 'Landed crossed widget')]));
  const baseTip = commit(fx.repo, 'Base-side addition', baseFile);
  const id = hasCollision ? 'ALP-002' : 'ALP-003';
  write(wt, branchFile, alphaFeature(id, [scene(1, 'Ticket crossed widget')]));
  const tip = setState(wt, RIGHT, { status: done ? 'done' : 'open', touches: [id], changed: [id],
    history: done ? finishedHistory(RIGHT) : history(RIGHT, 'spec-writer', 'spec-review') }, branchFile);
  expect(sorted(g(wt, 'merge-base', '--all', baseTip, tip).split('\n'))).toEqual(sorted([a, b]));
  expect(show(fx.repo, baseFile)).toContain('Landed crossed widget');
  expect(show(wt, branchFile)).toContain('Ticket crossed widget');
  assertCleanMerge(fx.repo, baseTip, tip);
  return { fx, wt, baseTip, tip, baseFile, branchFile, path };
}

it('PIP-035/S12 More than one merge base cannot prove a new unit', async () => {
  for (const operation of ['start', 'merge']) {
    const s = crossed(true, operation === 'merge');
    const out = operation === 'start' ? await start(s.wt, RIGHT, 'tester') : await merge(s.fx.repo);
    expect.soft(out.code, out.stdout || out.stderr).toBe(1);
    const why = operation === 'start' ? out.stderr : mergeEntries(out)[0]?.error;
    expect.soft(why).toMatch(/more than one merge base|multiple merge bases/i);
    if (operation === 'merge') expect.soft(mergeEntries(out)).toMatchObject([{ ticket: RIGHT, ok: false }]);
    expect.soft(head(s.wt)).toBe(s.tip);
    expect.soft(head(s.fx.repo)).toBe(s.baseTip);
    expect(existsSync(stageRecordPath(s.fx, RIGHT))).toBe(false);
  }
}, TIMEOUT);

it('PIP-035/S13 Renumbering keeps the next brief on the synced IDs', async () => {
  const s = collision('renumber-brief', { role: 'tester', base: 'later' });
  const beforeTicket = ticket(s.wt, RIGHT);
  const original = beforeTicket?.history[0];
  if (!beforeTicket || !original) throw new Error('missing spec-writer history');
  setState(s.wt, RIGHT, { touches: beforeTicket.touches, changed: beforeTicket.changed, history: [original] });
  const review = await start(s.wt, RIGHT, 'spec-review');
  expect(review.code, review.stderr).toBe(0);
  const approved = await invoke(s.wt, ['ticket', 'advance', RIGHT, '--format', 'json'], { stdin: report(
    `role: spec-review\nticket: ${RIGHT}\nresult: done\nsummary: Approved the original ticket numbers\nverdict: approve`,
  ) });
  expect(approved.code, approved.stdout || approved.stderr).toBe(0);
  expect(ticket(s.wt, RIGHT)?.history.at(-1)).toMatchObject({ role: 'spec-review', verdict: 'approve' });
  const records = ticket(s.wt, RIGHT)?.history ?? [];
  const [reviewer] = history(RIGHT, 'reviewer');
  if (!reviewer) throw new Error('missing fixture reviewer record');
  setState(s.wt, RIGHT, { touches: beforeTicket.touches, changed: beforeTicket.changed, history: [
    ...records,
    { ...reviewer, verdict: 'changes', findings: [{ spec: true, cites: ['ALP-001'], class: 'C9', text: 'Clarify the widgets' }] },
    ...history(RIGHT, 'spec-writer'),
  ] });
  revise(s.wt, ALP, (text) => text.replace('ticket fifth widget', 'the fifth widget follows the notes'));
  commit(s.wt, RIGHT + ' spec-writer: Clarified the widgets', ALP);
  const narrow = group((await invoke(s.wt, ['brief', 'spec-review', RIGHT])).stdout, 'Spec delta');
  expect(narrow).toContain('since the spec review approved');
  expect(narrow).toContain('the fifth widget follows the notes');
  baseWork(s.fx.repo);
  commit(s.fx.repo, 'Land base widget numbers');
  const started = await start(s.wt, RIGHT, 'spec-review');
  expect(started.code, started.stderr).toBe(0);
  const tester = group((await invoke(s.wt, ['brief', 'tester', RIGHT])).stdout, 'New in the spec');
  expect.soft(tester).toContain('ALP-001/S6 Ticket second widget (added');
  expect.soft(tester).not.toContain('ALP-001/S2');
  const full = group((await invoke(s.wt, ['brief', 'spec-review', RIGHT])).stdout, 'Spec delta');
  expect.soft(full).toContain('Ticket second widget');
  expect(full).not.toMatch(/since the (?:latest |last )?approv|only changes since|narrowed/i);
  expect(full).not.toMatch(/^\+.*Landed second widget/m);
}, TIMEOUT);

it('PIP-035/S14 A criss-cross history without a collision syncs normally', async () => {
  const s = crossed(false);
  const out = await start(s.wt, RIGHT, 'tester', '--format', 'json');
  expect(out.code, out.stderr || out.stdout).toBe(0);
  expect(JSON.parse(out.stdout)).toMatchObject({ ticket: RIGHT, stage: 'tester' });
  expect(g(s.wt, 'log', '-1', '--format=%s')).toBe(RIGHT + ': sync with main');
  expect(g(s.wt, 'log', '-1', '--format=%P').split(' ')).toEqual([s.tip, s.baseTip]);
  expect(renumberTrailers(s.wt)).toEqual([]);
  expect(show(s.wt, s.baseFile)).toContain('id: ALP-002');
  expect(show(s.wt, s.branchFile)).toContain('id: ALP-003');
  expect(show(s.wt, s.path)).toContain('id: ALP-009');
  expect(ticket(s.wt, RIGHT)).toMatchObject({ status: 'in_progress', stage: 'tester' });
}, TIMEOUT);

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { installGitHooks } from '../../src/cli/enforcement';
import type { StatsResult } from '../../src/core/stats';
import { BYPASS_LOG } from '../../src/io/bypass-log';
import { git } from '../../src/io/git';
import { FIXTURE_NOW, gitFixture } from '../helpers';

const sidePath = 'src/history-side.ts';
const sideSubject = 'unaudited side change';
const directPath = 'src/history-direct.ts';
const directSubject = 'unaudited direct change';
const missingTrailer = 'missing Spec-Ticket or Spec-Bypass trailer';
const ticketTrailer = 'Spec-Ticket: TASK-103';
const signedOff = 'Signed-off-by: Alice <alice@example.com>';
const coAuthored = 'Co-Authored-By: Alice';
const bypassId = 'BYPASS-0123456789abcdef0123456789abcdef';
const bypassPath = 'src/emergency.ts';
const updateSubject = 'Update validation';
const missingSideTrailer = `invalid side commit: side commit must carry exactly ${ticketTrailer} and cite the same ticket TASK-103`;
const validationPath = 'src/validation.ts';
const mergeSubject = 'Merge validation';
const mappingLine = 'Renumbered: just -> words';

function historyFixture(name: string, ticket?: string) {
  const fx = gitFixture(name, {
    setup: (dir) => {
      const config = {
        formatVersion: 3,
        testCommand: 'npm test',
        baseBranch: 'main',
        codeGlobs: ['src/**'],
        enforceSince: 'history-baseline',
        enforce: { commits: true },
      };
      writeFileSync(join(dir, 'spec/config.json'), JSON.stringify(config) + '\n');
      if (ticket) writeTicket(dir, ticket, 'open');
    },
  });
  const git = (...args: string[]) => {
    const out = fx.git('-c', 'core.hooksPath=/dev/null', ...args);
    expect(out.code, out.stderr).toBe(0);
    return out.stdout.trim();
  };
  const baseline = git('rev-parse', 'HEAD');
  git('tag', 'history-baseline', baseline);
  return { ...fx, git, baseline };
}

type HistoryFixture = ReturnType<typeof historyFixture>;

function writeTicket(repo: string, ticket: string, status: 'open' | 'done') {
  writeFileSync(join(repo, `tickets/${ticket}.md`), `---
id: ${ticket}
type: task
title: History fixture
status: ${status}
stage: null
touches: [CNV-001]
violates: []
depends_on: []
changed: []
questions: []
---
History fixture.
`);
}

function commitFiles(fx: HistoryFixture, files: Record<string, string>, message: string) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(fx.repo, path, '..'), { recursive: true });
    writeFileSync(join(fx.repo, path), content);
  }
  fx.git('add', '-f', '--', ...Object.keys(files));
  fx.git('commit', '--cleanup=verbatim', '-qm', message);
  return fx.git('rev-parse', 'HEAD');
}

function commitFile(fx: HistoryFixture, path: string, content: string, message: string) {
  return commitFiles(fx, { [path]: content }, message);
}

function merge(fx: HistoryFixture, branch: string, message: string) {
  fx.git('checkout', '-q', 'main');
  fx.git('merge', '--no-ff', '-qm', message, branch);
  return fx.git('rev-parse', 'HEAD');
}

const short = (sha: string) => sha.slice(0, 12);

function completeTicket(fx: HistoryFixture, sideMessage: string, id = 'TASK-103') {
  const firstParent = fx.git('branch', '--show-current');
  const branch = `ticket/${id}`;
  const trailer = `Spec-Ticket: ${id}`;
  fx.git('checkout', '-qb', branch);
  const side = commitFile(fx, sidePath, 'export const side = true;\n', sideMessage);
  writeTicket(fx.repo, id, 'done');
  fx.git('add', `tickets/${id}.md`);
  fx.git('commit', '-qm', `Finish ${id}\n\n${trailer}`);
  fx.git('checkout', '-q', firstParent);
  fx.git('merge', '--no-ff', '-qm', `Complete ${id}\n\n${trailer}`, branch);
  return side;
}

function completeValidation(fx: HistoryFixture, sideMessage: string, mergeMessage = `${mergeSubject}\n\n${ticketTrailer}\n`) {
  const firstParent = fx.git('branch', '--show-current');
  fx.git('checkout', '-qb', 'ticket/TASK-103');
  const side = commitFile(fx, validationPath, 'export const valid = true;\n', sideMessage);
  writeTicket(fx.repo, 'TASK-103', 'done');
  const stage = {
    kind: 'stage', at: '2026-12-18T00:01:00Z', duration_s: 60,
    role: 'implementer', result: 'done', summary: 'Validate input', verdict: null, assumed: [],
  };
  fx.git('add', 'tickets/TASK-103.md');
  commitFile(fx, 'tickets/TASK-103.events.jsonl', JSON.stringify(stage) + '\n', `Finish TASK-103\n\n${ticketTrailer}`);
  fx.git('checkout', '-q', firstParent);
  fx.git('merge', '--no-ff', '--no-commit', '-q', 'ticket/TASK-103');
  const committed = git(fx.repo, ['-c', 'core.hooksPath=/dev/null', 'commit', '--cleanup=verbatim', '-qm', mergeMessage],
    { GIT_COMMITTER_DATE: '2026-12-18T00:02:00Z' });
  expect(committed.code, committed.stderr).toBe(0);
  return { side, completion: fx.git('rev-parse', 'HEAD') };
}

function bypassRecord(parent: string, paths: string[], id = bypassId, reason = 'Emergency fix') {
  return JSON.stringify({
    id, who: { user: 'alice', agent: null, approvedByPerson: true }, when: FIXTURE_NOW, reason,
    scope: { parent, paths },
  }) + '\n';
}

function commitLoggedBypass(fx: HistoryFixture, message: string, withRecord = true) {
  const source = { [bypassPath]: 'export const emergency = true;\n' };
  const record = bypassRecord(fx.git('rev-parse', 'HEAD'), [bypassPath]);
  return commitFiles(fx, withRecord ? { ...source, [BYPASS_LOG]: record } : source, message);
}

function commitHistoricalBypass(fx: HistoryFixture, message: string) {
  return commitFiles(fx, {
    [bypassPath]: 'export const emergency = true;\n',
    'spec/decisions/ADR-103-bypass.md': '---\nid: ADR-103\ntitle: Emergency fix\nkind: bypass\nstatus: accepted\n---\n',
  }, message);
}

type HistoryOutput = Awaited<ReturnType<HistoryFixture['spec']>>;

function offenderLine(out: HistoryOutput, sha: string, subject: string) {
  expect.soft(out.code, out.stdout + out.stderr).toBe(1);
  const prefix = `- ${short(sha)} ${subject}`;
  const row = out.stdout.split('\n').find((line) => line.startsWith(prefix));
  expect.soft(row, out.stdout).toBeDefined();
  return row ?? '';
}

function expectTrailerRefusal(row: string, trailer: string, reason: string) {
  expect.soft(row).toContain(trailer);
  const trailerEnd = row.indexOf(trailer) + trailer.length;
  expect.soft(row.slice(trailerEnd), row).toContain(reason);
}

function expectClean(out: HistoryOutput, label: string) {
  expect.soft(out.code, `${label}: ${out.stdout}${out.stderr}`).toBe(0);
  expect.soft(out.stdout, label).toMatch(/^history clean \(\d+ first-parent commits checked on main\)\n$/);
}

it('INS-023/S4 History violations have a text and JSON form', async () => {
  const fx = historyFixture('spec-ins023-history', 'TASK-900');
  const paths = [directPath, 'src/history-second.ts'];
  for (const path of paths) writeFileSync(join(fx.repo, path), 'export const changed = true;\n');
  fx.git('add', '--', ...paths);
  fx.git('commit', '-qm', directSubject);
  const direct = short(fx.git('rev-parse', 'HEAD'));

  const directOffender = { commit: direct, subject: directSubject, reason: missingTrailer, paths };
  const directLine = `- ${direct} ${directSubject}: ${missingTrailer} (${paths.join(', ')})`;
  expect(await fx.spec('', 'verify-history')).toEqual({ code: 1, stderr: '', stdout: `1 history violation:\n${directLine}\n` });
  const singular = await fx.spec('', 'verify-history', '--format', 'json');
  expect(singular).toMatchObject({ code: 1, stderr: '' });
  expect(JSON.parse(singular.stdout)).toMatchObject({ offenders: [directOffender] });

  fx.git('checkout', '-qb', 'feature');
  const side = short(commitFile(fx, sidePath, 'export const side = true;\n', sideSubject));
  const merged = short(merge(fx, 'feature', 'Merge ticket/TASK-900: feature'));
  const plural = await fx.spec('', 'verify-history');
  expect(plural).toMatchObject({ code: 1, stderr: '' });
  const formatted = await fx.spec('', 'verify-history', '--format', 'json');
  expect(formatted).toMatchObject({ code: 1, stderr: '' });
  const report = JSON.parse(formatted.stdout) as { offenders: { commit: string; subject: string; reason: string; paths: string[] }[] };
  expect(report.offenders).toHaveLength(2);
  expect(report.offenders).toContainEqual(directOffender);
  const sideOffender = report.offenders.find(({ commit }) => commit === side);
  expect(sideOffender).toEqual({ commit: side, subject: sideSubject, reason: 'missing Spec-Ticket or Spec-Bypass trailer', paths: [sidePath] });
  const [header, ...lines] = plural.stdout.trimEnd().split('\n');
  expect(header).toBe('2 history violations:');
  expect(lines).toHaveLength(2);
  expect(lines).toContain(directLine);
  expect(lines).toContain(`- ${side} ${sideSubject} (merged by ${merged}, TASK-900): ${sideOffender?.reason} (${sidePath})`);
});

it.each([
  ['ticket only', ''],
  ['shared footer paragraph', `\n${coAuthored}`],
  ['separate attribution paragraph', `\n\n${coAuthored}`],
])('INS-022/S1 An offending side commit names the base merge that introduced it (%s)', async (_layout, attribution) => {
  const fx = historyFixture('spec-ins022-merge-attribution', 'TASK-900');
  const direct = commitFile(fx, directPath, 'export const direct = true;\n', directSubject);
  fx.git('checkout', '-qb', 'ticket/TASK-900');
  const side = commitFile(fx, sidePath, 'export const side = true;\n', sideSubject);
  writeTicket(fx.repo, 'TASK-900', 'done');
  writeFileSync(join(fx.repo, 'tickets/TASK-900.events.jsonl'), JSON.stringify({
    kind: 'stage', at: '2026-10-27T12:00:00.000Z', role: 'reviewer', result: 'done',
    summary: 'Approved', verdict: 'approve', assumed: [],
  }) + '\n');
  fx.git('add', 'tickets/TASK-900.md', 'tickets/TASK-900.events.jsonl');
  fx.git('commit', '-m', 'Finish TASK-900', '-m', 'Spec-Ticket: TASK-900');
  const firstMerge = merge(fx, 'ticket/TASK-900', `Merge ticket/TASK-901: feature\n\nSpec-Ticket: TASK-900${attribution}`);

  // Both parents of the later merge can reach C. It entered main through the earlier merge.
  fx.git('checkout', '-qb', 'follow-up', side);
  commitFile(fx, 'README.follow-up.md', 'Follow-up documentation\n', 'Document the follow-up');
  merge(fx, 'follow-up', 'Merge follow-up');

  const args = ['verify-history', '--base', 'main', '--since', fx.baseline];
  const out = await fx.spec('', ...args);
  const formatted = await fx.spec('', ...args, '--format', 'json');
  const sideReason = 'invalid side commit: side commit must carry exactly Spec-Ticket: TASK-900 and cite the same ticket TASK-900';
  const offenders = [
    { commit: short(side), subject: sideSubject, paths: [sidePath], reason: sideReason },
    { commit: short(direct), subject: directSubject, paths: [directPath], reason: missingTrailer },
  ];

  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(formatted.code, formatted.stdout + formatted.stderr).toBe(1);
  const json = JSON.parse(formatted.stdout) as { offenders: typeof offenders };
  expect(json.offenders).toHaveLength(offenders.length);
  expect.soft(json.offenders).toEqual(expect.arrayContaining(offenders));
  const lines = out.stdout.split('\n');
  expect.soft(lines).toContain(`- ${short(side)} ${sideSubject} (merged by ${short(firstMerge)}, TASK-900): ${sideReason} (${sidePath})`);
  expect.soft(lines).toContain(`- ${short(direct)} ${directSubject}: ${missingTrailer} (${directPath})`);
}, 120_000);

it('INS-022/S2 A base merge can supply its ticket label in its subject', async () => {
  const fx = historyFixture('spec-ins022-subject-attribution');
  fx.git('checkout', '-qb', 'feature');
  const side = commitFile(fx, sidePath, 'export const side = true;\n', sideSubject);
  const merged = merge(fx, 'feature', 'Merge ticket/TASK-900: feature');

  const out = await fx.spec('', 'verify-history');

  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(out.stdout).toContain(`\n- ${short(side)} ${sideSubject} (merged by ${short(merged)}, TASK-900):`);
}, 120_000);

it('INS-022/S3 A merge SHA is shown even without a ticket label', async () => {
  const fx = historyFixture('spec-ins022-unlabeled-merge');
  fx.git('checkout', '-qb', 'feature');
  const side = commitFile(fx, sidePath, 'export const side = true;\n', sideSubject);
  const merged = merge(fx, 'feature', 'Merge feature branch');

  const out = await fx.spec('', 'verify-history');

  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(out.stdout).toContain(`\n- ${short(side)} ${sideSubject} (merged by ${short(merged)}):`);
}, 120_000);

it('INS-015/S11 History accepts only ticket-backed commits', async () => {
  const fx = historyFixture('spec-ins015-signed-ticket', 'TASK-103');
  const path = 'tickets/TASK-103.md';
  const definition = readFileSync(join(fx.repo, path), 'utf8');
  commitFile(fx, path, definition + 'Add context.\n', `Explain TASK-103\n\n${ticketTrailer}\n${signedOff}`);
  expectClean(await fx.spec('', 'verify-history'), 'signed ticket-only update');

  const uncited = 'Spec-Ticket: TASK-104';
  const subject = 'Record a stage without its ticket definition';
  const event = JSON.stringify({
    kind: 'stage', at: FIXTURE_NOW, role: 'reviewer', result: 'done',
    summary: 'Approved', verdict: 'approve', assumed: [],
  });
  const sha = commitFile(fx, 'tickets/TASK-104.events.jsonl', event + '\n', `${subject}\n\n${uncited}\n${signedOff}`);
  const row = offenderLine(await fx.spec('', 'verify-history'), sha, subject);
  expectTrailerRefusal(row, uncited, 'tickets/TASK-104.md is absent from that commit');
}, 120_000);

it('INS-015/S12 History accepts a new, single-use bypass record and historical ADRs', async () => {
  const fx = historyFixture('spec-ins015-signed-bypass');
  const authorization = `Spec-Bypass: ${bypassId}`;
  const used = commitLoggedBypass(fx, `Emergency change\n\n${authorization}\n${signedOff}`);
  expectClean(await fx.spec('', 'verify-history'), 'signed bypass with matching record');

  const reusedPath = 'src/reused-bypass.ts';
  const original = fx.git('show', `HEAD:${BYPASS_LOG}`) + '\n';
  const repeated = commitFiles(fx, {
    [reusedPath]: 'export const reused = true;\n',
    [BYPASS_LOG]: original + bypassRecord(used, [reusedPath]),
  }, `Reuse bypass\n\n${authorization}\n${signedOff}`);
  const reused = offenderLine(await fx.spec('', 'verify-history'), repeated, 'Reuse bypass');
  expectTrailerRefusal(reused, authorization, 'already cited by an earlier first-parent commit');

  const editedId = 'BYPASS-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const editedTrailer = `Spec-Bypass: ${editedId}`;
  const editedPath = 'src/edited-bypass.ts';
  const edited = commitFiles(fx, {
    [editedPath]: 'export const edited = true;\n',
    [BYPASS_LOG]: original.replace('Emergency fix', 'Rewritten reason')
      + bypassRecord(used, [reusedPath]) + bypassRecord(repeated, [editedPath], editedId),
  }, `Edit previous record\n\n${editedTrailer}\n${signedOff}`);
  const changedLog = offenderLine(await fx.spec('', 'verify-history'), edited, 'Edit previous record');
  expectTrailerRefusal(changedLog, editedTrailer, 'must preserve its existing records');

  const historical = historyFixture('spec-ins015-historical-bypass');
  commitHistoricalBypass(historical, 'Historical emergency\n\nSpec-Bypass: ADR-103');
  expectClean(await historical.spec('', 'verify-history'), 'historical ADR added by its bypass commit');
}, 120_000);

it('INS-016/S1 Ticket completion is carried by its branch', async () => {
  for (const [label, footer] of [
    ['same ticket with attribution', `${ticketTrailer}\n${coAuthored}`],
    ['missing ticket', coAuthored],
    ['wrong ticket', `Spec-Ticket: TASK-104\n${coAuthored}`],
    ['invalid footer', `${ticketTrailer}\nReviewed-by:`],
  ] as const) {
    const fx = historyFixture('spec-ins016-completion', 'TASK-103');
    const side = completeTicket(fx, `${updateSubject}\n\n${footer}`);
    const out = await fx.spec('', 'verify-history');
    if (label === 'same ticket with attribution') expectClean(out, label);
    else offenderLine(out, side, updateSubject);
  }

  const fx = historyFixture('spec-ins016-completion-evidence', 'TASK-103');
  completeTicket(fx, `${updateSubject}\n\n${ticketTrailer}\n${coAuthored}`);
  const completed = fx.git('rev-parse', 'HEAD');
  const branchTip = fx.git('rev-parse', 'ticket/TASK-103');
  const repeated = fx.git('commit-tree', 'HEAD^{tree}', '-p', completed, '-p', branchTip,
    '-m', `Repeat completion\n\n${ticketTrailer}`);
  offenderLine(await fx.spec('', 'verify-history', '--base', repeated), repeated, 'Repeat completion');

  writeFileSync(join(fx.repo, 'tickets/TASK-103.md'), 'Merge edit.\n', { flag: 'a' });
  fx.git('add', 'tickets/TASK-103.md');
  fx.git('commit', '--amend', '--no-edit', '-q');
  const out = await fx.spec('', 'verify-history');
  const prefix = `- ${short(fx.git('rev-parse', 'HEAD'))} Complete TASK-103: `;
  const rows = out.stdout.split('\n').filter((line) => line.startsWith(prefix));
  expect.soft(out.code, out.stdout + out.stderr).toBe(1);
  expect(rows, out.stdout).toEqual(expect.arrayContaining([
    expect.stringMatching(/Spec-Ticket: TASK-103.*Spec-Ticket TASK-103 does not match the second parent's ticket file/),
  ]));
}, 120_000);

it('INS-016/S2 A trailerless pull merge validates incoming governed history', async () => {
  for (const footer of ['', `\n\n${signedOff}`, '\n\nNotes: sync upstream']) {
    const fx = historyFixture('spec-ins016-signed-pull', 'TASK-103');
    fx.git('checkout', '-qb', 'incoming');
    writeTicket(fx.repo, 'TASK-104', 'open');
    fx.git('add', 'tickets/TASK-104.md');
    fx.git('commit', '-qm', 'File TASK-104\n\nSpec-Ticket: TASK-104');
    completeTicket(fx, `${updateSubject}\n\n${ticketTrailer}`);
    commitLoggedBypass(fx, `Incoming bypass\n\nSpec-Bypass: ${bypassId}`);
    fx.git('checkout', '-q', 'main');
    const older = commitFile(fx, directPath, 'export const direct = true;\n', directSubject);
    const message = `Pull incoming${footer}`;
    const checkPendingPull = async () => {
      fx.git('pull', '--no-rebase', '--no-ff', '--no-commit', '.', 'incoming');
      writeFileSync(join(fx.repo, fx.git('rev-parse', '--git-path', 'MERGE_MSG')), message + '\n');
      return fx.spec('', 'hook', 'git', 'pre-merge-commit');
    };

    const accepted = await checkPendingPull();
    expect.soft(accepted.code, accepted.stderr).toBe(0);
    fx.git('commit', '--cleanup=verbatim', '-qm', message);
    expectClean(await fx.spec('', 'verify-history', '--since', older), message);
    const all = await fx.spec('', 'verify-history', '--format', 'json');
    expect.soft(all.code).toBe(1);
    expect.soft(JSON.parse(all.stdout)).toMatchObject({
      offenders: [{ commit: short(older), subject: directSubject, paths: [directPath], reason: missingTrailer }],
    });

    fx.git('checkout', '-q', 'incoming');
    const unauthorized = commitFile(fx, 'src/unverified-incoming.ts', 'export const rogue = true;\n', 'Unverified incoming');
    fx.git('checkout', '-q', 'main');
    const refused = await checkPendingPull();
    expect.soft(refused.code, refused.stderr).toBe(1);
    expect.soft(refused.stderr).toContain(missingTrailer);
    fx.git('commit', '--cleanup=verbatim', '-qm', message);
    expect(offenderLine(await fx.spec('', 'verify-history', '--since', older), unauthorized, 'Unverified incoming'))
      .toContain(missingTrailer);
  }
}, 120_000);

it('INS-016/S30 A ticket side commit can credit its contributors', async () => {
  const credit = 'Co-Authored-By: Claude Code <noreply@anthropic.com>';
  for (const footer of [`${ticketTrailer}\n\n${credit}`, `${ticketTrailer}\n${credit}`, `${credit}\n${ticketTrailer}`]) {
    const fx = historyFixture('spec-ins016-side-credit', 'TASK-103');
    completeTicket(fx, `${updateSubject}\n\n${footer}\n`);
    expectClean(await fx.spec('', 'verify-history'), footer);
  }
}, 120_000);

it('INS-016/S31 Conflicting, duplicate and wrong-ticket trailers are refused', async () => {
  for (const { footer, offender, reason } of [
    { footer: [ticketTrailer, coAuthored, 'Spec-Bypass: ADR-103'], offender: 'Spec-Bypass: ADR-103', reason: 'multiple spec trailers' },
    { footer: [ticketTrailer, coAuthored, ticketTrailer], offender: ticketTrailer, reason: 'multiple spec trailers' },
    { footer: ['Spec-Ticket: TASK-104', coAuthored], offender: 'Spec-Ticket: TASK-104', reason: 'wrong ticket for merge' },
  ]) {
    const fx = historyFixture('spec-ins016-conflicting-trailer', 'TASK-103');
    const side = completeTicket(fx, `${updateSubject}\n\n${footer.join('\n')}`);
    expectTrailerRefusal(offenderLine(await fx.spec('', 'verify-history'), side, updateSubject), offender, reason);
  }
}, 120_000);

it('INS-016/S32 An unknown or malformed footer line is refused', async () => {
  for (const [line, reason] of [
    ['Approved-by-agent: Alice', 'unknown trailer'],
    ['Co-Authored-By : Alice', 'unknown trailer'],
    ['Reviewed-by:', 'empty attribution trailer'],
    ['Thanks to everyone who helped.', 'non-trailer line in footer'],
  ] as const) {
    const fx = historyFixture('spec-ins016-malformed-footer', 'TASK-103');
    const side = completeTicket(fx, `${updateSubject}\n\n${ticketTrailer}\n${line}`);
    expectTrailerRefusal(offenderLine(await fx.spec('', 'verify-history'), side, updateSubject), line, reason);
  }
}, 120_000);

it('INS-016/S33 A bypass commit can credit a signer', async () => {
  const subject = 'Emergency change';
  const authorization = `Spec-Bypass: ${bypassId}`;
  for (const { footer, hasRecord, failure } of [
    { footer: `${signedOff}\n${authorization}`, hasRecord: true },
    { footer: `${authorization}\n\n${signedOff}`, hasRecord: true },
    { footer: signedOff, hasRecord: true, failure: missingTrailer },
    { footer: `${signedOff}\n${authorization}`, hasRecord: false, failure: 'references missing' },
  ]) {
    const fx = historyFixture('spec-ins016-bypass-signer');
    const sha = commitLoggedBypass(fx, `${subject}\n\n${footer}`, hasRecord);
    const out = await fx.spec('', 'verify-history');
    if (failure === undefined) {
      expectClean(out, footer);
    } else {
      const row = offenderLine(out, sha, subject);
      if (hasRecord) expect.soft(row).toContain(failure);
      else expectTrailerRefusal(row, authorization, failure);
    }
  }
}, 120_000);

it('INS-026/S1 Trailer-like body lines supply no authorization', async () => {
  const credited = historyFixture('spec-ins026-body-bypass', 'TASK-103');
  completeTicket(credited, `${updateSubject}\n\nSpec-Bypass: ADR-103\n\n${ticketTrailer}\n\n${coAuthored}`);
  expectClean(await credited.spec('', 'verify-history'), 'body bypass line');

  const bodyOnly = historyFixture('spec-ins026-body-ticket', 'TASK-103');
  const side = completeTicket(bodyOnly, `${updateSubject}\n\n${ticketTrailer}\n\nExplain the change.\n\n${coAuthored}`);
  expect(offenderLine(await bodyOnly.spec('', 'verify-history'), side, updateSubject)).toContain(missingSideTrailer);
}, 120_000);

it('INS-026/S2 Attribution can repeat and use folded free text', async () => {
  const folded = `${ticketTrailer}\n${coAuthored}\nco-authored-by:\n  Release tooling team`;
  const otherKeys = ['Signed-off-by', 'Reviewed-by', 'Acked-by', 'Tested-by', 'Reported-by', 'Helped-by'];
  for (const footer of [folded, [folded, ...otherKeys.map((key) => `${key}: Release tooling team`)].join('\n')]) {
    const fx = historyFixture('spec-ins026-folded-attribution', 'TASK-103');
    completeTicket(fx, `${updateSubject}\n\n${footer}`);
    expectClean(await fx.spec('', 'verify-history'), footer);
  }
}, 120_000);

it('INS-026/S3 Authorization keys require their exact case and a single-line ID', async () => {
  for (const [key, id] of [['Spec-Ticket', 'TASK-103'], ['Spec-Bypass', 'ADR-103']] as const) {
    for (const trailer of [`${key.toLowerCase()}: ${id}`, `${key}:\n  ${id}`, `${key} \t: ${id}`]) {
      const fx = historyFixture('spec-ins026-malformed-authorization', 'TASK-103');
      const message = `${updateSubject}\n\n${trailer}\n\n${coAuthored}`;
      const sha = key === 'Spec-Ticket' ? completeTicket(fx, message) : commitHistoricalBypass(fx, message);
      const row = offenderLine(await fx.spec('', 'verify-history'), sha, updateSubject);
      expectTrailerRefusal(row, trailer.split('\n')[0] ?? '', 'invalid spec trailer');
    }
  }
}, 120_000);

it.each([
  ['ticket only', ''],
  ['shared footer paragraph', `\n${coAuthored}`],
  ['separate attribution paragraph', `\n\n${coAuthored}`],
])('INS-026/S4 CRLF footers verify, label and count like LF footers (%s)', async (layout, attribution) => {
  for (const [ending, encode] of [
    ['LF', (message: string) => message],
    ['CRLF', (message: string) => message.replaceAll('\n', '\r\n')],
    ['mixed LF and CRLF', (message: string) => message.replaceAll('\n\n', '\n\r\n').replace(/(?<!\r)\n$/, '\r\n')],
  ] as const) {
    const label = `${layout}, ${ending}`;
    const message = (subject: string) => encode(`${subject}\n\n${ticketTrailer}${attribution}\n`);
    const fx = historyFixture('spec-ins026-line-endings', 'TASK-103');
    completeValidation(fx, message(updateSubject), message(mergeSubject));
    const historyArgs = ['verify-history', '--base', 'main', '--since', fx.baseline];
    expect.soft(await fx.spec('', ...historyArgs), label).toEqual({
      code: 0, stdout: 'history clean (1 first-parent commits checked on main)\n', stderr: '',
    });

    const stats = await fx.spec('', 'stats', 'TASK-103', '--format', 'json');
    expect.soft(stats.code, `${label}: ${stats.stderr}`).toBe(0);
    if (stats.code === 0) {
      const result = JSON.parse(stats.stdout) as StatsResult;
      expect.soft(result.tickets.find(({ id }) => id === 'TASK-103')?.lead_time_s, label).toBe(120);
      expect.soft(result.mergesByDay, label).toEqual({ '2026-12-18': 1 });
    }

    fx.git('reset', '--hard', fx.baseline);
    fx.git('branch', '-D', 'ticket/TASK-103');
    const withoutTicket = attribution === '' ? `${updateSubject}\n` : `${updateSubject}\n\n${coAuthored}\n`;
    const { side, completion } = completeValidation(fx, encode(withoutTicket), message(mergeSubject));
    const rejected = await fx.spec('', ...historyArgs);
    const row = offenderLine(rejected, side, updateSubject);
    expect.soft(row, label).toBe(
      `- ${short(side)} ${updateSubject} (merged by ${short(completion)}, TASK-103): ${missingSideTrailer} (${validationPath})`,
    );
  }
}, 120_000);

it('INS-026/S4 CRLF footers verify, label and count like LF footers (bare CR)', async () => {
  const fx = historyFixture('spec-ins026-bare-cr', 'TASK-103');
  const { side } = completeValidation(fx, `${updateSubject}\n\nSpec-Ticket: TASK-\r103\n`);
  const out = await fx.spec('', 'verify-history', '--base', 'main', '--since', fx.baseline);
  expectTrailerRefusal(offenderLine(out, side, updateSubject), 'Spec-Ticket: TASK-\r103', 'invalid spec trailer');
}, 120_000);

it('INS-026/S5 Only the renumber commit can carry mapping trailers (ordinary side commit)', async () => {
  const fx = historyFixture('spec-ins026-ordinary-mapping', 'TASK-103');
  const subject = 'Edit source';
  const { side } = completeValidation(fx, `${subject}\n\n${ticketTrailer}\n${mappingLine}\n`);
  const out = await fx.spec('', 'verify-history', '--base', 'main', '--since', fx.baseline);
  expectTrailerRefusal(offenderLine(out, side, subject), mappingLine, 'unknown trailer');
}, 120_000);

it('INS-026/S5 Only the renumber commit can carry mapping trailers (invalid base branch name)', async () => {
  const id = 'PROP-296';
  const fx = historyFixture('spec-ins026-invalid-renumber-base', id);
  const subject = `${id}: renumber IDs colliding with main~1`;
  const mapping = 'Renumbered: ALP-001/S2 -> ALP-001/S5';
  const side = completeTicket(fx, `${subject}\n\nSpec-Ticket: ${id}\n${mapping}`, id);
  const out = await fx.spec('', 'verify-history', '--base', 'main', '--since', fx.baseline);
  expectTrailerRefusal(offenderLine(out, side, subject), mapping, 'unknown trailer');
}, 120_000);

it.each(['clean incoming history', 'unauthorized incoming edit', 'mapping on the pull'] as const)(
  'INS-026/S6 A pull footer with notes leaves the incoming checks in place (%s)', async (variant) => {
    const fx = historyFixture('spec-ins026-pull-notes', 'TASK-103');
    expect(installGitHooks(fx.repo).written).toContain('.git/hooks/pre-merge-commit');
    fx.git('checkout', '-qb', 'upstream');
    completeValidation(fx, `${updateSubject}\n\n${ticketTrailer}\n`);
    const extraSubject = 'Edit extra';
    const extra = variant === 'unauthorized incoming edit'
      ? commitFile(fx, 'src/extra.ts', 'export const extra = true;\n', extraSubject)
      : undefined;
    fx.git('checkout', '-q', 'main');
    commitFile(fx, 'README.md', 'Local documentation\n', 'Update local documentation');
    fx.git('pull', '--no-rebase', '--no-ff', '--no-commit', '.', 'upstream');
    const pullSubject = 'Merge upstream';
    const notes = 'Notes: sync upstream';
    const mapping = variant === 'mapping on the pull';
    const message = `${pullSubject}\n\n${mapping ? mappingLine : notes}\n`;
    writeFileSync(join(fx.repo, fx.git('rev-parse', '--git-path', 'MERGE_MSG')), message);

    const pending = await fx.spec('', 'hook', 'git', 'pre-merge-commit');
    if (mapping) {
      expect.soft(pending, 'pending pull').toMatchObject({ code: 1, stdout: '' });
      expectTrailerRefusal(pending.stderr, mappingLine, 'unknown trailer');
    } else {
      expect.soft(pending, 'pending pull').toEqual(extra === undefined
        ? { code: 0, stdout: '', stderr: '' }
        : { code: 1, stdout: '', stderr: `spec refused this base-branch pull merge: ${missingTrailer}.\n` });
    }

    fx.git('commit', '--cleanup=verbatim', '-qm', message);
    const pull = fx.git('rev-parse', 'HEAD');
    const verify = () => fx.spec('', 'verify-history', '--base', 'main', '--since', fx.baseline);
    const direct = await verify();
    fx.git('checkout', '-qB', 'main', fx.baseline);
    commitFile(fx, 'LICENSE', 'Local license\n', 'Update local license');
    merge(fx, pull, 'Merge the local pull');
    const nested = await verify();

    for (const [layout, out] of [['committed pull', direct], ['nested pull', nested]] as const) {
      if (mapping) {
        expectTrailerRefusal(offenderLine(out, pull, pullSubject), mappingLine, 'unknown trailer');
      } else if (extra !== undefined) {
        expect.soft(offenderLine(out, extra, extraSubject), layout).toContain(missingTrailer);
        expect.soft(out.stdout, layout).not.toContain(notes);
      } else {
        expectClean(out, layout);
      }
    }
  }, 120_000,
);

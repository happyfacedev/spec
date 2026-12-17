import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitFixture } from '../helpers';

const sidePath = 'src/history-side.ts';
const sideSubject = 'unaudited side change';
const directPath = 'src/history-direct.ts';
const directSubject = 'unaudited direct change';
const missingTrailer = 'missing Spec-Ticket or Spec-Bypass trailer';

function historyFixture(ticket?: string) {
  const fx = gitFixture('spec-ins022-history', {
    setup: (dir) => {
      const config = {
        formatVersion: 3,
        testCommand: 'npm test',
        baseBranch: 'main',
        codeGlobs: ['src/**'],
        enforceSince: 'history-baseline',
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

function commitFile(fx: HistoryFixture, path: string, text: string, subject: string) {
  writeFileSync(join(fx.repo, path), text);
  fx.git('add', '--', path);
  fx.git('commit', '-qm', subject);
  return fx.git('rev-parse', 'HEAD');
}

function merge(fx: HistoryFixture, branch: string, message: string) {
  fx.git('checkout', '-q', 'main');
  fx.git('merge', '--no-ff', '-qm', message, branch);
  return fx.git('rev-parse', 'HEAD');
}

const short = (sha: string) => sha.slice(0, 12);

it('INS-023/S4 History violations have a text and JSON form', async () => {
  const fx = historyFixture('TASK-900');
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

it('INS-022/S1 An offending side commit names the base merge that introduced it', async () => {
  const fx = historyFixture('TASK-900');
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
  const firstMerge = merge(fx, 'ticket/TASK-900', 'Merge ticket/TASK-901: feature\n\nSpec-Ticket: TASK-900');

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
  expect(json.offenders).toEqual(expect.arrayContaining(offenders));
  const lines = out.stdout.split('\n');
  expect.soft(lines).toContain(`- ${short(side)} ${sideSubject} (merged by ${short(firstMerge)}, TASK-900): ${sideReason} (${sidePath})`);
  expect.soft(lines).toContain(`- ${short(direct)} ${directSubject}: ${missingTrailer} (${directPath})`);
}, 120_000);

it('INS-022/S2 A base merge can supply its ticket label in its subject', async () => {
  const fx = historyFixture();
  fx.git('checkout', '-qb', 'feature');
  const side = commitFile(fx, sidePath, 'export const side = true;\n', sideSubject);
  const merged = merge(fx, 'feature', 'Merge ticket/TASK-900: feature');

  const out = await fx.spec('', 'verify-history');

  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(out.stdout).toContain(`\n- ${short(side)} ${sideSubject} (merged by ${short(merged)}, TASK-900):`);
}, 120_000);

it('INS-022/S3 A merge SHA is shown even without a ticket label', async () => {
  const fx = historyFixture();
  fx.git('checkout', '-qb', 'feature');
  const side = commitFile(fx, sidePath, 'export const side = true;\n', sideSubject);
  const merged = merge(fx, 'feature', 'Merge feature branch');

  const out = await fx.spec('', 'verify-history');

  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(out.stdout).toContain(`\n- ${short(side)} ${sideSubject} (merged by ${short(merged)}):`);
}, 120_000);

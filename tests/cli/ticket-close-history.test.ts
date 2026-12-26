import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  BY, commit, decisionPath, decisionText, expectHistoryClean, fixture, git, head, put, ticketPath, ticketText,
  type CloseFixture,
} from './ticket-close-fixture';

const ID = 'PROP-212';
const PATH = ticketPath(ID);
const ADR = 'ADR-042';
const decision = { [decisionPath(ADR)]: decisionText(ADR) };
const open = ticketText(ID);
const resolved = (reason: string) => open.replace('status: open', `status: absorbed\nresolved_by: ${reason}`);
const closeMessage = (reason: string) => `${ID}: close as resolved by ${reason}\n\nSpec-Close: ${ID}`;
const message = closeMessage(ADR);

async function expectOffender(fx: CloseFixture, since: string, close: string, detail: string) {
  const out = await fx.spec('verify-history', '--since', since, '--format', 'json');
  expect.soft(out.code, detail).toBe(1);
  const result = JSON.parse(out.stdout) as { offenders: { commit: string }[] };
  expect.soft(result.offenders.some(({ commit: id }) => id.length >= 4 && close.startsWith(id)), detail).toBe(true);
}

it('INS-021/S1 A resolution trailer proves only an exact close with prior evidence', async () => {
  const valid = fixture({ id: ID, hooks: true, files: decision });
  const since = head(valid.repo);
  put(valid.repo, 'notes.txt', 'leave staged\n');
  git(valid.repo, 'add', 'notes.txt');
  const closed = await valid.close('--resolved-by', ADR);
  expect.soft(closed.code, closed.stderr.split('\n')[0]).toBe(0);
  if (closed.code === 0) {
    await expectHistoryClean(valid, since);
    expect(git(valid.repo, 'diff', '--cached', '--name-only').trim()).toBe('notes.txt');
    expect(git(valid.repo, 'diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').trim()).toBe(PATH);
  }

  for (const kind of ['merge', 'additional path', 'wrong ticket', 'final status', 'unrelated byte', 'both reasons']) {
    const fx = fixture({ id: ID, files: decision, tickets: kind === 'final status' ? { [ID]: ticketText(ID, 'done') } : {} });
    const parent = head(fx.repo);
    let text = resolved(ADR);
    if (kind === 'unrelated byte') text += 'Changed the body.\n';
    if (kind === 'both reasons') text = text.replace('status: absorbed', `status: absorbed\nabsorbed_into: ${BY}`);
    let close: string;
    if (kind === 'merge') {
      git(fx.repo, 'checkout', '-qb', 'second-parent');
      const side = commit(fx.repo, { 'side.txt': 'second parent\n' });
      git(fx.repo, 'checkout', '-q', 'main');
      const treeVersion = commit(fx.repo, { [PATH]: text });
      const tree = git(fx.repo, 'rev-parse', `${treeVersion}^{tree}`).trim();
      close = git(fx.repo, 'commit-tree', tree, '-p', parent, '-p', side, '-m', message).trim();
      git(fx.repo, 'reset', '--hard', close);
    } else {
      const paths = { [PATH]: text, ...(kind === 'additional path' ? { 'src/unrelated.ts': 'export const unrelated = true;\n' } : {}) };
      close = commit(fx.repo, paths, kind === 'wrong ticket' ? message.replace(`Spec-Close: ${ID}`, `Spec-Close: ${BY}`) : message);
    }
    await expectOffender(fx, parent, close, kind);
  }
}, 60_000);

it('INS-026/S5 Only the renumber commit can carry mapping trailers (resolved close commit)', async () => {
  const fx = fixture({ id: ID, files: decision });
  const since = head(fx.repo);
  commit(fx.repo, { [PATH]: resolved(ADR) }, message);
  await expectHistoryClean(fx, since);

  const mapping = 'Renumbered: ALP-001/S2 -> ALP-001/S5';
  git(fx.repo, '-c', 'core.hooksPath=/dev/null', 'commit', '--amend', '-qm', `${message}\n${mapping}`);
  const offender = `- ${head(fx.repo).slice(0, 12)} ${ID}: close as resolved by ${ADR}: `;
  const out = await fx.spec('verify-history', '--since', since);
  const row = out.stdout.split('\n').find((line) => line.startsWith(offender)) ?? '';
  expect.soft(out.code, out.stdout + out.stderr).toBe(1);
  expect.soft(row, out.stdout).toContain(mapping);
  expect.soft(row, out.stdout).toContain('unknown trailer');
});

it('INS-021/S2 A close cannot manufacture its own resolution', async () => {
  for (const kind of ['decision', 'blob', 'unreachable commit']) {
    const fx = fixture({ id: ID });
    let parent = head(fx.repo);
    let reason = ADR;
    if (kind === 'blob') reason = git(fx.repo, 'rev-parse', 'HEAD:staged.txt').trim();
    if (kind === 'unreachable commit') {
      git(fx.repo, 'checkout', '-qb', 'later');
      reason = commit(fx.repo, { 'resolution.txt': 'later work\n' });
      git(fx.repo, 'checkout', '-q', 'main');
    }
    const close = commit(fx.repo, { [PATH]: resolved(reason) }, closeMessage(reason));
    if (kind === 'decision') commit(fx.repo, decision, 'Add the decision afterwards');
    if (kind === 'unreachable commit') git(fx.repo, 'merge', '--no-ff', '-qm', 'Merge the resolution afterwards', 'later');
    await expectOffender(fx, parent, close, kind);

    // Check an otherwise identical transition with prior evidence, so rejecting every trailer does not pass.
    git(fx.repo, 'reset', '--hard', parent);
    if (kind === 'decision') parent = commit(fx.repo, decision, 'Decide before close');
    else if (kind === 'unreachable commit') {
      git(fx.repo, 'merge', '--ff-only', '-q', 'later');
      parent = reason;
    } else reason = parent;
    commit(fx.repo, { [PATH]: resolved(reason) }, closeMessage(reason));
    const valid = await fx.spec('verify-history', '--since', parent);
    expect.soft(valid.code, `prior evidence: ${kind}: ${valid.stdout}${valid.stderr}`).toBe(0);
    expect.soft(valid.stdout, kind).toMatch(/^history clean/);
  }

  const forged = fixture({ id: ID, files: decision });
  const parent = head(forged.repo);
  const close = commit(forged.repo, { [PATH]: resolved(ADR) }, `${ID}: close as resolved by ${ADR}\n\nSpec-Ticket: ${ID}`);
  await expectOffender(forged, parent, close, 'a one-ticket Spec-Ticket commit cannot stand in for Spec-Close');

  const selfCited = fixture({ id: ID });
  const before = head(selfCited.repo);
  const absorbed = open.replace('status: open', `status: absorbed\nabsorbed_into: ${BY}`);
  const retirement = commit(selfCited.repo, { [PATH]: absorbed }, `${BY}: close ${ID} as superseded\n\nSpec-Ticket: ${ID}`);
  await expectOffender(selfCited, before, retirement, 'Spec-Ticket must cite the superseding ticket, not the ticket it retires');
}, 60_000);

it('INS-021/S3 An exact superseded close may clear a stage on the base copy', async () => {
  const id = 'PROP-073';
  for (const kind of ['exact', 'stage left set', 'comment removed', 'already final']) {
    const before = ticketText(id, kind === 'already final' ? 'done' : 'in_progress', { stage: kind === 'already final' ? 'null' : 'tester # running' });
    const fx = fixture({ id, tickets: { [id]: before } });
    const parent = head(fx.repo);
    let after = before.replace(/^status: .+$/m, `status: absorbed\nabsorbed_into: ${BY}`);
    if (kind !== 'stage left set') after = after.replace('tester # running', kind === 'comment removed' ? 'null' : 'null # running');
    const close = commit(fx.repo, { [fx.path()]: after }, `${BY}: close ${id} as superseded\n\nSpec-Ticket: ${BY}`);
    if (kind === 'exact') {
      const out = await fx.spec('verify-history', '--since', parent);
      expect.soft(out.code, out.stdout + out.stderr).toBe(0);
      expect.soft(out.stdout).toMatch(/^history clean/);
    } else await expectOffender(fx, parent, close, kind);
  }
}, 60_000);

it('INS-015/S9 Spec-originated base commits use a one-time project marker for a resolved close', async () => {
  const fx = fixture({ id: ID, files: decision, hooks: true });
  const unrelated = ticketPath(BY);
  put(fx.repo, unrelated, fx.ticket(BY) + 'Unrelated staged work.\n');
  git(fx.repo, 'add', unrelated);
  const out = await fx.close('--resolved-by', ADR);
  expect(out.code, out.stderr.split('\n')[0]).toBe(0);
  expect(existsSync(join(fx.repo, '.git/spec/commit-token'))).toBe(false);
  expect(git(fx.repo, 'diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').trim()).toBe(PATH);
  expect(git(fx.repo, 'diff', '--cached', '--name-only').trim()).toBe(unrelated);
  expect(git(fx.repo, 'log', '-1', '--format=%B').split('\n').filter((line) => line.startsWith('Spec-'))).toEqual(['Spec-Close: PROP-212']);
}, 60_000);

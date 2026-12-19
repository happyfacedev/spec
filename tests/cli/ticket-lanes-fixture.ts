// PIP-021 (light lanes) with PIP-001/S34, PIP-012/S30 and PIP-020/S7 (PROP-092), through the CLI in real
// git copies of chat-mini. Tickets are written in the setup, with their earlier stages seeded as YAML;
// the test command copies a report this file writes, so a run's results are the file's to decide.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect } from 'vitest';
import { gitFixture, loadFixture, report, tempDir, validSpecWriterChecklist } from '../helpers';

export type Fx = ReturnType<typeof gitFixture>;
export type Built = Fx & { reportFile: string; failFlag: string; calls: string };
const made: Fx[] = [];
const scratch = tempDir('spec-lanes-');
afterAll(() => {
  for (const fx of made) fx.cleanup();
  rmSync(scratch, { recursive: true, force: true });
});

/** The name of every test a run of chat-mini holds: one per scenario. */
const ALL_TESTS = loadFixture().spec.features.flatMap((f) => f.scenarios.map((s) => `${s.id} ${s.title}`));
/** A vitest JSON report: every scenario's test passes, except the scenarios in `failing`, and none for those in `omit`. */
export const results = (o: { failing?: string[]; omit?: string[] } = {}): string => {
  const has = (list: string[] | undefined, title: string) => (list ?? []).some((id) => title.startsWith(`${id} `));
  const rows = ALL_TESTS.filter((title) => !has(o.omit, title)).map((title) =>
    has(o.failing, title) ? { title, status: 'failed', failureMessages: ['AssertionError: expected 1 to be 2'] } : { title, status: 'passed' },
  );
  return JSON.stringify({ testResults: [{ assertionResults: rows }] });
};

const AT = '2026-10-28T10:00:00.000Z';
/** One history record as YAML; `extra` is added after assumed, as `, lane: docs`. */
export const rec = (role: string, o: { extra?: string; result?: string; verdict?: string } = {}): string =>
  `  - { at: "${AT}", role: ${role}, result: ${o.result ?? 'done'}, summary: x, verdict: ${o.verdict ?? (role === 'spec-review' ? 'approve' : 'null')}, assumed: []${o.extra ?? ''} }`;
const FINDING = (flag: 'tests' | 'spec' | null) => `{ cites: [PRV-002/S1], text: "a finding", class: C9${flag === null ? '' : `, ${flag}: true`} }`;
/** A reviewer record asking for changes, with one finding marked `flag`; `lane` is the lane it records. */
export const changes = (flag: 'tests' | 'spec' | null, lane: 'full' | null): string =>
  rec('reviewer', { verdict: 'changes', extra: `${lane === null ? '' : `, lane: ${lane}`}, findings: [${FINDING(flag)}]` });

/** A proposal file touching PRV-002, with the given lane line (none when null) and history lines. */
export const proposal = (id: string, lane: string | null, history: readonly string[] = []): string => {
  const laneLine = lane === null ? '' : `lane: ${lane}\n`;
  const historyBlock = history.length === 0 ? 'history: []' : `history:\n${history.join('\n')}`;
  return `---\nid: ${id}\ntype: proposal\ntitle: A lane proposal\nstatus: open\nstage: null\n${laneLine}touches: [PRV-002]\nviolates: []\nchanged: []\nquestions: []\n${historyBlock}\n---\nA proposal for the lane tests.\n`;
};

let counter = 0;
/** A chat-mini copy holding `tickets`, whose test command copies this file's report and fails while `failFlag` exists. */
export function build(prefix: string, tickets: Record<string, string>, o: { checkCommands?: string[]; flakyOnce?: boolean; flakyRerun?: boolean } = {}): Built {
  const n = counter++;
  const reportFile = join(scratch, `report-${n}.json`);
  const failFlag = join(scratch, `fail-${n}.flag`);
  const calls = join(scratch, `calls-${n}`);
  const failedReport = join(scratch, `failed-${n}.json`);
  if (o.flakyOnce) writeFileSync(failedReport, results({ failing: ['PRV-002/S1'] }));
  writeFileSync(reportFile, results());
  const fx = gitFixture(prefix, {
    setup: (dir) => {
      const config = join(dir, 'spec/config.json');
      const cfg = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
      cfg.testCommand = o.flakyOnce
        ? `printf x >> '${calls}'; if [ -f '${failFlag}' ]; then rm '${failFlag}'; cp '${failedReport}' "{report}"; exit 1; fi; cp '${reportFile}' "{report}"`
        : `cp '${reportFile}' "{report}" && [ ! -f '${failFlag}' ]`;
      if (o.flakyRerun !== undefined) cfg.flakyRerun = o.flakyRerun;
      if (o.checkCommands) cfg.checkCommands = o.checkCommands;
      writeFileSync(config, `${JSON.stringify(cfg, null, 2)}\n`);
      for (const [id, text] of Object.entries(tickets)) writeFileSync(join(dir, 'tickets', `${id}.md`), text);
    },
  });
  made.push(fx);
  return Object.assign(fx, { reportFile, failFlag, calls });
}

interface Advanced {
  ticket: string;
  next: string | null;
  status: string;
  problems: string[];
}
export const start = async (fx: Fx, id: string, role: string) => {
  const out = await fx.spec('', 'ticket', 'start', id, role);
  expect(out.code, out.stderr).toBe(0);
};
export const advance = async (fx: Fx, id: string, message: string): Promise<Advanced> => {
  const out = await fx.spec(message, 'ticket', 'advance', id, '--format', 'json');
  expect(out.code, out.stderr).toBe(0);
  return JSON.parse(out.stdout) as Advanced;
};
export const records = (fx: Fx, id: string) => (fx.ticket(id)?.history ?? []) as unknown as Record<string, unknown>[];
export const lanesOf = (fx: Fx, id: string) => records(fx, id).map((r) => r.lane);

export const swReport = (id: string) => report(`role: spec-writer\nticket: ${id}\nresult: done\nsummary: Aligned the scenarios\n${validSpecWriterChecklist()}`);
export const approval = (id: string, extra = '') => report(`role: spec-review\nticket: ${id}\nresult: done\nsummary: The delta covers its cases\nverdict: approve${extra}`);
export const reviewerApproval = (id: string) => report(`role: reviewer\nticket: ${id}\nresult: done\nsummary: The change matches its scenarios\nverdict: approve`);
export const testerReport = (id: string) => report(`role: tester\nticket: ${id}\nresult: done\nsummary: Stronger tests for the fallback`);
export const implementation = (id: string) => report(`role: implementer\nticket: ${id}\nresult: done\nsummary: Finish the fallback`);

/** The stage every ready ticket runs next, as `spec queue` reads the tickets of this tree. */
export async function nextOf(fx: Fx, ids: readonly string[]): Promise<Record<string, string | null>> {
  const out = await fx.spec('', 'queue', '--format', 'json');
  const queue = JSON.parse(out.stdout) as { ready: { id: string; stage: string | null }[] };
  return Object.fromEntries(ids.map((id) => [id, queue.ready.find((e) => e.id === id)?.stage ?? null]));
}

/** The next stage of tickets seeded with a lane and a history: one fixture, one queue. */
export async function ordersOf(prefix: string, seeded: Record<string, { lane: string | null; history: readonly string[] }>): Promise<Record<string, string | null>> {
  const fx = build(prefix, Object.fromEntries(Object.entries(seeded).map(([id, s]) => [id, proposal(id, s.lane, s.history)])));
  return nextOf(fx, Object.keys(seeded));
}

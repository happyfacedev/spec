// TKT-001/S35, S36 (PROP-312): a task may name spec's own machinery in touches instead of units.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { gitFixture } from '../helpers';

type Fx = ReturnType<typeof gitFixture>;
const fixtures: Fx[] = [];
afterAll(() => { for (const fx of fixtures) fx.cleanup(); });

/** A ticket file of chat-mini. `touches` is written as YAML flow JSON, so every entry keeps its spelling. */
function ticket(id: string, type: 'proposal' | 'bug' | 'task', touches: string[], violates: string[] = []) {
  return [
    '---', `id: ${id}`, `type: ${type}`, 'title: Tidy the setup', 'status: open', 'stage: null',
    `touches: ${JSON.stringify(touches)}`, `violates: ${JSON.stringify(violates)}`,
    'changed: []', 'questions: []', 'history: []', '---', 'Tidy the setup.', '',
  ].join('\n');
}

function repo(prefix: string, tickets: Record<string, string>): Fx {
  const fx = gitFixture(prefix, {
    setup(dir) {
      for (const [id, text] of Object.entries(tickets)) writeFileSync(join(dir, 'tickets', `${id}.md`), text);
    },
  });
  fixtures.push(fx);
  return fx;
}

type Blocker = { kind: string; id: string; text: string };
const blockers = async (fx: Fx, id: string) => {
  const out = await fx.spec('', 'gate', id, '--format', 'json');
  return (JSON.parse(out.stdout) as { blockers: Blocker[] }).blockers;
};

const MACHINERY = ['spec/config.json', '.spec/bin', 'AGENTS.md', 'spec/roles/tester.md', '.claude/skills/lint-rules'];

describe('TKT-001 machinery in touches', () => {
  it('TKT-001/S35 A task that names machinery is a ready ticket', async () => {
    const fx = repo('tkt001-s35', { 'TASK-939': ticket('TASK-939', 'task', ['PRV-001']) });
    const input = { type: 'task', title: 'Upgrade the shared setup', touches: MACHINERY, body: 'Upgrade the shared setup.' };
    const filed = await fx.spec(JSON.stringify(input), 'ticket', 'new', '--format', 'json');
    expect(filed.code, filed.stdout + filed.stderr).toBe(0);
    expect(JSON.parse(filed.stdout)).toMatchObject({ ticket: 'TASK-940' });

    const gate = await fx.spec('', 'gate', 'TASK-940');
    const impact = await fx.spec('', 'impact', 'TASK-940');
    const lint = await fx.spec('', 'lint', '--format', 'json');

    expect(fx.ticket('TASK-940')?.touches).toEqual(MACHINERY);
    expect(gate.stdout.split('\n')[0]).toBe('TASK-940: ready');
    expect(impact.code, impact.stdout + impact.stderr).toBe(0);
    expect(impact.stdout).not.toMatch(/^Unresolved/m);
    const findings = (JSON.parse(lint.stdout) as { findings: { file: string }[] }).findings;
    expect(findings.filter((finding) => finding.file === 'tickets/TASK-940.md')).toEqual([]);
  }, 60_000);

  it('TKT-001/S36 Machinery is refused outside a task of its own, and so is any other path', async () => {
    const refused = ['src/app.ts', '.spec/bypasses.jsonl', 'spec/core/invariants.md', 'Spec/config.json', './AGENTS.md', 'spec/roles/../core/invariants.md'];
    const malformed = refused.map((entry, index) => ({ id: `TASK-${942 + index}`, entry }));
    const fx = repo('tkt001-s36', {
      'PROP-941': ticket('PROP-941', 'proposal', ['PRV-001', 'spec/config.json']),
      'BUG-941': ticket('BUG-941', 'bug', ['spec/config.json'], ['PRV-002/S3']),
      'TASK-941': ticket('TASK-941', 'task', ['PRV-001', 'spec/config.json']),
      // The first entry is machinery, so only the second is at fault.
      ...Object.fromEntries(malformed.map(({ id, entry }) => [id, ticket(id, 'task', ['AGENTS.md', entry])])),
    });
    const text = 'only a task that touches no unit may name machinery: file a task whose touches names only spec/config.json';
    for (const id of ['PROP-941', 'BUG-941', 'TASK-941']) {
      expect.soft(await blockers(fx, id), id).toContainEqual({ kind: 'schema', id, text });
    }
    for (const { id, entry } of malformed) {
      const atEntries = (await blockers(fx, id)).filter((blocker) => blocker.kind === 'schema' && blocker.text.startsWith('touches['));
      expect.soft(atEntries, entry).toHaveLength(1);
      expect.soft(atEntries[0]?.id, entry).toBe(id);
      expect.soft(atEntries[0]?.text.startsWith('touches[1]:'), entry).toBe(true);
      expect.soft(atEntries[0]?.text, entry).toContain(entry);
      expect.soft(atEntries[0]?.text.endsWith('is not a valid unit ID: write it like a feature, scenario, rule, contract, invariant, decision or screen ID'), entry).toBe(true);
    }
  }, 120_000);
});

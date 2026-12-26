// CLI wiring through run(): exit codes, input safety, formats.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { USAGE } from '../../src/cli/args';
import { run } from '../../src/cli/run';
import type { ShownUnit } from '../../src/core/show';
import { FIXTURE_SPEC, fixtureFile, gitFixture, tempDir } from '../helpers';
import { backlinks } from './citation-fixture';

const spec = (...argv: string[]) => run({ argv: [...argv, '--root', FIXTURE_SPEC], env: {}, cwd: process.cwd(), scriptPath: undefined });
const showJson = async (id: string) => JSON.parse((await spec('show', id, '--format', 'json')).stdout) as ShownUnit & { spec: string };
const SET_KEYS = 'modules/settings/features/SET-002-manage-api-keys.md';
const BACKLINKS = '## Backlinks (generated)';

describe('spec CLI', () => {
  it('CLI-004/S2 Run from source, the version is 0.0.0-dev', async () => {
    const out = await run({ argv: ['--version'], env: {}, cwd: process.cwd(), scriptPath: undefined });
    expect(out.code).toBe(0);
    expect(out.stdout).toBe('spec 0.0.0-dev\n');
  });

  it('CLI-004/S3 -v is the same as --version', async () => {
    const cwd = tempDir('spec-version-no-root-');
    const out = await run({ argv: ['-v'], env: {}, cwd, scriptPath: undefined });
    expect(out.stdout).toBe('spec 0.0.0-dev\n');
    expect(out.code).toBe(0);
  });

  it('CLI-004/S4 --version needs no spec root', async () => {
    const cwd = tempDir('spec-version-no-root-');
    const out = await run({ argv: ['--version'], env: {}, cwd, scriptPath: undefined });
    expect(out.code).toBe(0);
    expect(out.stderr).toBe('');
  });

  it('CLI-004/S5 --version wins over a command', async () => {
    const out = await spec('lint', '--version');
    expect(out.stdout).toBe('spec 0.0.0-dev\n');
    expect(out.stderr).toBe('');
  });

  it('CLI-004/S6 --version wins over --help', async () => {
    const cwd = tempDir('spec-version-no-root-');
    const out = await run({ argv: ['--help', '--version'], env: {}, cwd, scriptPath: undefined });
    expect(out.stdout).toBe('spec 0.0.0-dev\n');
  });

  it('CLI-004/S7 --version wins over a malformed command line', async () => {
    const cwd = tempDir('spec-version-no-root-');
    const out = await run({ argv: ['--version', '--bogus'], env: {}, cwd, scriptPath: undefined });
    expect(out.stdout).toBe('spec 0.0.0-dev\n');
    expect(out.code).toBe(0);
  });

  it('lint exits 0 on the clean fixture, and json carries the spec version', async () => {
    const out = await spec('lint', '--format', 'json');
    expect(out.code).toBe(0);
    const parsed = JSON.parse(out.stdout) as { spec: string; findings: unknown[] };
    expect(parsed.spec).toMatch(/^spec@[0-9a-f]{8}$/);
  });

  it('lint --files limits per-file rules to those files', async () => {
    const out = await spec('lint', '--format', 'json', '--files', join(FIXTURE_SPEC, 'core/glossary.md'));
    const parsed = JSON.parse(out.stdout) as { findings: { rule: string }[] };
    // The BUG-302 warning is per-file (L020) and its file was not named.
    expect(parsed.findings).toEqual([]);
  });

  it('GRF-005/S1 A contract, with what uses and cites it', async () => {
    const decision = 'decisions/ADR-002-fallback-opt-in.md';
    const fx = gitFixture('spec-show-citation', {
      setup: (dir) => {
        writeFileSync(join(dir, 'spec', decision), fixtureFile(decision).replace('\n## Alternatives', 'Explains: providers.RateLimited.\n\n## Alternatives'));
      },
    });
    const file = 'modules/providers/contracts.md';
    const section = fixtureFile(file).split(/^### /m).find((text) => text.startsWith('providers.RateLimited\n'));
    const decisionLine = '- ADR-002 — Fallback is opt-in per workspace';

    const out = await fx.spec('', 'show', 'providers.RateLimited');
    expect(out.code, out.stderr).toBe(0);
    expect.soft(out.stdout.trimEnd()).toBe([
      `${file}:40`, '',
      `### ${section?.trimEnd()}`, '',
      '## Backlinks (generated)',
      'Used by:',
      '- PRV-001 emits — Stream a reply from the active provider',
      '- PRV-002 consumes — Fall back when a provider rate-limits',
      'Cited by:',
      decisionLine,
      '- PRV-001/S2 — Provider rate-limits',
      '- PRV-002/S1 — Fallback enabled',
      '- PRV-002/S2 — Fallback disabled',
      '- PRV-002/S3 — Fallback provider also rate-limits',
      '- PRV-002/S4 — Fallback provider not enabled',
    ].join('\n'));

    const member = await fx.spec('', 'show', 'providers.RateLimited.retryAfterMs');
    expect(member.code, member.stderr).toBe(0);
    expect(backlinks(member.stdout, 'Cited by')).toContain(decisionLine);
  });

  it('GRF-005/S2 A member shows the links to its whole contract', async () => {
    const { stdout } = await spec('show', 'providers.RateLimited.retryAfterMs');
    expect(stdout.startsWith('modules/providers/contracts.md:47\n\n#### providers.RateLimited.retryAfterMs\n')).toBe(true);
    expect(backlinks(stdout, 'Used by')).toContain('- PRV-001 emits providers.RateLimited — Stream a reply from the active provider');
  });

  it('GRF-005/S3 A contract shows the links to its members', async () => {
    const { stdout } = await spec('show', 'conversation.Message');
    const usedBy = backlinks(stdout, 'Used by');
    expect(usedBy).toEqual(expect.arrayContaining([
      '- CNV-002 writes conversation.Message.content — Stop a reply mid-stream',
      '- CNV-002 writes conversation.Message.meta — Stop a reply mid-stream',
      '- CNV-003 reads — Export a conversation to Markdown',
    ]));
    expect(usedBy).toEqual(usedBy.toSorted());
  });

  it('GRF-005/S4 A type shows the members typed by it', async () => {
    const { stdout } = await spec('show', 'conversation.DeliveryMeta');
    expect(backlinks(stdout, 'Used by')).toEqual(['- conversation.Message.meta uses — Delivery details. Type: conversation.DeliveryMeta']);
  });

  it('GRF-005/S5 An invariant, with the features that hold it and what cites it', async () => {
    const { stdout } = await spec('show', 'INV-001');
    expect(backlinks(stdout, 'Used by')).toEqual([
      '- CNV-001 invariants — Send a message',
      '- PRV-002 invariants — Fall back when a provider rate-limits',
      '- SET-001 invariants — Enable providers',
    ]);
    expect(backlinks(stdout, 'Cited by')).toEqual([
      '- CNV-001/S2 — Active provider disabled',
      '- PRV-002/R1 — The fallback is used only when it is enabled in this workspace (INV-001)',
      '- PRV-002/S4 — Fallback provider not enabled',
      '- SET-001/S2 — Disable stops new messages to it',
    ]);
  });

  it('GRF-005/S6 A scenario is its heading and steps', async () => {
    const { stdout } = await spec('show', 'PRV-002/S3');
    const file = 'modules/providers/features/PRV-002-fall-back-on-rate-limit.md';
    const section = fixtureFile(file).split(/^### /m).find((text) => text.startsWith('S3: Fallback provider also rate-limits\n'));
    expect(stdout).toBe(`${file}:30\n\n### ${section?.trimEnd()}\n`);
    expect(stdout).not.toContain(BACKLINKS);
  });

  it('GRF-005/S7 A rule is its own line', async () => {
    const { stdout } = await spec('show', 'PRV-002/R1');
    const text = stdout.split('\n\n')[1];
    expect(text).toBe('- R1: The fallback is used only when it is enabled in this workspace (INV-001)');
    expect(backlinks(stdout, 'Cited by')).toEqual(['- PRV-002/S4 — Fallback provider not enabled']);
  });

  it('GRF-005/S8 A module is its whole file', async () => {
    const { stdout } = await spec('show', 'providers');
    const file = 'modules/providers/_module.md';
    expect(stdout).toBe(`${file}:1\n\n${fixtureFile(file).trimEnd()}\n`);
    expect(stdout).not.toContain(BACKLINKS);
  });

  it('GRF-005/S9 A tombstone pointer is not a backlink', async () => {
    const fx = gitFixture('spec-show-tombstone', {
      setup: (dir) => {
        const feature = fixtureFile(SET_KEYS).replace('status: active\n', 'status: deprecated\nsuperseded_by: SET-001\n');
        writeFileSync(join(dir, 'spec', SET_KEYS), feature);
      },
    });
    const out = await fx.spec('', 'show', 'SET-001');
    expect(out.code, out.stderr).toBe(0);
    expect(out.stdout).not.toContain(BACKLINKS);
  });

  it('GRF-005/S10 A glossary term, by name or alias, in any case', async () => {
    const { stdout } = await spec('show', 'MESSAGES');
    expect(stdout).toBe([
      'core/glossary.md:18', '',
      '### Message',
      'One entry in a conversation, with the same shape for every provider.',
      'Aliases: messages', '',
    ].join('\n'));
    expect(await showJson('MESSAGES')).toMatchObject({ type: 'term', id: 'Message', status: null });
  });

  it('GRF-005/S12 The unit as JSON', async () => {
    const shown = await showJson('SET-002');
    expect(Object.keys(shown)).toEqual(['spec', 'id', 'type', 'file', 'line', 'status', 'text', 'usedBy', 'citedBy']);
    expect(shown).toMatchObject({
      id: 'SET-002', type: 'feature', file: SET_KEYS, line: 1, status: 'active',
      text: fixtureFile(SET_KEYS), usedBy: [], citedBy: [],
    });
  });

  it('GRF-005/S13 A backlink as JSON', async () => {
    const shown = await showJson('providers.RateLimited.retryAfterMs');
    expect(shown.usedBy[0]).toEqual({ id: 'PRV-001', kind: 'emits providers.RateLimited', title: 'Stream a reply from the active provider' });
    expect(shown.citedBy[0]).toEqual({ id: 'PRV-001/S2', title: 'Provider rate-limits' });
  });

  it('GRF-005/S14 An unknown ID, with the closest known one', async () => {
    const out = await spec('show', 'PRV-02');
    expect(out.code).toBe(2);
    expect(out.stdout).toBe('');
    expect(out.stderr.startsWith(`Unknown PRV-02. Did you mean PRV-002?\n\n${USAGE}`)).toBe(true);
  });

  it('GRF-005/S15 An unknown ID with nothing close', async () => {
    const out = await spec('show', 'zzzzqqq');
    expect(out.code).toBe(2);
    expect(out.stderr.startsWith('Unknown zzzzqqq.\n')).toBe(true);
    expect(out.stderr).not.toContain('Did you mean');
  });

  it('GRF-005/S16 A well-formed ID the spec does not hold', async () => {
    const out = await spec('show', 'TASK-999');
    expect(out.code).toBe(2);
    expect(out.stderr.startsWith('Unknown TASK-999.')).toBe(true);
  });

  it('GRF-005/S17 Shell text is never run', async () => {
    const out = await spec('show', "x'; touch /tmp/pwned; '");
    expect(out.code).toBe(2);
    expect(out.stderr.startsWith("Unknown x'; touch /tmp/pwned; '.\n")).toBe(true);
    expect(existsSync('/tmp/pwned')).toBe(false);
  });

  it('GRF-005/S18 No ID', async () => {
    const out = await spec('show');
    expect(out.code).toBe(2);
    expect(out.stdout).toBe('');
    // Captured from main's `spec show` stderr; help on stdout has a separate contract.
    expect(out.stderr).toBe(`usage: spec show <ID>

usage: spec <command> [options]

commands:
  detect [--format json]             inspect the current repository (no spec needed)
  init <repo> --name <project> [--stack <stack>] [--accept-edits]  install spec into a repo
  config set <key> <value> [--local] [--force] update project config without reformatting it
  init <repo> --update-roles [--yes]  diff the installed role prompts against this version's
  upgrade [<repo>] [--from <dir>] [--force]  update the project's pinned .spec/bin CLI
  build                               write index.md and _generated/graph.json
  lint [--files <paths>] [--ci] [--base <ref>]  validate the spec and every ticket
  show <ID>                           one unit as stored, plus its backlinks
  find <words>                        search IDs, titles and glossary terms
  impact <ID|TICKET> [--depth n]      reach of a change
  reserve <scope>                     reserve a spec ID for this ticket branch
  split <feature> <scenario or rule IDs...> --into <new feature title>  split scenarios and rules into a new feature
  gate <TICKET>                       ready check for one ticket
  brief <role> [<ID>] [--base <ref>]  the brief for one role and one ticket or unit
  check-report <role> <TICKET> [--report-file <path>] [--fresh] validate a finished stage (report on stdin or in the file; --fresh runs the tests again)
  test [<scenario ID|TICKET>...]      run the project's tests; one line per test
  queue                               tickets grouped as ready, waiting, blocked, in progress
  plan [<TICKET>...]                  which tickets can run in parallel now, and what waits for what
  stats [<TICKET>...] [--since <date>] stages against the minimum, blocks, reopens, refusals, answers, review rounds, finding classes and time per ticket; stages, time and cost per role
  next [<TICKET>] [--start|--restart] [--summary] [--harness <name>] prepare, list or restart a stage for the main session to delegate
  ticket new [<file.json>] [--dry-run] create a ticket with the next free ID (JSON from the file or stdin), and gate it
  ticket start <TICKET> <role>        begin a stage
  ticket advance <TICKET> [--report-file <path>|--report -] record a stage
  ticket answer <TICKET> <Q> <text>   answer one of a ticket's questions
  ticket combine <INTO> <FROM>...     fold open tickets into one; each FROM keeps its file, marked absorbed
  ticket close <TICKET> (--superseded-by <ID> | --resolved-by <ADR-ID | commit>) retire a ticket without deleting work
  worktree add|remove <TICKET>        a ticket's own git worktree; worktree list
  merge <TICKET>...                   merge done tickets when the merged result passes
  merge --status                     show the running merge, if any
  land <TICKET> [<TICKET>...]         gate and publish a batch under an approved bypass
  bypass "<reason>" | --approve | --status | --cancel open, approve, inspect or cancel a one-commit bypass
  verify-history [--since <ref>] [--base <ref>] check first-parent base history trailers
  gaps [--no-tests]                   drafts, open questions, modules without features, contracts no feature uses, scenarios without a test, tests for no scenario and code pointers not found: what /spec-init asks about
  confirm <ID>...                     a drafted unit, checked by a person, becomes ordinary spec
  hook <harness> <event>              harness adapter entry
  hook git <pre-commit|pre-merge-commit|commit-msg> Git hook entry point

options:
  --stack <name>       init defaults: flutter, dart, node, python, go, rust, other
  --accept-edits       init: set personal .claude/settings.local.json permissions.defaultMode to acceptEdits
  --local              config set: save the delegation model in ignored config.local.json
  --force              config set: allow an unknown harness; upgrade: allow downgrades
  --root <dir>         spec root (else SPEC_ROOT, launcher location, or nearest spec/config.json)
  --tickets <dir>      ticket store (else config.json tickets.dir)
  --format text|json   output format (default text)
  --harness <name>     delegation model key (else detected from the session)
  --start              start every ticket listed by spec next
  --summary            list safe work without task or brief text
  --restart            restart a stage when the session confirms no subagent is still running
  --report-file <path> ticket advance, check-report: read a subagent final message from a file
  --report -           ticket advance: read a subagent final message from stdin
  --superseded-by <ID> ticket close: the ticket whose work made it redundant
  --resolved-by <ADR-ID | commit> ticket close: the base-branch decision or commit that resolved it
  -h, --help           print the usage
  -v, --version        print the version
`);
  });

  it('GRF-005/S19 More than one word', async () => {
    const out = await spec('show', 'rate', 'limit');
    expect(out.code).toBe(2);
    expect(out.stderr.startsWith('usage: spec show <ID>')).toBe(true);
  });

  it('find ranks exact IDs first', async () => {
    const out = await spec('find', 'PRV-002');
    expect(out.stdout.split('\n')[0]).toMatch(/^PRV-002 {2}feature/);
  });

  it('impact prints rings for a unit and for a ticket', async () => {
    const unit = await spec('impact', 'UI-001');
    expect(unit.code).toBe(0);
    expect(unit.stdout).toContain('- PRV-002 Fall back when a provider rate-limits');
    const ticket = JSON.parse((await spec('impact', 'TASK-102', '--format', 'json')).stdout) as { changed: string[] };
    expect(ticket.changed).toEqual(['CNV-002', 'PRV-002']);
  });

  it('impact refuses modules, unknown IDs and bad depths', async () => {
    expect((await spec('impact', 'providers')).stderr).toMatch(/^impact takes a feature/);
    expect((await spec('impact', 'PRV-009')).stderr).toMatch(/^Unknown PRV-009\. Did you mean PRV-00\d\?/);
    expect((await spec('impact', 'TASK-999')).code).toBe(2);
    expect((await spec('impact', 'PRV-001', '--depth', '0')).code).toBe(2);
  });

  it('brief always exits 0, even before it exists or with bad options', async () => {
    expect((await spec('brief', 'implementer', 'TASK-101')).code).toBe(0);
    expect((await spec('brief', '--depth', 'x')).code).toBe(0);
  });

  it('usage errors exit 2', async () => {
    expect((await spec('nope')).code).toBe(2);
    expect((await spec('lint', '--format', 'xml')).code).toBe(2);
  });
});

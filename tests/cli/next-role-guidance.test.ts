import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { FIXTURE, REPO, tempDir } from '../helpers';
import {
  PROP, TASK, commit, config, delegate, fixture, g, gitAt, historyEntry, liveBrief,
  next, pinnedLayout, read, replace, shell, taskBrief, ticketPath, tree, wait, write,
} from './next-waits-fixture';

const roles = ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer'] as const;
type Role = typeof roles[number];
const codeGlobs = ['src/**', 'models/run.ts', 'roles/*.md'];
const testGlobs = ['tests/**', 'fixtures/**'];
const specGlob = 'models/**/*.invariants.ts';
const protectedPath = 'roles/protected.md';
const rebuild = 'npm run build --silent';
const configPath = 'spec/config.json';
const fallbackFeature = 'spec/modules/providers/features/PRV-002-fall-back-on-rate-limit.md';

function priorStages(dir: string, id: string, role: Role, build: boolean): void {
  const stages = id === TASK ? [] : id === PROP
    ? roles.slice(0, roles.indexOf(role)).filter((stage) => !build || stage !== 'tester')
    : role === 'implementer' ? ['tester'] : [];
  if (stages.length === 0) return;
  const history = stages.map((stage, index) => {
    const record = historyEntry(stage, `2026-10-28T10:0${index}:00.000Z`, stage === 'spec-review' ? 'approve' : 'null');
    if (build && stage === 'spec-writer') return record.replace('assumed: []', 'assumed: [], lane: build');
    return stage === 'tester' ? record.replace('verdict: null', 'verdict: null, passed: false') : record;
  });
  replace(dir, ticketPath(id), 'history: []', `history:\n${history.join('\n')}`);
}

function stageFixture(role: Role, options: {
  id?: string;
  build?: boolean;
  base?: string;
  setup?: (dir: string) => void;
  edit?: (dir: string) => void;
} = {}) {
  const { id = PROP, build = false, base = 'main', setup, edit } = options;
  const fx = fixture(`spec-next-role-${role}`, [id], (dir) => {
    pinnedLayout(dir);
    config(dir, { baseBranch: base });
    priorStages(dir, id, role, build);
    if (build) replace(dir, ticketPath(id), 'type: proposal', 'type: proposal\nlane: build');
    setup?.(dir);
  });
  if (base !== 'main') g(fx.repo, 'branch', base);
  const wt = tree(fx, id, join(tempDir('spec role worktrees-'), id));
  edit?.(wt);
  return { fx, wt, id, role };
}

type Stage = ReturnType<typeof stageFixture>;
async function prepare({ fx, wt, id, role }: Stage): Promise<string> {
  const entry = delegate(await next(fx.repo, id), id, role);
  expect(entry.worktree).toBe(wt);
  return entry.task ?? '';
}

const briefCopies = async (stage: Stage) => [
  await liveBrief(stage.wt, stage.id, stage.role),
  taskBrief(await prepare(stage)) ?? '',
];

function pathPolicy(dir: string): void {
  config(dir, {
    codeGlobs, testGlobs, specGlobs: [specGlob], protectedGlobs: [protectedPath],
    generated: { globs: ['dist/**'], command: rebuild },
    budgets: { 'brief.implementer': 300, 'brief.tester': 300, 'brief.spec-writer': 300 },
  });
}

function ticketPolicyEdit(dir: string): void {
  config(dir, { codeGlobs: [...codeGlobs, 'fixtures/**', 'ticket-only/**'], testGlobs: ['tests/**'] });
  commit(dir, 'Move the fixture glob in the ticket config', configPath);
}

function check(found: boolean, label: string): void {
  expect.soft(found, label).toBe(true);
}

function checkPaths(text: string, label: string, paths: readonly string[]): void {
  expect.soft(paths.filter((path) => !text.includes(path)), `${label} has no missing paths`).toEqual([]);
}

it('PIP-017/S26 The task lists the paths its role owns', async () => {
  const cases: { role: Role; id?: string; build?: boolean }[] = [
    { role: 'implementer' }, { role: 'implementer', id: TASK }, { role: 'implementer', build: true },
    { role: 'implementer', id: 'BUG-301' }, { role: 'tester' }, { role: 'tester', id: 'BUG-301' }, { role: 'spec-writer' },
    { role: 'spec-review' }, { role: 'reviewer' },
  ];
  for (const options of cases) {
    const stage = stageFixture(options.role, { ...options, setup: pathPolicy, edit: ticketPolicyEdit });
    const label = `${stage.id} ${stage.role}${options.build ? ' (build lane)' : ''}`;
    for (const [index, brief] of (await briefCopies(stage)).entries()) {
      const where = `${label} ${index === 0 ? 'standalone' : 'inlined'} brief`;
      check(/guidance|path rules/i.test(brief), `${where} identifies the path guidance`);
      // The review diff and spec delta may legitimately quote the ticket config.
      if (stage.role !== 'reviewer' && stage.role !== 'spec-review') {
        check(!brief.includes('ticket-only/**'), `${where} ignores the checkout's code globs`);
      }
      if (stage.role === 'implementer') {
        checkPaths(brief, where, [...codeGlobs, rebuild, protectedPath]);
        check(/(?:exclude|never|may not|must not|do not|forbid|off.limits)[^\n]*\bspec\b|\bspec\b[^\n]*(?:excluded|may not|off.limits)/i.test(brief),
          `${where} excludes spec paths`);
        check(/protect[^\n]*roles\/protected\.md|roles\/protected\.md[^\n]*protect/i.test(brief),
          `${where} excludes the protected path from the code glob`);
        if (stage.id === TASK || options.build) checkPaths(brief, where, testGlobs);
        else for (const glob of testGlobs) {
          const mentions = brief.split('\n').filter((line) => line.includes(glob));
          check(mentions.every((line) => /exclude|except|never|may not|must not|do not|tester.owned|belong to the tester/i.test(line)),
            `${where} does not give the implementer ${glob}`);
        }
      } else if (stage.role === 'tester') {
        checkPaths(brief, where, testGlobs);
        if (stage.id === PROP) {
          checkPaths(brief, where, codeGlobs);
          check(/(?:only[^\n]*\bstubs?\b|\bstubs?\b[^\n]*only)/i.test(brief) && brief.includes('SPEC-STUB'),
            `${where} limits code edits to marked stubs`);
        } else {
          for (const glob of codeGlobs) check(!brief.includes(glob), `${where} does not offer ${glob} for bug stubs`);
        }
      } else if (stage.role === 'spec-writer') {
        checkPaths(brief, where, [specGlob]);
        check(/`spec\/?`|\bspec\/(?:[\s)]|$)/i.test(brief), `${where} lists the project-relative spec root`);
      } else {
        check(/(?:only|no other|except|apart from)[^\n]*report file|report file[^\n]*(?:only|sole)/i.test(brief),
          `${where} permits edits to the report file alone`);
      }
    }
  }

  // A task that names machinery lists those paths in place of the code and test globs (PIP-005/R10).
  const machinery = stageFixture('implementer', {
    id: TASK,
    setup: (dir) => {
      pathPolicy(dir);
      replace(dir, ticketPath(TASK), /^touches: .*$/m, 'touches: [spec/config.json, .spec/bin]');
    },
    edit: ticketPolicyEdit,
  });
  for (const [index, brief] of (await briefCopies(machinery)).entries()) {
    const where = `machinery implementer ${index === 0 ? 'standalone' : 'inlined'} brief`;
    const guidance = brief.split('\n## Path guidance\n')[1]?.split('\n## ')[0] ?? '';
    check(guidance.split('\n').some((line) => /\bonly\b/i.test(line) && line.includes('spec/config.json') && line.includes('.spec/bin')),
      `${where} gives the named paths as the only editable ones`);
    for (const glob of [...codeGlobs, ...testGlobs]) check(!guidance.includes(glob), `${where} does not offer ${glob}`);
  }

  // Change the ref immediately after Git returns its old commit ID to task preparation.
  const stage = stageFixture('implementer', { id: TASK, base: 'release', setup: pathPolicy, edit: ticketPolicyEdit });
  const original = g(stage.fx.repo, 'rev-parse', 'release');
  await prepare(stage);
  config(stage.fx.repo, { codeGlobs: ['new-base/**'] });
  const movedTip = commit(stage.fx.repo, 'Prepare a later path policy', configPath);
  const child = process.getBuiltinModule('node:child_process');
  const spawn = child.spawnSync;
  let moved = false;
  const spy = vi.spyOn(child, 'spawnSync').mockImplementation((...args: Parameters<typeof spawn>) => {
    const result = spawn(...args);
    const [command, argv] = args;
    if (!moved && command === 'git' && Array.isArray(argv) && argv[0] === 'rev-parse' &&
      argv.some((arg) => arg === 'refs/heads/release^{commit}' || arg === `${original}^{commit}`) &&
      result.stdout.toString().trim() === original) {
      moved = true;
      g(stage.fx.repo, 'update-ref', 'refs/heads/release', movedTip, original);
    }
    return result;
  });
  try {
    const running = wait(await next(stage.fx.repo, stage.id), stage.id, 'running');
    const brief = taskBrief(running.task) ?? '';
    check(moved, 'the configured branch moved after its revision was resolved');
    checkPaths(brief, 'brief made during the base move', codeGlobs);
    check(!brief.includes('new-base/**'), 'the brief did not reread the moved ref');
  } finally {
    spy.mockRestore();
  }

  g(stage.fx.repo, 'branch', '-D', 'release');
  const current = wait(await next(stage.fx.repo, stage.id), stage.id, 'running');
  for (const brief of [await liveBrief(stage.wt, stage.id, stage.role), taskBrief(current.task) ?? '']) {
    check(/(?:release[^\n]*unavailable|unavailable[^\n]*release)/i.test(brief) && /path guidance/i.test(brief),
      'unavailable path guidance names the configured base');
    check(!brief.includes('ticket-only/**'), 'unavailable base guidance does not fall back to the checkout');
  }
}, 120_000);

it('PIP-017/S27 The spec-writer owns a rule\'s shared config edit', async () => {
  for (const build of [false, true]) {
    for (const role of ['spec-writer', 'tester', 'implementer'] as const) {
      if (build && role === 'tester') continue;
      const stage = stageFixture(role, {
        build,
        setup: (dir) => {
          replace(dir, ticketPath(PROP), /^touches: .*$/m, 'touches: [PRV-002]');
          config(dir, { checkCommands: [{ command: 'npm run protocols', stages: 'protocol', protocolGlobs: ['src/providers/**'] }] });
        },
        edit: (dir) => {
          replace(dir, fallbackFeature, '## Out of scope',
            '- R3: Add src/protocol/dispatch.ts to the protocol-check paths in the shared project config.\n\n## Out of scope');
          commit(dir, 'Specify an additional protocol-check path', fallbackFeature);
        },
      });
      const task = await prepare(stage);
      const assignsConfig = task.split('\n\n').some((paragraph) =>
        paragraph.includes(configPath) && paragraph.includes('spec-writer') && /own|edit|belong|responsible/i.test(paragraph));
      check(assignsConfig,
        `${role} in the ${build ? 'build' : 'full'} lane is told the spec-writer owns the spec/config.json edit`);
    }
  }
}, 120_000);

it('PIP-017/S28 Shipped prompts describe the checks each role performs', async () => {
  const prompts = new Map<Role, string>();
  for (const role of roles) {
    const stage = stageFixture(role, {
      setup: (dir) => {
        replace(dir, ticketPath(PROP), /^touches: .*$/m, 'touches: [PRV-002]');
        // The installed prompts are in the spec overlay even when proof restores the base code.
        const path = `spec/roles/${role}.md`;
        write(dir, path, read(REPO, path));
        if (role === 'tester' || role === 'implementer') {
          const local = `spec/roles/${role}.local.md`;
          write(dir, local, read(REPO, local));
        }
      },
      edit: (dir) => {
        const contracts = 'spec/modules/providers/contracts.md';
        write(dir, contracts, read(FIXTURE, contracts) + '\n### providers.FallbackRoute\nKind: operation · Status: active\n' +
          'The `chat fallback-route` command selects the provider that handles the fallback.\nOutput: providers.ProviderId\n');
        replace(dir, fallbackFeature, '- R2: One fallback per reply. No chains.',
          '- R2: Select the single fallback for a reply through providers.FallbackRoute.');
        commit(dir, 'Specify the fallback-route command and contract', contracts, fallbackFeature);
      },
    });
    const task = await prepare(stage);
    const prompt = task.split('\n## Working folder\n')[0] ?? '';
    expect(prompt, role).toContain('When a ticket commit is separately authorized, its message must carry exactly one `Spec-Ticket: <ticket ID>` trailer and no other trailers, including `Co-Authored-By`.');
    if (role === 'tester' || role === 'implementer') {
      const localInstruction = role === 'tester'
        ? 'run only the scenario tests you write or change'
        : "run only the ticket's scenario tests";
      expect.soft(prompt, `${role} local test instructions`).toContain(`${localInstruction} with \`.spec/bin/spec test <scenario ID>\`.`);
      expect.soft(task, `${role} worktree test command`).toMatch(/only through the CLI's `test` \(`\.spec\/bin\/spec --root [^`\n]+ test`\)/);
      for (const phrase of ['npx vitest', 'npm test', 'the stage check runs it once when your stage is recorded']) {
        expect.soft(task, `${role} task contains ${JSON.stringify(phrase)}`).not.toContain(phrase);
      }
    }
    prompts.set(role, prompt);
  }
  const writer = prompts.get('spec-writer');
  expect(writer).toContain('Check each pinned text and output shape for current behaviour against the pinned CLI in a fixture.');
  expect(writer).toContain('Before calling a name or path internal, search the spec for the name or final path segment and check each output format.');
  expect(writer).toContain('For each Then, identify a plausible wrong implementation that would fail it.');
  expect(writer).toContain('When removing a mechanism, search the spec for scenarios that still rely on it. When overriding a route, search for rules that still describe the old route.');
  expect(writer).toContain("Check how a new contract is traced in the project's code map");
  expect(prompts.get('tester')).toContain('For a new rule, command, role or config key, check the registry and coverage tests in your first round. Search for rule inventories, pending coverage lists and pinned usage, and update the affected tests.');
  const implementer = prompts.get('implementer');
  expect(implementer).toContain('When changing a type used by tester-owned callers, keep accepting its previous shape so those callers can compile through the hand-off.');
  expect(implementer).toContain('When your code is done and the remaining fixes belong to the tester, report blocked with each such blocker marked `tests: true`.');
  expect(implementer).toContain('Cite the affected scenario and name the wrong assertion or the file and diagnostic.');
  expect(implementer).toContain('Lint and typecheck failures qualify when every diagnostic from the failed check is in a tester-owned file');
}, 120_000);

it('PIP-017/S29 A review task includes the exact merge-base comparison command', async () => {
  for (const role of ['reviewer', 'spec-review'] as const) {
    const stage = stageFixture(role, {
      base: 'release',
      setup: (dir) => { config(dir, { budgets: { 'brief.reviewer.diff': 10, 'brief.reviewer': 300, 'brief.spec-review': 300 } }); },
    });
    await prepare(stage);
    const fork = g(stage.fx.repo, 'rev-parse', 'release');
    const src = 'src/providers/route.ts';
    const lines = 'export const originalTicketChange = true;\n'.repeat(20);
    write(stage.wt, src, lines);
    replace(stage.wt, fallbackFeature, '- R2: One fallback per reply. No chains.', '- R2: Use at most one fallback per reply.');
    const head = commit(stage.wt, 'Change the fallback on the ticket', src, fallbackFeature);
    write(stage.fx.repo, 'base-only.txt', 'first base change\n');
    const baseTip = commit(stage.fx.repo, 'Advance the configured base', 'base-only.txt');
    g(stage.fx.repo, 'update-ref', 'refs/heads/release', baseTip, fork);
    expect(g(stage.wt, 'merge-base', 'release', 'HEAD')).toBe(fork);

    const fullCommand = `${gitAt(stage.wt)} --literal-pathspecs diff --no-renames --no-ext-diff --no-textconv --no-color ${fork} ${head}`;
    const current = wait(await next(stage.fx.repo, stage.id), stage.id, 'running');
    const briefs = [await liveBrief(stage.wt, stage.id, role), taskBrief(current.task) ?? ''];
    const printed = briefs.map((brief, index) => {
      const lines = brief.split('\n').map((line) => line.trim());
      const inline = lines.flatMap((line) => [...line.matchAll(/`([^`]+)`/g)].map((match) => match[1]));
      const command = [...lines, ...inline].find((candidate) => candidate === fullCommand);
      check(command !== undefined, `${role} ${index === 0 ? 'standalone' : 'inlined'} brief includes the full comparison command`);
      check(!brief.includes('+export const originalTicketChange'), `${role} brief omits the oversized source patch`);
      return command;
    });

    write(stage.fx.repo, 'base-only.txt', 'second base change\n');
    const laterBase = commit(stage.fx.repo, 'Move the base again', 'base-only.txt');
    g(stage.fx.repo, 'update-ref', 'refs/heads/release', laterBase, baseTip);
    write(stage.wt, src, 'export const laterTicketChange = true;\n');
    commit(stage.wt, 'Move the ticket branch again', src);
    for (const command of new Set(printed)) {
      if (command === undefined) continue;
      const replay = shell(stage.fx.repo, command);
      expect(replay.status, replay.stderr).toBe(0);
      expect(replay.stdout).toContain('+export const originalTicketChange = true;');
      expect(replay.stdout).toContain('+- R2: Use at most one fallback per reply.');
      expect(replay.stdout).not.toMatch(/laterTicketChange|base-only\.txt/);
    }

    g(stage.fx.repo, 'branch', '-D', 'release');
    const unavailable = wait(await next(stage.fx.repo, stage.id), stage.id, 'running');
    for (const brief of [await liveBrief(stage.wt, stage.id, role), taskBrief(unavailable.task) ?? '']) {
      check(/(?:comparison|diff|replay)[^\n]*command[^\n]*unavailable|unavailable[^\n]*(?:comparison|diff|replay)[^\n]*command/i.test(brief),
        `${role} brief says the comparison command is unavailable`);
      check(!brief.includes('--literal-pathspecs diff --no-renames'), `${role} brief supplies no unresolved replay command`);
    }
  }
}, 120_000);

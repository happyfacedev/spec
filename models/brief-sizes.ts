// Measures where a brief's tokens go: tokens per `##` section for each role of a sample of tickets.
// Usage: npx tsx models/brief-sizes.ts <out.json> [--cache <dir>] [--src <checkout>] [--open-base <rev>] [ID ...]
// `--open-base` is the revision an open ticket's branch is compared with, `main` by default; pin it when main has been rewritten.
// `--src` runs another checkout's brief code, so a frozen copy of the code before a change gives the "before" column.
// Each ticket is measured in a detached checkout at the ticket's own tip against its fork point, as its
// reviewer sees it: a merged ticket at the second parent of its merge commit, an open one at its branch.
// The brief code run is this checkout's, so a before and an after run measure the same tickets.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const TSX = resolve(ROOT, 'node_modules/.bin/tsx');
const ROLES = ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer'] as const;
const BUDGET: Record<string, number> = { 'spec-writer': 10_000, 'spec-review': 10_000, tester: 4_000, implementer: 6_000, reviewer: 8_000 };
const SAMPLE = ['PROP-210', 'PROP-212', 'BUG-011', 'PROP-193', 'PROP-180', 'PROP-170', 'PROP-189', 'PROP-149', 'PROP-135', 'PROP-127', 'BUG-010', 'PROP-119', 'TASK-013', 'PROP-181', 'PROP-186', 'BUG-012'];

// The Git environment of a hook or bisect must not leak into the checkouts measured here.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const run = (cwd: string, cmd: string, args: string[]) => spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 1 << 28 });
const git = (...args: string[]) => run(ROOT, 'git', args).stdout.trim();

const argv = process.argv.slice(2);
const out = argv.shift() ?? 'brief-sizes.json';
const cacheAt = argv.indexOf('--cache');
const cache = cacheAt >= 0 ? argv.splice(cacheAt, 2)[1] ?? '' : resolve(ROOT, '../brief-size-checkouts');
const srcAt = argv.indexOf('--src');
const MAIN = resolve(srcAt >= 0 ? argv.splice(srcAt, 2)[1] ?? ROOT : ROOT, 'src/cli/main.ts');
const baseAt = argv.indexOf('--open-base');
const openBase = baseAt >= 0 ? argv.splice(baseAt, 2)[1] ?? 'main' : 'main';
const ids = argv.length > 0 ? argv : SAMPLE;
mkdirSync(cache, { recursive: true });

function where(id: string): { tip: string; base: string } | null {
  const merge = git('log', '--all', '--merges', '--format=%h', `--grep=^Merge ticket/${id}:`).split('\n')[0];
  if (merge) return { tip: `${merge}^2`, base: `${merge}^1` };
  const branch = git('rev-parse', '--verify', '--quiet', `refs/heads/ticket/${id}`);
  return branch ? { tip: branch, base: openBase } : null;
}

/** Tokens per `## ` section; headings inside a code fence (a ticket's body, a quoted diff) belong to the section that holds the fence. */
const sections = (text: string): Record<string, number> => {
  const chars: Record<string, number> = { total: text.length };
  let name = 'head';
  let fence = '';
  for (const line of text.split('\n')) {
    const mark = /^(`{3,})/.exec(line)?.[1];
    if (fence === '' && mark) fence = mark;
    else if (fence !== '' && mark && mark.length >= fence.length && line.trim() === mark) fence = '';
    else if (fence === '' && line.startsWith('## ')) name = line.slice(3);
    chars[name] = (chars[name] ?? 0) + line.length + 1;
  }
  return Object.fromEntries(Object.entries(chars).map(([k, v]) => [k, Math.ceil(v / 4)]));
};

const result: Record<string, Record<string, Record<string, number>>> = {};
for (const id of ids) {
  const at = where(id);
  if (!at) { console.error(`${id}: no merge commit or ticket branch`); continue; }
  const dir = resolve(cache, id);
  if (!existsSync(dir)) {
    const r = run(ROOT, 'git', ['worktree', 'add', '--detach', dir, at.tip]);
    if (r.status !== 0) { console.error(`${id}: ${r.stderr}`); continue; }
  }
  // The checkout's base branch is the revision the ticket forked from, so the delta and the diff are the ticket's own.
  const configFile = resolve(dir, 'spec/config.json');
  const config = JSON.parse(readFileSync(configFile, 'utf8')) as Record<string, unknown>;
  config['baseBranch'] = git('rev-parse', at.base);
  writeFileSync(configFile, JSON.stringify(config, null, 2));
  const type = /^(PROP|BUG|TASK)/.exec(id)?.[1];
  const byRole: Record<string, Record<string, number>> = {};
  result[id] = byRole;
  for (const role of ROLES) {
    if (role === 'spec-review' && type !== 'PROP') continue;
    const r = run(dir, TSX, [MAIN, 'brief', role, id]);
    const text = r.stdout;
    mkdirSync(`${out}.briefs`, { recursive: true });
    writeFileSync(`${out}.briefs/${id}-${role}.md`, text);
    const s = sections(text);
    // What the CLI counts toward the budget: the reviewer's inline patches and the spec review's delta are left out (PIP-013/R2).
    const inline = role === 'reviewer' ? (/\n(`{3,})diff\n([\s\S]*?)\n\1\n/.exec(text)?.[2]?.length ?? 0) : 0;
    s['counted'] = (s['total'] ?? 0) - Math.ceil(inline / 4) - (role === 'spec-review' ? (s['Spec delta'] ?? 0) : 0);
    byRole[role] = s;
    console.error(`${id} ${role} ${s['total']} (budget ${BUDGET[role]})`);
  }
}
writeFileSync(out, JSON.stringify(result, null, 1));

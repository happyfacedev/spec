// A Git operation stopped in a ticket's worktree, built deterministically for the close and advance tests
// (CLI-009/R1, CLI-009/S20, PIP-008/S21, TKT-012/S20).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect } from 'vitest';
import { tempDir } from '../helpers';
import { testGitEnv } from '../git-environment';
import { interceptGit } from './merge-candidate-fixture';

export const CONFLICT = 'conflict.txt';
export const KINDS = ['rebase --merge', 'rebase --apply', 'merge', 'cherry-pick', 'revert', 'am'] as const;
export type Kind = typeof KINDS[number];

/** The word a refusal names, and the one `git <operation> --continue` takes. */
export const operationName = (kind: Kind): string => (kind.startsWith('rebase') ? 'rebase' : kind);
export const quote = (arg: string): string => "'" + arg.replaceAll("'", "'\\''") + "'";
/** CLI-009/R1: the commands a refusal gives, quoted as CLI-009/R4 quotes them. */
export const recovery = (kind: Kind, worktree: string): [string, string] => [
  `git -C ${quote(worktree)} ${operationName(kind)} --continue`,
  `git -C ${quote(worktree)} ${operationName(kind)} --abort`,
];

export function tryGit(cwd: string, ...args: string[]) {
  const out = spawnSync('git', args, { cwd, env: testGitEnv(), encoding: 'utf8' });
  return { code: out.status ?? -1, stdout: out.stdout, stderr: out.stderr };
}
export function gitOk(cwd: string, ...args: string[]): string {
  const out = tryGit(cwd, ...args);
  expect(out.code, args.join(' ') + '\n' + out.stdout + out.stderr).toBe(0);
  return out.stdout;
}

/**
 * Stop `kind` on a conflict in CONFLICT inside `tree`, which has CONFLICT committed as "original\n" and
 * is clean. `incoming` is a commit that changed CONFLICT to "incoming\n" from that original and is not
 * in the tree's history. Returns the absolute Git directory of the tree.
 */
export function stopOperation(kind: Kind, tree: string, incoming: string): string {
  const set = (text: string): void => { writeFileSync(join(tree, CONFLICT), text); };
  const save = (message: string): string => {
    gitOk(tree, 'add', '--', CONFLICT);
    gitOk(tree, '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', message);
    return gitOk(tree, 'rev-parse', 'HEAD').trim();
  };
  let args: string[];
  if (kind === 'revert') {
    set('to be reverted\n');
    const target = save('Change original');
    set('local\n');
    save('Change the same line again');
    args = ['revert', '--no-edit', target];
  } else {
    set('local\n');
    save('Ticket change');
    if (kind === 'rebase --merge' || kind === 'rebase --apply') args = ['rebase', kind.slice('rebase '.length), incoming];
    else if (kind === 'merge') args = ['merge', '--no-ff', '--no-commit', incoming];
    else if (kind === 'cherry-pick') args = ['cherry-pick', incoming];
    else {
      const patch = join(tempDir('stopped-operation-patch-'), 'incoming.patch');
      writeFileSync(patch, gitOk(tree, 'format-patch', '-1', '--stdout', incoming));
      args = ['am', '--3way', patch];
    }
  }
  const stopped = tryGit(tree, ...args);
  expect(stopped.code, args.join(' ') + '\n' + stopped.stdout + stopped.stderr).not.toBe(0);
  expect(gitOk(tree, 'diff', '--name-only', '--diff-filter=U', '-z')).toBe(CONFLICT + '\0');
  const gitDir = gitOk(tree, 'rev-parse', '--absolute-git-dir').trim();
  const marker = { 'rebase --merge': 'rebase-merge', 'rebase --apply': 'rebase-apply', merge: 'MERGE_HEAD', 'cherry-pick': 'CHERRY_PICK_HEAD', revert: 'REVERT_HEAD', am: 'rebase-apply/applying' }[kind];
  expect(statSync(join(gitDir, marker), { throwIfNoEntry: false }), kind + ' marker ' + marker).toBeDefined();
  // Both rebase backends detach HEAD; the others keep the ticket branch.
  expect(gitOk(tree, 'branch', '--show-current').trim() === '', kind).toBe(operationName(kind) === 'rebase');
  return gitDir;
}

/** The person has resolved the conflict and staged it, but not continued or aborted. */
export function stageResolution(tree: string): void {
  writeFileSync(join(tree, CONFLICT), 'resolved\n');
  gitOk(tree, '--literal-pathspecs', 'add', '--', CONFLICT);
  expect(gitOk(tree, 'diff', '--name-only', '--diff-filter=U', '-z')).toBe('');
}

/** Every file of a Git directory but its objects and index, which Git itself refreshes while reading. */
export function dirState(dir: string, path = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(join(dir, path)).sort()) {
    const rel = join(path, name);
    if (rel === 'objects' || rel === 'index' || rel === 'hooks' || rel === 'info' || name.endsWith('.lock')) continue;
    if (statSync(join(dir, rel)).isDirectory()) Object.assign(out, dirState(dir, rel));
    else out[relative(dir, join(dir, rel))] = createHash('sha1').update(readFileSync(join(dir, rel))).digest('hex');
  }
  return out;
}

/** The stash commands Git is asked to run while `request` runs; a stash made and put back would not show in the final state. */
export async function stashCommands<T>(request: () => Promise<T>): Promise<{ out: T; stashes: string[][] }> {
  const stashes: string[][] = [];
  const spy = interceptGit(({ args }) => {
    const at = args.indexOf('stash');
    const subcommand = args[at + 1];
    if (at >= 0 && (subcommand === undefined || /^(push|save|create|store|apply|pop|drop|clear|branch)$/.test(subcommand))) stashes.push([...args]);
    return undefined;
  });
  try {
    return { out: await request(), stashes };
  } finally {
    spy.mockRestore();
  }
}

/** What a refusal says: the operation, the absolute worktree, then continue before abort. */
export function expectRefusal(out: { code: number; stdout: string; stderr: string }, kind: Kind, worktree: string, label: string = kind): void {
  expect.soft(out.code, label + ': exit code\n' + out.stderr).toBe(1);
  expect.soft(out.stdout, label + ': stdout').toBe('');
  const [proceed, abort] = recovery(kind, worktree);
  expect.soft(out.stderr, label + ': continue command').toContain(proceed);
  expect.soft(out.stderr, label + ': abort command').toContain(abort);
  expect.soft(out.stderr.indexOf(proceed), label + ': continue is listed first').toBeLessThan(out.stderr.indexOf(abort));
  const guidance = out.stderr.replaceAll(proceed, '').replaceAll(abort, '');
  expect.soft(guidance, label + ': names the operation').toMatch(new RegExp('\\b' + operationName(kind) + '\\b'));
  expect.soft(guidance, label + ': names the worktree').toContain(worktree);
}

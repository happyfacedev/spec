// The structured reasons shared by stage starts, next output, and hook denials.
import { join, relative } from 'node:path';
import type { GateBlocker } from '../core/gate';
import { globToRegExp } from '../core/glob';
import { GRAPH_PATH, INDEX_PATH } from '../core/index-md';
import { realPath, toPosix } from '../io/fs';
import type { StoppedOperation } from '../io/git-operation';
import type { Workspace } from '../io/workspace';
import { isProjectGenerated } from './generated';

export type NextReason =
  | { kind: 'question'; questions?: readonly string[]; tickets?: readonly string[]; paths?: readonly string[] }
  | { kind: 'depends_on' | 'overlap' | 'running' | 'busy'; tickets: readonly string[] }
  | { kind: 'models-unavailable'; models: readonly string[] }
  | { kind: 'sync-conflict'; paths: readonly string[]; generatedPaths?: readonly string[]; worktree: string; commands: readonly string[] };

export function gateReason(blockers: readonly GateBlocker[]): NextReason {
  const questions = blockers.filter((b) => b.kind === 'question').map((b) => b.id);
  const tickets = blockers.filter((b) => b.kind === 'dependency').map((b) => b.id);
  return blockers.length > 0 && tickets.length === blockers.length
    ? { kind: 'depends_on', tickets }
    : { kind: 'question', ...(questions.length > 0 ? { questions } : {}), ...(tickets.length > 0 ? { tickets } : {}) };
}

/** CLI-009/R4: a path or ref is always one shell word, including an embedded apostrophe. */
export const quoteRecovery = (word: string): string => "'" + word.replace(/'/g, "'\\''") + "'";

export type SyncConflict = {
  readonly worktree: string;
  readonly paths: readonly string[];
} & ({ readonly operation: StoppedOperation } | { readonly renumber: true } | MergeRecovery);

type MergeRecovery = {
  readonly base: string;
  readonly generated: readonly string[];
  readonly deleted: readonly string[];
  readonly projectGlobs: readonly string[];
  readonly command?: string;
  /** null for an automatic attempt; false for unmerged paths without MERGE_HEAD. */
  readonly mergeInProgress: boolean | null;
};

export function syncConflict(ws: Workspace, worktree: string, base: string, paths: readonly string[], generated: readonly string[], deleted: readonly string[], mergeInProgress: boolean | null): SyncConflict {
  const prefix = toPosix(relative(worktree, realPath(ws.projectRoot)));
  const governed = generated.some((p) => isProjectGenerated(ws, prefix === '' ? p : p.slice(prefix.length + 1)));
  return {
    worktree, base, paths, generated, deleted, mergeInProgress,
    projectGlobs: ws.config?.generated?.globs ?? [],
    ...(governed && ws.config?.generated?.command !== undefined ? { command: ws.config.generated.command } : {}),
  };
}

/** The launcher is relative to the project root; keep its plain spelling for installed layouts. */
const launcherWord = (cli: string): string => /^[\w./-]+$/.test(cli) ? cli : quoteRecovery(cli);

export function syncReason(conflict: SyncConflict, ticket: string, cli: string, specRoot: string, project: string, restart: boolean): NextReason {
  const { worktree, paths } = conflict;
  const q = quoteRecovery;
  const gitAt = `git -C ${q(worktree)}`;
  const launcher = launcherWord(cli);
  const retry = `${launcher} next ${ticket}${restart ? ' --restart' : ''}`;
  if ('renumber' in conflict) return { kind: 'sync-conflict', paths, worktree, commands: [retry] };
  if ('operation' in conflict) {
    const run = `${gitAt} ${conflict.operation}`;
    return { kind: 'sync-conflict', paths, worktree, commands: [`${run} --continue`, `${run} --abort`, retry] };
  }
  const { base, generated, deleted, mergeInProgress, command, projectGlobs } = conflict;
  const literal = `${gitAt} --literal-pathspecs`;
  const commit = `${gitAt} commit -m ${q(`${ticket}: sync with ${base}`)} -m ${q(`Spec-Ticket: ${ticket}`)}`;
  const add = (files: readonly string[]) => `${literal} add -A -- ${files.map(q).join(' ')}`;
  const commands: string[] = [];
  if (mergeInProgress === null) commands.push(`${gitAt} merge --no-ff --no-commit ${q(`refs/heads/${base}`)}`);
  if (mergeInProgress !== false) {
    const sources = paths.filter((p) => !generated.includes(p));
    const keep = generated.filter((p) => !deleted.includes(p));
    if (keep.length > 0) commands.push(`${literal} restore --source='MERGE_HEAD' --staged --worktree -- ${keep.map(q).join(' ')}`);
    if (deleted.length > 0) commands.push(`${literal} rm -- ${deleted.map(q).join(' ')}`);
    if (sources.length > 0) commands.push(add(sources));
    if (generated.length > 0) {
      commands.push(`${launcher} --root ${q(specRoot)} build`);
      if (command !== undefined) commands.push(`(cd ${q(project)} && sh -c ${q(command)})`);
      // List tracked and new outputs so a deletion already staged by rm is not an unmatched pathspec,
      // but a file that the rebuild recreated is staged. Pass the exact filenames to add.
      const spec = toPosix(relative(worktree, specRoot));
      const outputs = [INDEX_PATH, GRAPH_PATH].map((file) => spec === '' ? file : `${spec}/${file}`);
      const stageListed = (list: string) => `${list} | ${literal} add -A --pathspec-from-file=- --pathspec-file-nul`;
      commands.push(stageListed(`${literal} ls-files -z -c -o --exclude-standard -- ${outputs.map(q).join(' ')}`));
      for (const path of deleted) {
        // A recreated path can now be ignored, but it was tracked before the sync.
        const file = q(join(worktree, path));
        commands.push(`if [ -e ${file} ] || [ -L ${file} ]; then ${literal} add -f -A -- ${q(path)}; fi`);
      }
      if (command !== undefined) {
        // Git pathspecs do not have the same semantics as spec's configured globs.
        const patterns = projectGlobs.map((glob) => globToRegExp(glob).source);
        const filter = "const patterns = JSON.parse(process.argv[1]).map(p => new RegExp(p)); for (const path of require('node:fs').readFileSync(0, 'utf8').split('\\0')) if (path && patterns.some(p => p.test(path))) process.stdout.write(path + '\\0');";
        const projectGit = `git -C ${q(project)} --literal-pathspecs`;
        commands.push(`${projectGit} ls-files -z -c -o --exclude-standard -- '.' | node -e ${q(filter)} ${q(JSON.stringify(patterns))} | ${projectGit} add -A --pathspec-from-file=- --pathspec-file-nul`);
      }
    }
    commands.push(commit);
  }
  commands.push(retry);
  return { kind: 'sync-conflict', paths, worktree, commands, ...(generated.length === 0 ? {} : { generatedPaths: generated }) };
}

export function describeWait(reason: NextReason, diagnostic?: string): string[] {
  switch (reason.kind) {
    case 'running':
    case 'busy':
    case 'overlap':
    case 'depends_on':
      return [`${reason.kind}: ${reason.tickets.join(', ')}`];
    case 'models-unavailable':
      return [`${reason.kind}: ${reason.models.join(', ')}`];
    case 'question':
      return [[reason.kind, ...reason.questions ?? [], ...reason.tickets ?? [], ...reason.paths ?? []].join(' ')];
    case 'sync-conflict': {
      const steps = reason.commands.slice(0, -1);
      const [resume, abort] = steps;
      const alternatives = steps.length === 2 && resume?.endsWith(' --continue') && abort === resume.replace(/ --continue$/, ' --abort');
      return [
        `sync-conflict in ${reason.worktree}${reason.paths.length === 0 ? '' : `: ${reason.paths.join(', ')}`}`,
        ...(steps.length === 0 && diagnostic?.startsWith('cannot renumber ') ? [diagnostic]
          : alternatives
          ? ['Resolve and stage any conflicts before continuing, or abort instead:']
          : reason.paths.length === 0 ? [] : ['Run the merge if listed, then resolve the source conflicts before staging.']),
        ...(reason.generatedPaths === undefined ? [] : ['Do not hand-merge generated files. If a rebuild fails, do not commit.']),
        ...steps,
        'Then run this command from the project root:',
        reason.commands.at(-1) ?? '',
      ];
    }
  }
}

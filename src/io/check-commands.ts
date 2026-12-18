// Runs format.Config.checkCommands (PIP-006/R7): the project's own lint and type checks, in a shell.
import { gitEnvironment } from './git-environment';
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { isProjectRelativeGlob, matchesAny } from '../core/glob';
import { PATTERNS } from '../core/ids';
import { z } from 'zod';
import protocolControls from '../../models/completeness/protocol-controls.json' with { type: 'json' };
import type { Config, Role } from '../core/schemas';
import { type StageCheckCache, withKeptCheck } from './check-command-store';

const TIMEOUT_MS = 10 * 60 * 1000;
const FIRST_LINES = 5;
const FAILURE_PREFIX = 'SPEC_MODEL_FAILURES ';
const REPORT_MISMATCH = 'expectedModelFailures must match the verified new protocol model failures';

const failureEvidence = z.array(z.strictObject({
  id: z.string().min(1),
  kind: z.enum(['invariant', 'witness']),
  added: z.literal(true),
  cites: z.array(z.string().refine((id) => PATTERNS.scenario.test(id) || PATTERNS.rule.test(id))),
})).min(1);

interface PathChecks {
  readonly paths: readonly string[] | null;
  readonly configPath: string;
  readonly expected: readonly string[];
  readonly citesInScope?: (id: string) => boolean;
}

function verifiedFailures(stdout: string, stderr: string, citesInScope: (id: string) => boolean): string[] | null {
  const [line, ...extra] = stdout.split(/\r?\n/).filter((line) => line.startsWith(FAILURE_PREFIX));
  if (line === undefined || extra.length > 0 || stderr.split(/\r?\n/).some((line) => line.startsWith(FAILURE_PREFIX))) return null;
  try {
    const result = failureEvidence.safeParse(JSON.parse(line.slice(FAILURE_PREFIX.length)));
    if (!result.success || !result.data.every(({ id, kind, cites }) => {
      const property = /^(.+\.qnt)#(invariant|witness)\/[^/\s]+$/.exec(id);
      return property?.[1] !== undefined && property[2] === kind && isProjectRelativeGlob(property[1]) && cites.some(citesInScope);
    })) return null;
    const ids = result.data.map(({ id }) => id);
    return new Set(ids).size === ids.length ? ids : null;
  } catch {
    return null;
  }
}

/** The project root as given and, when it differs, its realpath (so /var and /private/var both match). */
function projectRoots(projectRoot: string): string[] {
  const roots = [resolve(projectRoot)];
  try {
    const real = realpathSync(projectRoot);
    if (!roots.includes(real)) roots.push(real);
  } catch {
    // an unreadable root keeps only the form as given
  }
  return roots;
}

/** A path token as the form relative to the project root: relative as printed, or absolute inside a root; else undefined. */
function projectRelative(token: string, roots: readonly string[]): string | undefined {
  if (!isAbsolute(token)) return token.replace(/^\.\//, '');
  for (const root of roots) {
    const rel = relative(root, token);
    if (rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) return rel.split(sep).join('/');
  }
  return undefined;
}

/**
 * Runs eligible commands in config order. String checks can refuse a tester only when they name
 * a file under `testGlobs`. Object checks receive the stage comparison base in SPEC_CHECK_BASE.
 */
export function runCheckCommands(
  projectRoot: string, commands: NonNullable<Config['checkCommands']>, role: Role, testGlobs: readonly string[], base: string | null = null,
  cache?: StageCheckCache, selection?: PathChecks, testRoot = projectRoot,
): { problems: string[]; unavailable: string[]; passed: boolean } {
  const { spawnSync } = process.getBuiltinModule('node:child_process');
  const problems: string[] = [];
  const unavailable: string[] = [];
  const verified = new Set<string>();
  let duplicate = false;
  let protocolRefused = false;
  const citesInScope = selection?.paths?.some((path) => path === selection.configPath || matchesAny(path, protocolControls))
    ? undefined : selection?.citesInScope;
  let passed = true;
  for (const [slot, check] of commands.entries()) {
    const scope = typeof check === 'string' ? 'legacy' : check.stages;
    if ((scope === 'legacy' || scope === 'protocol') && role !== 'implementer' && role !== 'tester') continue;
    const cmd = typeof check === 'string' ? check : check.command;
    const intentUnavailable = `${cmd} cannot compare model intent: no usable base or diff`;
    if (typeof check !== 'string' && check.stages !== 'all') {
      if (base === null || !selection?.paths) {
        if (scope === 'intent') unavailable.push(intentUnavailable);
        else {
          problems.push(`${cmd} cannot select protocol changes: no usable base or diff`);
          protocolRefused = true;
          passed = false;
        }
        continue;
      }
      if (!selection.paths.some((path) => matchesAny(path, check.protocolGlobs))) continue;
    }
    const env = scope === 'legacy' ? process.env : { ...process.env, SPEC_CHECK_BASE: base ?? '' };
    const r = withKeptCheck(projectRoot, slot, cmd, scope, base, cache,
      () => spawnSync('/bin/sh', ['-c', cmd], { cwd: projectRoot, env: gitEnvironment('target', env), encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 }));
    if (r === null || (r.error === undefined && r.status === 0)) continue;
    if (scope === 'intent' && r.error === undefined && r.status === 3) {
      unavailable.push(intentUnavailable);
      continue;
    }
    passed = false;
    if (scope === 'protocol') {
      const failures = citesInScope && r.status === 1 && r.error === undefined && r.signal === null
        ? verifiedFailures(r.stdout, r.stderr, citesInScope) : null;
      if (failures !== null) {
        for (const id of failures) {
          if (verified.has(id)) duplicate = true;
          verified.add(id);
        }
        continue;
      }
      protocolRefused = true;
    }
    const lines = `${r.stdout}\n${r.stderr}`.split('\n').map((l) => l.trim()).filter((l) => l !== '');
    if (r.error !== undefined) lines.unshift(r.error.message);
    if (scope !== 'legacy' || role === 'implementer') {
      problems.push(`${cmd} fails (exit ${r.status ?? '?'}): ${lines.slice(0, FIRST_LINES).join('; ')}`);
      continue;
    }
    const roots = projectRoots(projectRoot);
    const testRoots = testRoot === projectRoot ? roots : projectRoots(testRoot);
    const files: string[] = [];
    for (const line of lines) {
      // The token pattern stops at ":", so a trailing ":<line>[:<col>]" is already dropped.
      for (const token of line.match(/[\w@./-]+/g) ?? []) {
        const testPath = projectRelative(resolve(projectRoot, token), testRoots);
        if (testPath === undefined || !matchesAny(testPath, testGlobs)) continue;
        const file = projectRelative(token, roots) ?? testPath;
        if (!files.includes(file)) files.push(file);
      }
    }
    if (files.length === 0) continue;
    const about = lines.filter((l) => files.some((f) => l.includes(f)));
    problems.push(`${cmd} fails on ${files.join(', ')}: ${about.slice(0, FIRST_LINES).join('; ')}; fix it before the implementer starts`);
  }
  const expected = new Set(selection?.expected);
  if (duplicate || (!protocolRefused && (expected.size !== (selection?.expected.length ?? 0)
    || expected.size !== verified.size || [...expected].some((id) => !verified.has(id))))) problems.push(REPORT_MISMATCH);
  return { problems, unavailable, passed };
}

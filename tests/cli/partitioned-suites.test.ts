import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { preProcessFile } from 'typescript';
import { expect, it } from 'vitest';
import { REPO, tempDir, trackChild } from '../helpers';
import type { CollectedTests } from './collect-partitioned-tests';

const exec = promisify(execFile);

async function collect(
  mode: 'all' | 'parts', files: readonly string[], scratch: string,
): Promise<CollectedTests> {
  if (files.length === 0) return {};
  const report = join(scratch, mode);
  const args = [
    '--import', 'tsx',
    join(import.meta.dirname, 'collect-partitioned-tests.ts'),
    report, mode, ...files.map((file) => `tests/cli/${file}`),
  ];
  const child = exec(process.execPath, args, { cwd: REPO, timeout: 60_000 });
  trackChild(child.child);
  await child;
  return JSON.parse(readFileSync(report, 'utf8')) as CollectedTests;
}

function findUncoveredImporters(suites: readonly string[]): string[] {
  const cli = import.meta.dirname;
  const helper = join(cli, 'partitioned-it');
  const covered = new Set(suites.map((suite) => join(cli, suite)));
  const uncovered: string[] = [];
  for (const entry of readdirSync(join(REPO, 'tests'), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.[cm]?[jt]sx?$/.test(entry.name)) continue;
    const path = join(entry.parentPath, entry.name);
    if (covered.has(path)) continue;
    const { importedFiles } = preProcessFile(readFileSync(path, 'utf8'), true, true);
    if (importedFiles.some(({ fileName }) =>
      (fileName.startsWith('.') || isAbsolute(fileName)) &&
      resolve(entry.parentPath, fileName.replace(/\.(?:ts|js)$/, '')) === helper
    )) {
      uncovered.push(relative(REPO, path));
    }
  }
  return uncovered.sort();
}

it('the partitioned CLI suites select every test exactly once, with no empty parts', async () => {
  const files = readdirSync(import.meta.dirname).sort();
  const suites = files.filter((file) => file.endsWith('-suite.ts'));
  expect(suites.length, 'No partitioned suites found in tests/cli (expected *-suite.ts)').toBeGreaterThan(0);
  expect(findUncoveredImporters(suites), 'Files importing partitioned-it.ts must be checked as suites').toEqual([]);
  const partsBySuite = suites.map((suite) => {
    const name = suite.slice(0, -'-suite.ts'.length);
    // The unsuffixed test file is part zero.
    const parts = files.filter((file) => file === `${name}.test.ts` ||
      (file.startsWith(`${name}-part-`) && /^\d+\.test\.ts$/.test(file.slice(`${name}-part-`.length))));
    return { suite, parts };
  });
  const scratch = tempDir('spec-test-partitions-');
  const all = await collect('all', suites, scratch);
  const selected = await collect('parts', partsBySuite.flatMap(({ parts }) => parts), scratch);
  const problems: string[] = [];

  for (const { suite, parts } of partsBySuite) {
    const reference = all[suite] ?? [];
    if (reference.length === 0) problems.push(`${suite} has no tests in the unpartitioned collection`);
    if (parts.length === 0) problems.push(`${suite} has no part files`);

    const expected = new Set<string>();
    for (const name of reference) {
      // Vitest's full names identify cases across files. Do not let duplicate names hide an omission.
      if (expected.has(name)) problems.push(`${suite}: cannot distinguish cases named ${name}`);
      expected.add(name);
    }

    const partNamesByTest = new Map<string, string[]>();
    for (const part of parts) {
      const cases = selected[part] ?? [];
      if (cases.length === 0) problems.push(`${part} selects no tests`);
      for (const name of cases) {
        const chosenBy = partNamesByTest.get(name) ?? [];
        chosenBy.push(part);
        partNamesByTest.set(name, chosenBy);
      }
    }

    for (const name of new Set([...expected, ...partNamesByTest.keys()])) {
      const count = expected.has(name) ? 1 : 0;
      const chosenBy = partNamesByTest.get(name) ?? [];
      if (chosenBy.length !== count) {
        problems.push(`${suite}: ${name} expected ${count} selection(s), got ${chosenBy.length}` +
          (chosenBy.length === 0 ? '' : ` (${chosenBy.join(', ')})`));
      }
    }
  }
  expect(problems, problems.join('\n')).toEqual([]);
}, 130_000);

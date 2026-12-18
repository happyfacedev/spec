import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { matchesAny } from '../../src/core/glob';
import { REPO } from '../helpers';

function projectFiles(folder: string) {
  return readdirSync(join(REPO, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(REPO, join(entry.parentPath, entry.name)));
}

it('PIP-041/S22 This project\'s full-suite globs cover test infrastructure', () => {
  const { fullSuiteGlobs } = JSON.parse(readFileSync(join(REPO, 'spec/config.json'), 'utf8')) as {
    fullSuiteGlobs: string[];
  };
  const infrastructure = [
    ...projectFiles('tests').filter((path) => !path.endsWith('.test.ts')),
    ...projectFiles('fixtures'),
    'evals/hidden/chat-mini/PROP-201.hidden.test.ts',
    'evals/reference/PROP-201.tester.patch',
    'evals/reference-dart/PROP-101.tester.patch',
    'evals/diffs/clean-refactor.patch',
    'examples/ticket-adapters/json-file.mjs',
    'scripts/build.ts', 'scripts/gen-assets.ts', 'scripts/gen-role-manifest.ts',
    'package.json', 'package-lock.json', 'tsconfig.json', 'models/tsconfig.json', 'vitest.config.ts', 'spec/config.json',
  ];
  expect(infrastructure.filter((path) => !matchesAny(path, fullSuiteGlobs))).toEqual([]);
  expect(projectFiles('src').filter((path) => matchesAny(path, fullSuiteGlobs))).toEqual([]);
});

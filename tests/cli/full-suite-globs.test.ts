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
    'tests/setup.ts', 'tests/global-setup.ts', 'tests/tmp.ts', 'tests/git-environment.ts', 'tests/fixture-template.ts',
    'tests/cli/partitioned-it.ts', 'tests/cli/collect-partitioned-tests.ts',
    'tests/cli/config-set-lock-child.ts', 'tests/io/lock-child.ts',
    ...projectFiles('tests').filter((path) => path.startsWith('tests/cli/') && path.endsWith('-suite.ts')),
    ...projectFiles('tests').filter((path) => /\.(json|ya?ml|md|txt|sh|[cm]?js)$/.test(path)),
    ...projectFiles('fixtures'),
    ...projectFiles('evals'),
    'evals/hidden/chat-mini/PROP-201.hidden.test.ts',
    ...projectFiles('examples/ticket-adapters'),
    'examples/ticket-adapters/nested/fixture.ts',
    'scripts/build.ts', 'scripts/gen-assets.ts', 'scripts/gen-role-manifest.ts',
    'package.json', 'package-lock.json', 'tsconfig.json', 'models/tsconfig.json', 'vitest.config.ts', 'spec/config.json',
  ];
  expect(infrastructure.filter((path) => !matchesAny(path, fullSuiteGlobs))).toEqual([]);
  const importOnly = ['tests/helpers.ts', 'tests/cli/build-lane-fixture.ts', ...projectFiles('src')];
  expect(importOnly.filter((path) => matchesAny(path, fullSuiteGlobs))).toEqual([]);
});

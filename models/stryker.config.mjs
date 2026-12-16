const suite = process.env.MODELS_MUTATION_SUITE ?? 'explorer';
const unitFiles = [
  'documents-latest', 'format2-review2', 'format2-review3', 'format2-review4',
  'format2-review6', 'format2', 'mutations', 'pipeline', 'report-read', 'report-scenarios',
  'report', 'review-gap', 'review-tests', 'test-claims',
].map((name) => 'tests/core/' + name + '.test.ts').concat(['tests/models/pipeline-helpers.test.ts', 'tests/models/hand-off-predicates.test.ts']);
if (suite !== 'explorer' && suite !== 'vitest') throw new Error('Unknown mutation suite ' + suite);

export default {
  mutate: [
    'src/core/pipeline.ts', 'src/core/advance.ts', 'src/core/finish-report.ts',
    // Direct admission entry points plus their report parsing, finding, path and document checks.
    'src/core/report.ts:18-81', 'src/core/report.ts:138-301', 'src/core/report.ts:306-335',
    'src/core/report.ts:447-450', 'src/core/report.ts:455-486', 'src/core/report.ts:508-540',
  ],
  testRunner: 'command',
  commandRunner: { command: suite === 'explorer'
    ? 'node --import tsx models/run.ts --mutation-child'
    // report-scenarios.test.ts also has a separate CLI integration block.
    : "node node_modules/vitest/vitest.mjs run --maxWorkers=1 --pool=threads --no-isolate -t '^(?!.*check-report through the CLI)' " + unitFiles.join(' ') },
  coverageAnalysis: 'off',
  mutator: { excludedMutations: ['Regex'] },
  disableTypeChecks: false,
  concurrency: 8,
  timeoutMS: 120000,
  timeoutFactor: 6,
  inPlace: false,
  cleanTempDir: 'always',
  reporters: ['clear-text', 'progress', 'json'],
  clearTextReporter: { allowColor: false, reportTests: false, reportMutants: false },
  jsonReporter: { fileName: 'models/.mutation/' + suite + '.json' },
  tempDirName: 'node_modules/.cache/spec-models/sandbox-' + suite,
  ignorePatterns: ['models/.mutation', 'evals', 'dist', '_apalache-out'],
  thresholds: { high: 80, low: 60, break: null },
};

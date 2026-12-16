import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createVitest } from 'vitest/node';

export type CollectedTests = Record<string, string[]>;

const [report, mode, ...files] = process.argv.slice(2);
if (report === undefined || (mode !== 'all' && mode !== 'parts') || files.length === 0) {
  throw new Error('Expected a report path, a collection mode, and files to collect');
}

delete process.env['SPEC_TEST_PART'];
delete process.env['SPEC_TEST_PART_ALL'];
if (mode === 'all') process.env['SPEC_TEST_PART_ALL'] = '1';

const vitest = await createVitest({
  watch: false,
  maxWorkers: 2,
  // Collect the suites directly for the reference; discover the real part files normally.
  ...(mode === 'all' ? { include: files } : {}),
});
try {
  const { testModules, unhandledErrors } = await vitest.collect(files, { staticParse: false });
  const errors = [...unhandledErrors, ...testModules.flatMap((file) => file.errors())];
  if (errors.length > 0) throw new Error('Could not collect partitioned tests', { cause: errors });

  const collected: CollectedTests = Object.fromEntries(testModules.map((file) => [
    basename(file.moduleId),
    [...file.children.allTests()].map((test) => test.fullName),
  ] as const));
  writeFileSync(report, JSON.stringify(collected));
} finally {
  await vitest.close();
}

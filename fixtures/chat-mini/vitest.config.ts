import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // These small, independent files often run inside another test suite's workers.
    pool: 'threads',
    fileParallelism: false,
    isolate: false,
  },
});

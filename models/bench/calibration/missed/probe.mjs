import { resolveSpecRoot } from '../src/io/root.ts';

resolveSpecRoot({ flag: '.', env: undefined, scriptPath: undefined, cwd: process.cwd() });
process.stdout.write('BENCH_CASE root-resolution\n');
// Deliberately discard the result and make no assertion.

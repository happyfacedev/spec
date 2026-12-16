export {};
process.env['SPEC_TEST_PART'] = '1';
await import('./test-runs-suite');
delete process.env['SPEC_TEST_PART'];

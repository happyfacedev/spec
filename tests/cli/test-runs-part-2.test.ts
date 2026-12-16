export {};
process.env['SPEC_TEST_PART'] = '2';
await import('./test-runs-suite');
delete process.env['SPEC_TEST_PART'];

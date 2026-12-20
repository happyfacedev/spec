export {};
process.env['SPEC_TEST_PART'] = '0';
await import('./path-evidence-suite');
delete process.env['SPEC_TEST_PART'];

export {};
process.env['SPEC_TEST_PART'] = '0';
await import('./merge-recovery-suite');
delete process.env['SPEC_TEST_PART'];

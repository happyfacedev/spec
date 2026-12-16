import { checkReport, finish, inTemp, reportResult, setupProject, write } from './_fixture';

await inTemp(async (dir) => {
  setupProject(dir);
  write(dir, 'tickets/PROP-201.md', [
    '---', 'id: PROP-201', 'type: proposal', 'title: Probe', 'status: in_progress', 'stage: implementer',
    'touches: [PRV-001]', 'questions:',
    '  - { id: Q1, kind: preference, text: Choose, default: first, cites: [], answer: null, raised_by: null }',
    '---', 'Probe.', '',
  ].join('\n'));
  const cites = ['PROP-201', 'PROP-201#Q1', 'PROP-201#Q9'];
  const result = await Promise.all(cites.map(async (cite) => {
    const out = await checkReport(dir, 'implementer', 'PROP-201', {
      result: 'blocked', blockers: [{ text: 'Need an answer', cites: [cite] }],
    });
    const { ok, problems } = reportResult(out);
    return { cite, code: out.code, ok, problems };
  }));
  finish(result, [
    { cite: 'PROP-201', code: 0, ok: true, problems: [] },
    { cite: 'PROP-201#Q1', code: 0, ok: true, problems: [] },
    { cite: 'PROP-201#Q9', code: 1, ok: false, problems: ['a blocker cites PROP-201#Q9, which does not exist'] },
  ]);
});

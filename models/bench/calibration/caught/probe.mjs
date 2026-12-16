import { renderNewTicket } from '../src/core/ticket-new.ts';

const input = {
  type: 'task',
  title: 'Keep every word in this ordinary multiword title when writing the ticket for a subsequent read',
  touches: [],
  violates: [],
  depends_on: [],
  questions: [],
  body: 'Record a title and read it again.',
};
const rendered = renderNewTicket('TASK-101', input, 'tickets/TASK-101.md');
process.stdout.write('BENCH_CASE ticket-round-trip\n');
if ('problems' in rendered || rendered.ticket.data.title !== input.title) {
  process.stderr.write(JSON.stringify(rendered) + '\n');
  process.stdout.write('BENCH_FINDING ticket-round-trip\n');
  process.exitCode = 10;
}

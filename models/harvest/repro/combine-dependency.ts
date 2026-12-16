import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { cli, finish, firstLine, inTemp, print, setupProject, write } from './_fixture';

function ticket(id: string, deps: string[]): string {
  return [
    '---', 'id: ' + id, 'type: proposal', 'title: ' + id, 'status: open',
    'touches: [SET-001]', 'depends_on: ' + JSON.stringify(deps), '---', 'Fixture proposal.', '',
  ].join('\n');
}

function stored(dir: string, id: string): { depends_on?: string[]; status: string } {
  const text = readFileSync(join(dir, 'tickets', id + '.md'), 'utf8');
  return parse(text.split('---\n')[1] ?? '') as ReturnType<typeof stored>;
}

await inTemp(async (dir) => {
  const into = 'PROP-601';
  const from = 'PROP-602';
  setupProject(dir);
  write(dir, 'tickets/' + into + '.md', ticket(into, [from, 'TASK-101']));
  write(dir, 'tickets/' + from + '.md', ticket(from, ['SET-009', 'TASK-101']));
  const bad = await cli(dir, ['ticket', 'combine', into, from]);
  print('Arm fixture with invalid ticket dependency', {
    code: bad.code, diagnostic: firstLine(bad.stderr), dependsOn: stored(dir, into).depends_on,
  });
  write(dir, 'tickets/' + from + '.md', ticket(from, [into, 'TASK-101', 'TASK-102']));
  write(dir, 'tickets/TASK-102.md', ticket('TASK-102', []).replace('type: proposal', 'type: task'));
  const good = await cli(dir, ['ticket', 'combine', into, from]);
  finish({ code: good.code, stderr: good.stderr, dependsOn: stored(dir, into).depends_on, fromStatus: stored(dir, from).status }, {
    code: 0, stderr: '', dependsOn: ['TASK-101', 'TASK-102'], fromStatus: 'absorbed',
  });
});

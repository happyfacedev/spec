// Shared by the machinery-task tests (PROP-312).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const MACHINERY_TASK = 'TASK-900';

/** chat-mini ignores its pinned CLI; a ticket that changes it needs the repository to track it. */
export function trackPinnedCli(dir: string) {
  const file = join(dir, '.gitignore');
  const before = readFileSync(file, 'utf8');
  if (!before.includes('.spec/bin/\n')) throw new Error('chat-mini no longer ignores .spec/bin/');
  writeFileSync(file, before.replace('.spec/bin/\n', ''));
}

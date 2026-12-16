import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TICKET_EVENT_ATTRIBUTE } from '../core/ticket-events';

export function ticketAttributeUpdate(root: string): string | null {
  const path = join(root, '.gitattributes');
  const current = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const lines = current.split(/\r?\n/);
  const last = lines.findLast((line) => /^\*\.events\.jsonl\s/.test(line));
  if (last === TICKET_EVENT_ATTRIBUTE) return null;
  const newline = current.includes('\r\n') ? '\r\n' : '\n';
  return current + (current === '' || current.endsWith('\n') ? '' : newline) + TICKET_EVENT_ATTRIBUTE + newline;
}

export function registerTicketAttributes(root: string): boolean {
  const update = ticketAttributeUpdate(root);
  if (update === null) return false;
  writeFileSync(join(root, '.gitattributes'), update);
  return true;
}

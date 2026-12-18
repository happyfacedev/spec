import { PATTERNS } from './ids';

export function trailerFooter(message: string): string {
  return message.trimEnd().split(/\n\s*\n/).at(-1) ?? '';
}

export function ticketTrailerLines(message: string): string[] {
  return trailerFooter(message).split('\n').filter((line) => /^Spec-Ticket\s*:/i.test(line));
}

/** Read the ticket from the footer alone, as in INS-022/R1. */
export function footerTicketId(message: string): string | undefined {
  const lines = ticketTrailerLines(message);
  if (lines.length !== 1 || trailerFooter(message) === message.trimEnd()) return undefined;
  const id = /^Spec-Ticket:[ \t]*(\S+)[ \t]*$/.exec(lines[0] ?? '')?.[1];
  return id !== undefined && PATTERNS.ticket.test(id) ? id : undefined;
}

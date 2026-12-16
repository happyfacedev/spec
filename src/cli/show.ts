import { statSync } from 'node:fs';
import { join } from 'node:path';
import { eventPath } from '../core/ticket-events';
import { classifyId } from '../core/ids';
import { activeMergeFailures } from '../core/pipeline';
import { findTerm, renderShown, renderShownTicket, showTicket, showUnit } from '../core/show';
import { buildIndex } from '../core/units';
import { toPosix } from '../io/fs';
import type { Workspace } from '../io/workspace';
import { type Args, USAGE } from './args';
import { unknownArg } from './commands';
import { previewNext } from './next';
import { type Out, json, ok, renderFindings, usageError } from './output';
import { pendingAttempts } from './stats';
import { gateFor } from './tickets';

export async function cmdShow(ws: Workspace, args: Args, env: Readonly<Record<string, string | undefined>>, readErrors?: ReadonlyMap<string, string>): Promise<Out> {
  const id = args.positionals[0];
  if (!id || args.positionals.length > 1) return usageError('usage: spec show <ID>', USAGE);
  const index = buildIndex(ws.spec);
  const kind = classifyId(id);
  const shown = kind !== null || findTerm(ws.spec, id) ? showUnit(ws.spec, index, id) : null;
  if (shown) return args.format === 'json' ? json({ spec: ws.spec.version, ...shown }) : ok(renderShown(shown));
  if (kind === 'ticket') {
    const file = toPosix(join(ws.ticketsRel, `${id}.md`));
    const all = ws.allTickets();
    const ticket = all.tickets.find((t) => t.id === id);
    const unreadable = [...readErrors ?? []].find(([path]) => path === file || path.endsWith(`/archive/${path.split('/').at(-2)}/${id}.md`) || path.endsWith(`/${id}.events.jsonl`));
    const readError = unreadable?.[1] ?? (ticket === undefined ? readErrors?.get(ws.ticketsRel || '.') : undefined);
    const findings = all.findings.filter((f) => f.severity === 'error'
      && (f.id === id || f.file === file || f.file === eventPath(file) || (ws.store.dirRel === null && f.file === ws.ticketsRel)));
    if (readError !== undefined || findings.length > 0) {
      return { stdout: '', stderr: readError === undefined ? renderFindings(findings) : `${unreadable?.[0] ?? file} cannot be read: ${readError}\n`, code: 1 };
    }
    if (ticket) {
      const { status, stage, history } = ticket.data;
      const attempts = status === 'in_progress' && stage !== null ? pendingAttempts(ws)(ticket, stage) : null;
      const failures = activeMergeFailures(history);
      // The uncut group exists only when the implementer brief passes its gate.
      const mergeFailures = failures !== undefined && gateFor(ws, id)?.gate.ready ? failures : undefined;
      const shownTicket = showTicket(ticket, attempts, await previewNext(ws, ticket, env), mergeFailures);
      return args.format === 'json' ? json(shownTicket) : ok(renderShownTicket(shownTicket));
    }
    // A directory in place of a local ticket file is not included in the store's file listing.
    if (ws.store.dirRel !== null && statSync(join(ws.ticketsDir, `${id}.md`), { throwIfNoEntry: false })?.isDirectory()) {
      return { stdout: '', stderr: `${file} cannot be read: is a directory\n`, code: 1 };
    }
  }
  const known = [...index.byId.keys(), ...ws.spec.terms.map((t) => t.term), ...ws.allTickets().tickets.map((t) => t.id)];
  return unknownArg(id, known);
}

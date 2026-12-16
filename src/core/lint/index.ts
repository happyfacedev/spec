import { type Finding, type RuleId, normalizeFindings } from '../findings';
import type { Spec, TicketSet } from '../model';
import { placeOf } from '../parse/spec';
import { parseRoleFile } from '../roles';
import { textOf } from '../source';
import { buildIndex } from '../units';
import { checkLegacyCites } from './legacy-cites';
import {
  type RuleContext,
  configRule,
  deprecated,
  generatedFresh,
  glossary,
  granularity,
  idUnique,
  invariantShown,
  memberDrafts,
  modulePrefix,
  movedEntries,
  orphan,
  proseRefs,
  questionKind,
  refActive,
  refResolves,
  ruleShown,
  size,
  stepsMatchLinks,
  ticketSchema,
  typeRefs,
} from './rules';

export interface LintOptions {
  readonly tickets?: TicketSet | null;
  /** Checks generated index freshness (L017) and role files. */
  readonly ci?: boolean;
  /** Limits per-file rules to these paths. */
  readonly files?: readonly string[] | null;
  readonly budgets?: Readonly<Record<string, number>>;
}

/** Rules whose findings belong to one file; `--files` limits these. */
export const PER_FILE_RULES: ReadonlySet<RuleId> = new Set(['L001', 'L002', 'L006', 'L007', 'L008', 'L010', 'L011', 'L020']);

export function lintSpec(spec: Spec, opts: LintOptions = {}): Finding[] {
  const index = buildIndex(spec);
  const ctx: RuleContext = { spec, index, budgets: opts.budgets ?? {} };
  const all: Finding[] = [
    ...spec.parseFindings,
    ...configRule(ctx),
    ...idUnique(ctx),
    ...refResolves(ctx),
    ...checkLegacyCites(ctx),
    ...refActive(ctx),
    ...stepsMatchLinks(ctx),
    ...granularity(ctx),
    ...questionKind(index.questions),
    ...size(ctx),
    ...orphan(ctx),
    ...ruleShown(ctx),
    ...invariantShown(ctx),
    ...proseRefs(ctx),
    ...modulePrefix(ctx),
    ...deprecated(ctx),
    ...movedEntries(ctx),
    ...(opts.ci ? [
      ...generatedFresh(ctx),
      ...spec.files.flatMap((f) =>
        placeOf(f.path).kind === 'role' && f.path !== 'roles/_shared.md' && !f.path.endsWith('.local.md')
          ? parseRoleFile(f.path, textOf(f)).findings
          : [],
      ),
    ] : []),
    ...glossary(ctx),
    ...(opts.tickets ? lintTickets(opts.tickets) : []),
    ...typeRefs(ctx),
    ...memberDrafts(ctx),
  ];
  const files = opts.files ? new Set(opts.files) : null;
  const kept = files ? all.filter((f) => !PER_FILE_RULES.has(f.rule) || files.has(f.file)) : all;
  return normalizeFindings(kept);
}

/** Ticket-store findings, kept separate so stage lint does not have to infer their source from paths. */
export function lintTickets(tickets: TicketSet): Finding[] {
  return normalizeFindings([
    ...questionKind(tickets.tickets.flatMap((t) => t.questions)),
    ...ticketSchema(tickets),
  ]);
}

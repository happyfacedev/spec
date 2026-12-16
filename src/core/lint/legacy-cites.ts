import { derivedStepLinks } from '../derive';
import { type Finding, finding } from '../findings';
import { parseContracts } from '../parse/contracts';
import { parseInvariants } from '../parse/core-files';
import { parseFeature } from '../parse/feature';
import { placeOf } from '../parse/spec';
import { parseConfig } from '../parse/tickets';
import { textOf } from '../source';
import { type Link, contractKindOf } from '../units';
import type { RuleContext } from './rules';

const key = (from: string, kind: Link['kind'], to: string) => `${from} ${kind} ${to}`;

/** Check the previous format-2 reading against the current graph without adding its links. */
export function checkLegacyCites({ spec, index }: RuleContext): Finding[] {
  const config = spec.files.find((f) => f.path === 'config.json');
  if (!config || (parseConfig(config.path, textOf(config)).config?.formatVersion ?? 0) < 2) return [];

  const current = new Set(index.links.map((l) => key(l.from, l.kind, l.to)));
  const losses = new Map<string, Finding>();
  const kindOf = (id: string) => {
    const target = index.byId.get(id);
    return target ? contractKindOf(target, index.byId) : null;
  };
  const record = (file: string, from: string, kind: Link['kind'], to: string, line: number) => {
    const link = key(from, kind, to);
    if (current.has(link) || losses.has(link) || !index.byId.has(to)) return;
    losses.set(link, finding('L004', file, line, from, `${from} loses ${kind} ${to} under literal-data rules`, `write ${to} outside literal data if the link is intended`));
  };
  for (const f of spec.features) {
    const { feature, legacy } = parseFeature(f.file, f.text, f.folderModule, true);
    if (!legacy) continue;
    for (const s of feature.scenarios) {
      for (const st of s.steps) {
        for (const c of legacy.steps.get(st) ?? []) if (c.hidden) record(f.file, s.id, 'cites', c.id, c.line);
      }
    }
    for (const [r, cites] of legacy.rules) {
      for (const c of cites) if (c.hidden) record(f.file, r.id, 'cites', c.id, c.line);
    }
    for (const link of derivedStepLinks(feature, kindOf, (st) => legacy.steps.get(st) ?? [])) {
      const first = link.evidence.find((c) => c.hidden);
      if (first) record(f.file, feature.id, link.kind, link.id, first.line);
    }
  }
  // A copied Type:, Applies to: or other directive in prose was also read as a link.
  for (const file of spec.files) {
    const place = placeOf(file.path);
    if (place.kind === 'contracts') {
      for (const c of parseContracts(file.path, textOf(file), place.module, true).contracts) {
        for (const d of c.decisions) record(file.path, c.id, 'decisions', d.id, d.line);
        for (const u of [c, ...c.fields]) {
          for (const ref of u.uses) record(file.path, u.id, 'uses', ref.id, ref.line);
        }
      }
    } else if (place.kind === 'invariants') {
      for (const i of parseInvariants(file.path, textOf(file), true).invariants) {
        for (const d of i.decisions) record(file.path, i.id, 'decisions', d.id, d.line);
        for (const a of i.applies) record(file.path, i.id, 'applies', a.id, a.line);
        const s = i.supersededBy;
        if (s) record(file.path, i.id, 'superseded_by', s.id, s.line);
      }
    }
  }
  return [...losses.values()];
}

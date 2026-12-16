// Reproductions for models/FINDINGS.md "Oracle audit": where an oracle of stage_order.admission.invariants.ts
// states something the rule TEXT does not, and the current code agrees with the oracle, not the text.
// The rules were then written down (OA1, OA2) or the code fixed (OA3), so each case below states the NEW rule text and exits 0 while the code follows it.
// Run: npx tsx models/repro/oracle_audit.ts   (prints each case; exit 1 if the code differs from the text; ORACLE marks a defect of the oracle itself)
import { readFileSync } from 'node:fs';
import { approvalGap, extractReport } from '../../src/core/report';
import { compareIds } from '../../src/core/ids';
import { unmarkedChanges } from '../../src/core/stubs';

let differs = 0;
const show = (id: string, rule: string, text: string, observed: unknown, differsFromText: boolean, status: 'code' | 'oracle' = 'code') => {
  if (differsFromText && status === 'code') differs++;
  const label = !differsFromText ? 'agrees ' : status === 'code' ? 'DIFFERS' : 'ORACLE ';
  console.log(`${label} ${id} ${rule}\n  text:     ${text}\n  observed: ${JSON.stringify(observed)}`);
};

// OA1: PIP-006/R6 "every hunk ... adds a line holding SPEC-STUB, except a hunk that adds only blank lines and removes nothing, which changes no code and needs none" (S13).
const blankHunk = unmarkedChanges([{ path: 'src/a.ts', hunks: [{ removed: [], added: ['', '  '] }] }]);
show('OA1', 'PIP-006/R6, S13', 'a hunk that adds only blank lines and removes nothing needs no line holding SPEC-STUB, so it is accepted', blankHunk, blankHunk.length !== 0);

// OA2: PIP-004/R5 "A finding whose text starts with 'Follow-up:', after any leading whitespace, is optional ... every other finding is [checked]" (S29).
const finding = (text: string) => ({ cites: ['EXP-001/S1'], text, class: 'C1' as const });
const padded = approvalGap({ summary: 'ok', findings: [finding('  Follow-up: the retry path is missing')] });
show('OA2', 'PIP-004/R5, S29', 'text "  Follow-up: ..." starts with "Follow-up:" after leading whitespace, so its word "missing" is not checked', padded, padded !== null);

// OA3: PIP-004/R5 "holds, in any case, one of the words ... The words match whole words" (S18).
const inside = approvalGap({ summary: 'the retry does nothing wrong; dismissing the idea', findings: [] });
show('OA3', 'PIP-004/R5, S18', 'no word "does not" or "missing" occurs in the summary: "does nothing" and "dismissing" are other words', inside, inside !== null);

// OA4: PIP-008/R3 states no order for the ticket's changed list; the code sorts with compareIds, and the oracle now does too (it sorted with the default string order).
const ids = ['PRV-001/S2', 'PRV-001/S10'];
const byCode = [...ids].sort(compareIds);
const oracle = readFileSync(new URL('../pipeline/stage_order.admission.invariants.ts', import.meta.url), 'utf8');
const oracleSortsLikeCode = /\.\.\.\(record\.specChanged \?\? \[\]\)\]\)\]\.sort\(compareIds\)/.test(oracle);
show('OA4', 'PIP-008/R3', 'the text names no order; the oracle sorts the changed list with compareIds, as the code does, so two-digit numbers agree', { code: byCode, oracleSortsWithCompareIds: oracleSortsLikeCode }, !oracleSortsLikeCode, 'oracle');

// OA5: PIP-003/S13 "documents: PRV-001/S4, not a list, gives the only problem starting 'report documents: '"; the oracle only has a list with a bad item.
const scalar = extractReport('```report\nrole: spec-writer\nticket: PROP-1\nresult: done\nsummary: ok\ndocuments: PRV-001/S4\n```').problems;
show('OA5', 'PIP-003/S13', 'a scalar documents gives one problem starting "report documents: "', scalar, !(scalar.length === 1 && scalar[0]?.startsWith('report documents: ')));

process.exit(differs > 0 ? 1 : 0);

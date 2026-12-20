import { PATTERNS } from './ids';

const TRAILER_LINE = /^([A-Za-z0-9-]+[ \t]*):(.*)$/s;
const ATTRIBUTION_KEYS = new Set([
  'co-authored-by', 'signed-off-by', 'reviewed-by', 'acked-by', 'tested-by', 'reported-by', 'helped-by',
]);

interface FooterLine {
  /** The first physical line, as written in the message. */
  readonly line: string;
  readonly key: string | null;
  readonly firstValue: string;
  readonly continuations: string[];
}

interface SpecTrailer<Id> {
  readonly key: 'ticket' | 'bypass';
  readonly id: Id;
  readonly line: string;
}

function specCandidate(entry: FooterLine): SpecTrailer<string | null> | null {
  const key = entry.key?.trimEnd().toLowerCase();
  if (key !== 'spec-ticket' && key !== 'spec-bypass') return null;
  const id = entry.firstValue.replace(/^[ \t]+|[ \t]+$/g, '');
  const valid = entry.continuations.length === 0 && !/\s/.test(id) && (key === 'spec-ticket'
    ? entry.key === 'Spec-Ticket' && PATTERNS.ticket.test(id)
    : entry.key === 'Spec-Bypass' && (PATTERNS.decision.test(id) || PATTERNS.bypassLog.test(id)));
  return { key: key === 'spec-ticket' ? 'ticket' : 'bypass', id: valid ? id : null, line: entry.line };
}

function attributionIssue(entry: FooterLine): string | null {
  if (entry.key === null || !ATTRIBUTION_KEYS.has(entry.key.toLowerCase())) {
    return /^[ \t]/.test(entry.line) || !entry.line.includes(':') ? 'non-trailer line in footer' : 'unknown trailer';
  }
  const value = [entry.firstValue, ...entry.continuations].map((part) => part.trim()).filter(Boolean).join(' ');
  return value === '' ? 'empty attribution trailer' : null;
}

function isRenumberTrailer(entry: FooterLine): boolean {
  return entry.key === 'Renumbered' && entry.continuations.length === 0 && /^ \S+ -> \S+$/.test(entry.firstValue);
}

/** The literal branch-name rules of `git check-ref-format --branch`. */
function isBranchName(name: string): boolean {
  if (name === 'HEAD' || name.startsWith('-') || name.endsWith('.') || name.includes('..') || name.includes('@{')) return false;
  // eslint-disable-next-line no-control-regex -- Git forbids ASCII controls, space and DEL in ref names.
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(name)) return false;
  return name.split('/').every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'));
}

function readParagraph(lines: readonly string[]): FooterLine[] {
  const entries: FooterLine[] = [];
  for (const line of lines) {
    const previous = entries.at(-1);
    if (/^[ \t]/.test(line) && previous?.key != null) {
      previous.continuations.push(line);
    } else {
      const match = TRAILER_LINE.exec(line);
      entries.push({ line, key: match?.[1] ?? null, firstValue: match?.[2] ?? '', continuations: [] });
    }
  }
  return entries;
}

/** Read the footer under INS-026, retaining candidates independently of footer validity (INS-016/R11). */
export function readCommitFooter(message: string) {
  const paragraphs: string[][] = [];
  let paragraph: string[] = [];
  for (const line of message.split(/\r?\n/)) {
    if (/^[ \t]*$/.test(line)) {
      paragraph = [];
    } else {
      if (paragraph.length === 0) paragraphs.push(paragraph);
      paragraph.push(line);
    }
  }

  const last = paragraphs.at(-1);
  const final = paragraphs.length > 1 && last?.some((line) => TRAILER_LINE.test(line)) ? readParagraph(last) : [];
  let preceding: FooterLine[] = [];
  const before = paragraphs.at(-2);
  if (paragraphs.length > 2 && before !== undefined && final.length > 0 && final.every((entry) => attributionIssue(entry) === null)) {
    const previous = readParagraph(before);
    if (previous.some((entry) => specCandidate(entry) !== null)) preceding = previous;
  }

  const entries = [...preceding, ...final];
  const classified = entries.map((entry) => ({ entry, candidate: specCandidate(entry) }));
  const candidates = classified.flatMap(({ candidate }) => candidate === null ? [] : [candidate]);
  const first = candidates[0];
  const [, subjectTicket, base] = /^(\S+): renumber IDs colliding with (.+)$/s.exec(paragraphs[0]?.join(' ') ?? '') ?? [];
  const renumberCommit = candidates.length === 1 && first?.key === 'ticket' && first.id === subjectTicket
    && base !== undefined && isBranchName(base);
  const issues: { entry: FooterLine; reason: string }[] = [];
  for (const { entry, candidate } of classified) {
    // PIP-035 maps IDs alongside the ticket trailer. Only the spec trailer supplies evidence.
    if (renumberCommit && isRenumberTrailer(entry)) continue;
    const reason = candidate === null ? attributionIssue(entry)
      : candidate !== first ? 'multiple spec trailers'
        : candidate.id === null ? 'invalid spec trailer' : null;
    if (reason !== null) issues.push({ entry, reason });
  }
  const authorization: SpecTrailer<string> | null = issues.length === 0 && first?.id != null
    ? { ...first, id: first.id } : null;
  return { entries, candidates, issues, authorization };
}

/** Read the ticket from the footer alone, as in INS-022/R1 and PIP-020/R13. */
export function footerTicketId(message: string): string | undefined {
  const { authorization } = readCommitFooter(message);
  return authorization?.key === 'ticket' ? authorization.id : undefined;
}

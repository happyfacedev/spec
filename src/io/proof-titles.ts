export type ProofTitle = string | readonly string[];

const placeholder = /%[\p{L}%#$]|\$\{|\$[\p{ID_Start}_][\p{ID_Continue}$]*(?:\.[\p{ID_Continue}$]+)*/gu;

/** PIP-033/R2: fixed text between supported placeholders, or an ordinary literal. */
export function eachTitle(title: string): ProofTitle | undefined {
  const parts: string[] = [];
  let start = 0;
  for (const match of title.matchAll(placeholder)) {
    const token = match[0];
    if (token !== '%s' && (!token.startsWith('$') || token === '${' || token.includes('.'))) return;
    parts.push(title.slice(start, match.index));
    start = match.index + token.length;
  }
  return parts.length === 0 ? title : [...parts, title.slice(start)];
}

export function joinTitles(titles: readonly ProofTitle[]): ProofTitle {
  const parts = [''];
  for (const [i, title] of titles.entries()) {
    const [first, ...rest] = typeof title === 'string' ? [title] : title;
    const last = parts.length - 1;
    parts[last] = (parts[last] ?? '') + (i === 0 ? '' : ' ') + (first ?? '');
    parts.push(...rest);
  }
  return parts.length === 1 ? parts[0] ?? '' : parts;
}

/** Count suffix matches up to two, including different splits of placeholders or the group prefix. */
export function titleMatches(name: string, title: ProofTitle | undefined): number {
  if (title === undefined) return 0;
  if (typeof title === 'string') return Number(name === title || name.endsWith(' ' + title));

  const last = title.at(-1) ?? '';
  if (!name.endsWith(last)) return 0;
  let suffixes = new Uint8Array(name.length + 1);
  suffixes[name.length - last.length] = 1;
  for (let part = title.length - 2; part >= 0; part--) {
    const fixed = title[part] ?? '';
    const counts = new Uint8Array(name.length + 1);
    let ways = 0;
    for (let at = name.length - fixed.length; at >= 0; at--) {
      // The next fixed part may start immediately after this one, or after any placeholder text.
      ways = Math.min(2, ways + (suffixes[at + fixed.length] ?? 0));
      if (ways && name.startsWith(fixed, at)) counts[at] = ways;
    }
    suffixes = counts;
  }
  let matches = suffixes[0] ?? 0;
  for (let at = 1; at <= name.length && matches < 2; at++) {
    if (name[at - 1] === ' ') matches += suffixes[at] ?? 0;
  }
  return Math.min(2, matches);
}

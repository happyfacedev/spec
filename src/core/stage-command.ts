// FMT-002/R13: stage placeholders are shell words, not string interpolation.
type Placeholder = 'report' | 'base' | 'files' | 'testFiles';
interface Slot {
  readonly name: Placeholder;
  readonly start: number;
  readonly end: number;
  readonly quote?: "'" | '"';
}

const separator = (c: string) => c === '' || /[ \t\n;&|<>()]/.test(c);

export function stageCommandSlots(command: string, scenario = false): Slot[] | null {
  const slots: Slot[] = [];
  let word = false;
  let quote: '' | "'" | '"' | '\x60' | 'ansi-c' = '';
  for (let i = 0; i < command.length; i++) {
    const c = command[i] ?? '';
    const next = command[i + 1] ?? '';
    if (quote === '' && !word && c === '#') {
      const end = command.indexOf('\n', i);
      if (end < 0) break;
      i = end;
      continue;
    }
    if (c === '\\' && quote !== "'") {
      // Escaping a brace is not a way to write a placeholder.
      if (next === '{' && /^\{[A-Za-z_]\w*\}/.test(command.slice(i + 1))) return null;
      i++;
      if (next !== '\n') word = true;
      continue;
    }
    if (quote === '' && c === '$' && next === "'") {
      quote = 'ansi-c';
      word = true;
      i++;
      continue;
    }
    if (c === "'" || c === '"' || c === '\x60') {
      if (quote === c || (quote === 'ansi-c' && c === "'")) quote = '';
      else if (quote === '') quote = c;
      word = true;
      continue;
    }
    if (c === '$' && next === '{' && quote !== "'" && quote !== 'ansi-c') {
      // The opening brace belongs to a shell parameter expansion, not a placeholder.
      i++;
      word = true;
      continue;
    }
    if (c === '{') {
      const match = /^\{([A-Za-z_]\w*)\}/.exec(command.slice(i));
      if (match) {
        const name = match[1];
        const end = i + match[0].length;
        if (scenario && name === 'report') {
          if (quote === 'ansi-c' || quote === '\x60') return null;
          slots.push({ name, start: i, end, ...(quote ? { quote } : {}) });
        } else {
          if (word || quote !== '' || !separator(command[end] ?? '') ||
            (scenario ? name !== 'testFiles' : name !== 'report' && name !== 'base' && name !== 'files')) return null;
          slots.push({ name: name as Placeholder, start: i, end });
        }
        i = end - 1;
        word = true;
        continue;
      }
    }
    word = quote !== '' || !separator(c);
  }
  return slots.some((slot) => slot.name === 'report') &&
    (!scenario || slots.filter((slot) => slot.name === 'testFiles').length === 1) ? slots : null;
}

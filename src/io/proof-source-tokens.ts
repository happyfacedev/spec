// PIP-033: preserve regex literals as single tokens and distinguish them from division.
import { extname } from 'node:path';

const javascriptExtension = /^\.(?:[cm]?[jt]s|[jt]sx)$/;

/** PIP-033/R1: only these final extensions can supply proof source. */
export function testSourceExtension(path: string): string | undefined {
  const ext = extname(path).toLowerCase();
  return ext === '.dart' || javascriptExtension.test(ext) ? ext : undefined;
}

const quoted = /"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60/;
const wordsAndOperators = String.raw`[\p{L}\p{N}_$]+|===|!==|=>|\+\+|--|&&|\|\||\?\?`;
const comments = String.raw`/\*[\s\S]*?(?:\*/|$)|^#![^\r\n]*`;
const templatePart = /(?:\\[\s\S]|\$(?!\{)|[^\\$\x60])*(\$\{|\x60)/y;
const identifierSource = String.raw`[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*`;
const simpleSubstitution = new RegExp(String.raw`\s*` + identifierSource +
  String.raw`(?:\s*(?:\?\.|\.)\s*` + identifierSource + String.raw`)*\s*\}`, 'uy');
const regexLiteral = /\/(?:\\[^\r\n\u2028\u2029]|\[(?:\\[^\r\n\u2028\u2029]|[^\]\\\r\n\u2028\u2029])*\]|[^[/\\\r\n\u2028\u2029])+\/[$\p{ID_Continue}\u200c\u200d]*/uy;
const jsxTag = /<(?:>|\/|[A-Za-z_$][\w$.:-]*(?=[\s/>]))/y;
const lineBreak = /[\r\n\u2028\u2029]/;
export const identifier = new RegExp('^' + identifierSource + '$', 'u');
export const punctuator = /^(?:[!%&()*+,\-./:;<=>?[\]^{|}~#@\\]|===|!==|=>|\+\+|--|&&|\|\||\?\?|\?\.|\.\.\.|\/=)$/;

/** Search raw text at each quote, since an uncertain region may swallow a later opening quote. */
export function quotedSpans(source: string): string[] {
  const spans = new RegExp('(?=(' + quoted.source + '))', 'gu');
  return Array.from(source.matchAll(spans), (match) => match[1] ?? '');
}

type Position = 'statement' | 'operand' | 'value' | 'unknown';
type Frame = {
  close: string;
  after: Position;
  kind: 'block' | 'object' | 'expression' | 'control';
  body?: Position;
  forHeader?: boolean;
  caseQuestions?: number;
};

const controls = new Set(['if', 'while', 'for', 'with', 'switch', 'catch']);
const statementKeywords = new Set(['else', 'do', 'try', 'finally', 'break', 'continue', 'debugger']);
const operandKeywords = new Set(['case', 'delete', 'in', 'instanceof', 'new', 'return', 'throw', 'typeof', 'void']);
const operandOperators = new Set(['=', '===', '!==', '=>', ',', '?', '...', '~', '+', '-', '*', '%', '&', '|', '^', '&&', '||', '??', '<', '>', '/', '/=']);

class JavascriptContext {
  position: Position = 'statement';
  private readonly frames: Frame[] = [];
  private readonly functions = new Map<number, Position>();
  private readonly classes = new Map<number, Position>();
  private closed: Frame | undefined;
  private beforePrevious: Position = 'unknown';

  advance(code: readonly string[], token: string, newline: boolean) {
    const previous = code.at(-1) ?? '';
    const property = previous === '.' || previous === '?.';
    const closed = this.closed;
    this.closed = undefined;
    const before = this.position;
    this.position = this.after(code, token, previous, property, closed, newline);
    this.beforePrevious = before;
  }

  private after(code: readonly string[], token: string, previous: string, property: boolean, closed: Frame | undefined, newline: boolean): Position {
    const frame = this.frames.at(-1);
    const position = this.position;
    const depth = this.frames.length;
    if (token === '(') {
      const beforeHead = previous === 'await' && code.at(-2) === 'for' ? 'for' : previous;
      const headAt = code.length - (beforeHead === previous ? 1 : 2);
      const headPrefix = code[headAt - 1];
      const control = controls.has(beforeHead) && headPrefix !== '.' && headPrefix !== '?.';
      let fn = code.length - 1;
      if (previous !== 'function' && identifier.test(previous)) fn--;
      if (code[fn] === '*') fn--;
      const body = this.functions.get(fn);
      this.frames.push(control
        ? { close: ')', kind: 'control', after: 'statement', forHeader: beforeHead === 'for' }
        : { close: ')', kind: 'expression', after: 'value', ...(body === undefined ? {} : { body }) });
      return 'operand';
    }
    if (token === '[') {
      this.frames.push({ close: ']', kind: 'expression', after: 'value' });
      return 'operand';
    }
    if (token === '{') {
      const classBody = this.classes.get(depth);
      this.classes.delete(depth);
      const blockAfter = classBody ?? closed?.body ?? this.blockEnd(previous, frame, closed, newline);
      this.frames.push(blockAfter === undefined
        ? { close: '}', kind: 'object', after: 'value' }
        : { close: '}', kind: 'block', after: blockAfter });
      return blockAfter === undefined ? 'operand' : 'statement';
    }
    if (token === ')' || token === ']' || token === '}') {
      if (frame?.close !== token) return 'unknown';
      this.closed = this.frames.pop();
      this.classes.delete(depth);
      return frame.after;
    }
    if (token === ';') {
      this.classes.delete(depth);
      return frame?.forHeader ? 'operand' : this.statementScope() ? 'statement' : 'unknown';
    }
    if (token === ':') {
      if (frame?.caseQuestions !== undefined) {
        if (frame.caseQuestions > 0) {
          frame.caseQuestions--;
          return 'operand';
        }
        delete frame.caseQuestions;
        return 'statement';
      }
      return this.beforePrevious === 'statement' && identifier.test(previous) ? 'statement' : 'operand';
    }
    if (token === '?' && frame?.caseQuestions !== undefined) frame.caseQuestions++;
    if (token === '!' || token === '++' || token === '--') return position === 'value' && !newline ? 'value' : 'operand';
    if (operandOperators.has(token)) return 'operand';
    if (token === '.' || token === '?.') return 'unknown';
    if (!property) {
      if (token === 'function' || token === 'class') {
        const declaration = position === 'statement' || previous === 'export' || previous === 'default' ||
          (previous === 'async' && (this.beforePrevious === 'statement' || code.at(-2) === 'default')) ||
          (newline && (position === 'value' || previous === 'return') && this.statementScope());
        const after = declaration ? 'statement' : position === 'operand' || previous === 'async' ? 'value' : 'unknown';
        if (token === 'class') this.classes.set(depth, after);
        else this.functions.set(code.length, after);
      }
      if (token === 'default' && previous === 'export') return 'operand';
      if (frame?.kind === 'block' && (token === 'case' || token === 'default')) frame.caseQuestions = 0;
      if (!newline && position === 'statement' && (previous === 'break' || previous === 'continue') && identifier.test(token)) return 'statement';
      if (statementKeywords.has(token)) return 'statement';
      if (operandKeywords.has(token) || (token === 'of' && frame?.forHeader && position === 'value')) return 'operand';
      if (token === 'await' || token === 'yield') return 'unknown';
    }
    const literal = /^\p{N}/u.test(token) || (token.length > 1 && /^['"`/]/.test(token));
    return identifier.test(token) || literal ? 'value' : 'unknown';
  }

  private statementScope(): boolean {
    const frame = this.frames.at(-1);
    return frame === undefined || frame.kind === 'block';
  }

  private blockEnd(previous: string, frame: Frame | undefined, closed: Frame | undefined, newline: boolean): Position | undefined {
    if (this.position === 'statement' || previous === '=>' || previous === 'catch' || previous === 'export' || previous === 'import') return 'statement';
    if (newline && previous === 'return' && this.position === 'operand') return 'statement';
    if (closed?.close === ')') {
      if (frame?.kind === 'object') return 'unknown'; // A method body ends inside the object.
      if (newline && this.statementScope()) return 'statement';
      return 'unknown'; // May be a method or a declaration with syntax outside this scanner.
    }
    if (this.position === 'value' && newline && this.statementScope()) return 'statement';
    return this.position === 'operand' ? undefined : 'unknown';
  }
}

function templateEnd(source: string, ext: string, start: number, nested: boolean): number | undefined {
  let at = start + 1;
  while (at < source.length) {
    templatePart.lastIndex = at;
    const part = templatePart.exec(source)?.[1];
    if (part === undefined) return;
    at = templatePart.lastIndex;
    if (part === '`') return at;
    if (nested) {
      // Only a bare identifier or property path is supported in a nested substitution.
      simpleSubstitution.lastIndex = at;
      if (!simpleSubstitution.test(source)) return;
      at = simpleSubstitution.lastIndex;
    } else {
      const { end, unverifiable } = scan(source, ext, at, true);
      if (unverifiable) return;
      at = end;
    }
  }
}

function scan(source: string, ext: string, start: number, substitution: boolean): { code: string[]; unverifiable: boolean; end: number } {
  const js = javascriptExtension.test(ext);
  const jsx = /^\.(?:[cm]?js|[jt]sx)$/.test(ext);
  const context = js ? new JavascriptContext() : undefined;
  if (context && substitution) context.position = 'operand';
  const lineComment = js ? String.raw`//[^\r\n\u2028\u2029]*` : String.raw`//[^\r\n]*`;
  const extraOperators = js ? String.raw`|\?\.(?![0-9])|\.\.\.` : '';
  const tokenAt = new RegExp(String.raw`\s+|` + lineComment + '|' + comments + '|' + quoted.source + '|' +
    wordsAndOperators + extraOperators + String.raw`|[\s\S]`, 'uy');
  tokenAt.lastIndex = start;
  const code: string[] = [];
  let unverifiable = false;
  let previousEnd = start;
  let braceDepth = 0;
  while (tokenAt.lastIndex < source.length) {
    const at = tokenAt.lastIndex;
    let token = tokenAt.exec(source)?.[0];
    if (token === undefined) break;
    if (/^\s/.test(token) || token.startsWith('//') || token.startsWith('/*') || token.startsWith('#!')) continue;
    if (context && token.startsWith('`')) {
      const end = templateEnd(source, ext, at, substitution);
      if (end === undefined) unverifiable = true;
      else {
        token = source.slice(at, end);
        tokenAt.lastIndex = end;
      }
    } else if (context && token === '/') {
      if (context.position === 'value') {
        if (source[at + 1] === '=') {
          token = '/=';
          tokenAt.lastIndex++;
        }
      } else {
        regexLiteral.lastIndex = at;
        const literal = regexLiteral.exec(source)?.[0];
        if (literal === undefined || context.position === 'unknown') unverifiable = true;
        if (literal !== undefined) {
          token = literal;
          tokenAt.lastIndex = regexLiteral.lastIndex;
        }
      }
    } else if (jsx && token === '<' && (context?.position !== 'value' || source[at + 1] === '/')) {
      jsxTag.lastIndex = at;
      if (jsxTag.test(source)) unverifiable = true;
    }
    if (substitution) {
      // These may hide a brace in a string, JSX, or a legacy JavaScript line comment.
      if (unverifiable || token === '"' || token === "'" || (jsx && token === '<') ||
        source.startsWith('<!--', at) || source.startsWith('-->', at)) break;
      if (token === '{') braceDepth++;
      if (token === '}') {
        if (braceDepth === 0) return { code, unverifiable, end: tokenAt.lastIndex };
        braceDepth--;
      }
    }
    context?.advance(code, token, lineBreak.test(source.slice(previousEnd, at)));
    code.push(token);
    previousEnd = tokenAt.lastIndex;
  }
  return { code, unverifiable: unverifiable || substitution, end: tokenAt.lastIndex };
}

export function sourceTokens(source: string, ext: string): { code: string[]; unverifiable: boolean } {
  const { code, unverifiable } = scan(source, ext, 0, false);
  return { code, unverifiable };
}

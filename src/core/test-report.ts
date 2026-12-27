// Test results from any stack: vitest/jest JSON, the Dart/Flutter JSON event stream, or JUnit XML
// (pytest --junitxml, Go via go-junit-report, Gradle/Maven, .NET, most CI runners). Names link
// tests to scenarios.
import { z } from 'zod';

export type TestStatus = 'passed' | 'failed' | 'skipped';

export type TestFailureKind = 'assertion' | 'error';

export interface TestIdentity {
  readonly kind: 'file' | 'suite';
  readonly name: string;
  /** A reported file resolved at the end of its run; null if outside the project or unresolvable. */
  readonly path?: string | null;
  /** Resolved outside the project during a proof run, rather than missing or unresolvable. */
  readonly outside?: true;
  /** Eligible paths when the reported file declares direct partition suite imports. */
  readonly suitePaths?: readonly string[];
}

export interface ReportEntry {
  readonly identity?: TestIdentity;
  readonly failed: boolean;
  readonly independent?: true;
  readonly messages?: readonly string[];
}

const identityOf = (kind: TestIdentity['kind'], name: string | undefined): TestIdentity | undefined =>
  name?.trim() ? { kind, name } : undefined;

export interface TestCase {
  readonly name: string;
  readonly status: TestStatus;
  readonly identity?: TestIdentity;
  readonly fullName?: string;
  readonly ancestorTitles?: readonly string[];
  /** Failed tests only, when the report tells a failed check from an error raised. */
  readonly failureKind?: TestFailureKind;
  /** Failed tests only: the first non-blank line of the failure's message, when the report gives one. */
  readonly firstErrorLine?: string;
  /** As the report holds it, only from a parse asked to explain failures. */
  readonly failure?: TestFailureText;
  /** Failed tests of a `spec test` given IDs only (PIP-063/R5). */
  readonly failureMessage?: string;
  readonly failureFrame?: string;
}

export interface TestFailureText {
  readonly message?: string;
  /** The stack, where the report keeps it apart from the message. */
  readonly stack?: string;
}

const firstLine = (s: string | undefined): string | undefined => s?.split('\n').map((l) => l.trim()).find((l) => l !== '');

/** The failure fields of a test, left out when there is nothing to say. */
const failureFields = (kind: TestFailureKind | undefined, message: string | undefined): Pick<TestCase, 'failureKind' | 'firstErrorLine'> => {
  const line = firstLine(message);
  return { ...(kind === undefined ? {} : { failureKind: kind }), ...(line === undefined ? {} : { firstErrorLine: line }) };
};

export type TestLoadSample = readonly [number, number];

const FULL_RUN_REASONS = [
  'config edit', 'fullSuiteGlobs match', 'no retained report', 'selection above maxSelectedShare', 'unavailable evidence',
] as const;

export type FullRunReason = (typeof FULL_RUN_REASONS)[number];

export function isFullRunReason(value: unknown): value is FullRunReason {
  return FULL_RUN_REASONS.some((reason) => reason === value);
}

export interface TestRun {
  /** Exit code of the test command; null when it could not run or was killed without one. */
  readonly exitCode: number | null;
  readonly tests: readonly TestCase[];
  /** Why there are no results, including when the run ended early. */
  readonly error: string | null;
  /** Execution time, or zero when launch is refused after repeated turn losses. Older kept runs may omit it. */
  readonly elapsedSeconds?: number;
  readonly limitSeconds?: number;
  readonly startLoad?: TestLoadSample | null;
  readonly endLoad?: TestLoadSample | null;
  readonly loadWaitSeconds?: number;
  readonly fileDurations?: Readonly<Record<string, number>>;
  /** Why a stage-tree or proof invocation used the unfiltered command. */
  readonly fullRunReason?: FullRunReason;
  /** No usable result because the command or report ended early. */
  readonly endedEarly?: true;
  /** Failed files or suites with a diagnostic, including summaries of failed assertions. */
  readonly failedFiles?: readonly FailedFile[];
  /** A file or suite failed independently of any failed assertion, with or without a diagnostic. */
  readonly suiteExecutionFailed?: true;
  /** The last non-blank lines of the test command's output, stderr then stdout, trimmed. */
  readonly outputTail?: readonly string[];
  readonly entries?: readonly ReportEntry[];
  readonly rerun?: TestRun;
  readonly retryTargets?: readonly number[];
  /** New failures on a rerun are diagnostics, not part of the original test inventory. */
  readonly newFailures?: readonly TestCase[];
}

/** The files and suites a run marks failed as a whole, under every identity it gives them. */
export function failedWhole(run: TestRun): TestIdentity[] {
  const entries = run.entries ?? [];
  return [
    ...entries.flatMap((entry) => entry.independent && entry.identity ? [entry.identity] : []),
    ...(run.failedFiles ?? []).map(({ name }): TestIdentity => entries.find(({ identity }) =>
      identity?.name === name || identity?.path === name)?.identity ?? { kind: 'file', name }),
  ];
}

/** Whether a usable report and its command both say the run passed. */
export function testRunPassed(run: TestRun | null): boolean {
  return run !== null && run.error === null && run.exitCode === 0
    && !run.tests.some((t) => t.status === 'failed') && !run.newFailures?.length
    && !run.suiteExecutionFailed && !run.entries?.some((entry) => entry.failed) && (run.failedFiles?.length ?? 0) === 0;
}

const lineBreakEscape: Readonly<Record<string, string>> = { '\r': '\\r', '\n': '\\n', '\u2028': '\\u2028', '\u2029': '\\u2029' };
export const singleLineDiagnostic = (text: string): string => text.replace(/[\r\n\u2028\u2029]/g, (c) => lineBreakEscape[c] ?? c);

export const terminalLine = (text: string): string => text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) =>
  c === '\n' ? '\\n' : c === '\r' ? '\\r' : `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`);

const validSeconds = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
export const displaySeconds = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 3 });

export function testTimingLine({ elapsedSeconds, limitSeconds }: TestRun, suffix = ''): string {
  return validSeconds(elapsedSeconds) && validSeconds(limitSeconds)
    ? `ran ${displaySeconds.format(elapsedSeconds)}s of a ${displaySeconds.format(limitSeconds)}s limit${suffix}\n`
    : '';
}

export const displayTestLoad = (load: TestLoadSample): string => load.map((average) => average.toFixed(2)).join('/');

function validTestLoad(load: unknown): load is TestLoadSample {
  return Array.isArray(load) && load.length === 2 && load.every(validSeconds);
}

export function testStartLoadLine(run: TestRun): string {
  const load = run.startLoad;
  return validTestLoad(load) ? `test start load ${displayTestLoad(load)}\n` : '';
}

export function slowFileNotices({ fileDurations, limitSeconds }: TestRun): string {
  if (fileDurations === undefined || !validSeconds(limitSeconds)) return '';
  return Object.entries(fileDurations)
    .filter(([, seconds]) => seconds > limitSeconds / 2)
    .map(([file, seconds]) => `${terminalLine(file)} took ${displaySeconds.format(seconds)}s, more than half of the ${displaySeconds.format(limitSeconds)}s test limit; split it\n`)
    .join('');
}

function recordFileDuration(files: Map<string, number>, path: string | undefined, seconds: number): void {
  if (path && validSeconds(seconds) && seconds > (files.get(path) ?? -1)) files.set(path, seconds);
}

function fileTiming(files: Map<string, number>): Pick<TestRun, 'fileDurations'> {
  return files.size === 0 ? {} : { fileDurations: Object.fromEntries(files) };
}

export const flakyNotices = (names: readonly string[]): string =>
  names.map((name) => `flaky: ${terminalLine(name)} failed, then passed on the rerun\n`).join('');

export const failedFileDiagnostic = (file: FailedFile): string => file.name + ': ' + file.message;

export interface FailedFile {
  /** The file's name as the report gives it. */
  readonly name: string;
  /** The first non-blank line of its message. */
  readonly message: string;
}

const JestJson = z.object({
  wasInterrupted: z.unknown().optional(),
  runExecError: z.unknown().optional(),
  testResults: z.array(
    z.object({
      name: z.string().optional(),
      status: z.string().optional(),
      message: z.string().optional(),
      startTime: z.unknown().optional(),
      endTime: z.unknown().optional(),
      assertionResults: z.array(
        z.object({
          title: z.string(),
          fullName: z.string().optional(),
          ancestorTitles: z.array(z.string()).optional(),
          status: z.string(),
          failureDetails: z.array(z.unknown()).optional(),
          failureMessages: z.array(z.unknown()).optional(),
        }),
      ),
    }),
  ),
});

const statusOf = (s: string): TestStatus => (s === 'passed' ? 'passed' : s === 'failed' ? 'failed' : 'skipped');

interface ParsedResults extends Pick<TestRun, 'fileDurations'> {
  tests: TestCase[];
  failedFiles?: FailedFile[];
  entries?: ReportEntry[];
  suiteExecutionFailed?: true;
}

type ParsedReport = ParsedResults | { error: string; endedEarly?: true };

const earlyEnd = (error: string): ParsedReport => ({ error, endedEarly: true });

const entities: Readonly<Record<string, string>> = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };
const decode = (s: string) => s.replace(/&(quot|apos|lt|gt|amp|#x[\da-fA-F]+|#\d+);/g, (ref, entity: string) => {
  if (entity.startsWith('#')) {
    const point = entity.startsWith('#x') ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return point <= 0x10ffff ? String.fromCodePoint(point) : ref;
  }
  return entities[entity] ?? ref;
});

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** PIP-063/R5: a Flutter error that only points to the logs is told by the first exception the test printed. */
function dartFailure(error: string | undefined, stack: string | undefined, printed: readonly string[]): TestFailureText {
  if (error?.startsWith('Test failed. See exception logs above.')) {
    const text = printed.join('\n');
    const header = /^The following .*\bwas thrown\b.*\n/m.exec(text);
    if (header) {
      // A bar closes each exception: what follows it belongs to a later one.
      const [own = ''] = text.slice(header.index + header[0].length).split(/^═+$/m);
      const [message = '', ...rest] = own.split('\n\n');
      // Before its stack, an exception can also name where the failing widget was built.
      const after = rest.join('\n\n');
      return { message, stack: after.slice(Math.max(after.indexOf('When the exception was thrown, this was the stack:'), 0)) };
    }
  }
  return { ...(error === undefined ? {} : { message: error }), ...(stack?.trim() ? { stack } : {}) };
}

/**
 * The Dart test runner's JSON protocol, one event per line: `dart test --reporter json`, and
 * `flutter test --machine`. Flutter can print package output before the first event.
 */
function parseDartEvents(text: string, captured: boolean, explain: boolean): ParsedReport | null {
  const names = new Map<number, { name: string; suite: number | undefined }>();
  const suites = new Map<number, string>();
  const starts = new Map<number, number>();
  const spans = new Map<number, { start: number; end: number }>();
  const testSuites: (number | undefined)[] = [];
  const tests: TestCase[] = [];
  const messages = new Map<number, string>();
  const stacks = new Map<number, string>();
  const printed = new Map<number, string[]>();
  const loadFailures: { name: string; suite: number | undefined; message: string | undefined }[] = [];
  let last: Record<string, unknown> | null = null;
  for (const line of text.split('\n')) {
    if (!line.trimStart().startsWith('{')) continue;
    let e: unknown;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (!record(e)) continue;
    if (last === null && !('protocolVersion' in e) && e.type !== 'start' && e.type !== 'testStart' && e.type !== 'suite') continue;
    last = e;
    if (e.type === 'suite' && record(e.suite) && typeof e.suite.id === 'number' && typeof e.suite.path === 'string') {
      suites.set(e.suite.id, e.suite.path);
    }
    if (e.type === 'testStart' && record(e.test) && typeof e.test.id === 'number') {
      names.set(e.test.id, { name: typeof e.test.name === 'string' ? e.test.name : '', suite: typeof e.test.suiteID === 'number' ? e.test.suiteID : undefined });
      if (validSeconds(e.time)) starts.set(e.test.id, e.time);
      else starts.delete(e.test.id);
    }
    if (e.type === 'error' && typeof e.testID === 'number' && typeof e.error === 'string' && !messages.has(e.testID)) {
      messages.set(e.testID, e.error);
      if (typeof e.stackTrace === 'string') stacks.set(e.testID, e.stackTrace);
    }
    if (explain && e.type === 'print' && typeof e.testID === 'number' && typeof e.message === 'string') {
      const lines = printed.get(e.testID);
      if (lines) lines.push(e.message);
      else printed.set(e.testID, [e.message]);
    }
    if (e.type === 'testDone' && typeof e.testID === 'number') {
      const started = names.get(e.testID);
      const start = starts.get(e.testID);
      starts.delete(e.testID);
      if (started?.suite !== undefined && start !== undefined && validSeconds(e.time) && e.time >= start) {
        const previous = spans.get(started.suite);
        spans.set(started.suite, {
          start: Math.min(start, previous?.start ?? start),
          end: Math.max(e.time, previous?.end ?? e.time),
        });
      }
      const name = started?.name ?? '';
      const failed = e.result === 'failure' || e.result === 'error';
      // Only a failed runner-internal test (such as loading a file) is listed.
      if (e.hidden === true && !failed) continue;
      if (captured && failed && name.startsWith('loading ')) {
        const file = name.slice('loading '.length);
        // The runner does not hide a failed load. Its row names the suite's own path, unlike a test called "loading …".
        if (e.hidden === true || (started?.suite !== undefined && suites.get(started.suite) === file)) {
          loadFailures.push({ name: file, suite: started?.suite, message: firstLine(messages.get(e.testID)) });
        }
      }
      testSuites.push(started?.suite);
      if (failed) {
        tests.push({
          name, status: 'failed', ...failureFields(e.result === 'error' ? 'error' : 'assertion', messages.get(e.testID)),
          ...(explain ? { failure: dartFailure(messages.get(e.testID), stacks.get(e.testID), printed.get(e.testID) ?? []) } : {}),
        });
      } else tests.push({ name, status: e.skipped === true ? 'skipped' : 'passed' });
    }
  }
  if (last === null) return null;
  if (last.type !== 'done') return earlyEnd('the Dart or Flutter report has no final "done" event');
  if (last.success === null) return earlyEnd('the Dart test runner closed before all tests completed');
  const durations = new Map<string, number>();
  for (const [suite, { start, end }] of spans) recordFileDuration(durations, suites.get(suite), (end - start) / 1000);
  const entries = loadFailures.flatMap(({ name, suite, message }): ReportEntry[] => {
    const identity = identityOf('file', (suite === undefined ? undefined : suites.get(suite)) ?? name);
    return identity ? [{ identity, failed: true, independent: true, ...(message === undefined ? {} : { messages: [message] }) }] : [];
  });
  return { ...fileTiming(durations), ...(entries.length ? { entries } : {}), tests: tests.map((test, i) => {
    const suite = testSuites[i];
    const identity = suite === undefined ? undefined : identityOf('file', suites.get(suite));
    return identity ? { ...test, identity } : test;
  }) };
}

/** The index after the end of a markup construct that starts at `i` and ends with `close`, or -1. */
function endOf(xml: string, i: number, skip: number, close: string): number {
  const at = xml.indexOf(close, i + skip);
  return at < 0 ? -1 : at + close.length;
}

/**
 * The index after a comment or processing instruction at `i`, else -1. With `doctype`, a doctype
 * (and its bracketed internal subset) counts too.
 */
function skipMisc(xml: string, i: number, doctype: boolean): number {
  if (xml.startsWith('<!--', i)) return endOf(xml, i, 4, '-->');
  if (xml.startsWith('<?', i)) return endOf(xml, i, 2, '?>');
  if (doctype && /^<!DOCTYPE\b/i.test(xml.slice(i, i + 9))) {
    let depth = 0;
    let quote = '';
    for (let j = i + 9; j < xml.length; j++) {
      const c = xml[j];
      // A bracket or ">" inside a quoted literal (an entity value, say) is text.
      if (quote !== '') {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '<' && (xml.startsWith('<!--', j) || xml.startsWith('<?', j))) {
        // A quote inside a comment or instruction of the subset opens no literal.
        const end = xml.startsWith('<!--', j) ? endOf(xml, j, 4, '-->') : endOf(xml, j, 2, '?>');
        if (end < 0) return -1;
        j = end - 1;
      } else if (c === '[') depth++;
      else if (c === ']') depth--;
      else if (c === '>' && depth <= 0) return j + 1;
    }
  }
  return -1;
}

/** The index after whitespace at `i`. */
function skipSpace(xml: string, i: number): number {
  let j = i;
  while (j < xml.length && /\s/.test(xml[j] ?? '')) j++;
  return j;
}

interface XmlTag {
  name: string;
  attrs: string;
  contentStart: number;
  result?: Omit<TestCase, 'name'>;
  suiteFailed?: true;
  suiteMessages?: string[];
}

function attribute(tag: XmlTag, key: 'name' | 'message' | 'file' | 'time'): string | undefined {
  for (const m of tag.attrs.matchAll(/\s+([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    if (m[1] === key) return decode(m[2] ?? m[3] ?? '');
  }
  return undefined;
}

function xmlText(xml: string, tag: XmlTag, end: number): string {
  return xml.slice(tag.contentStart, end).replace(/<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[^>]*>|[^<]+/g,
    (part, cdata: string | undefined) => cdata ?? (part.startsWith('<') ? '' : decode(part)));
}

function xmlFailureMessage(xml: string, tag: XmlTag, end: number): string | undefined {
  return firstLine(attribute(tag, 'message')) ?? firstLine(xmlText(xml, tag, end));
}

function junitFailure(xml: string, tag: XmlTag, end: number): TestFailureText {
  const message = attribute(tag, 'message');
  const body = xmlText(xml, tag, end);
  // go-junit-report puts "Failed" in the attribute and the runner's own text in the body.
  if (message === undefined || firstLine(message) === undefined || message === 'Failed') return { message: body };
  return { message, ...(body.trim() === '' ? {} : { stack: body }) };
}

/** Reads only one complete JUnit document; a known root that never closes is an early end. */
function parseJUnit(xml: string, selection: boolean, explain: boolean): ParsedReport {
  const invalid = { error: 'the XML test report is not a complete JUnit report' };
  const cutoff = () => earlyEnd('the JUnit report ended before its root element closed');
  let i = skipSpace(xml, 0);
  for (;;) {
    const next = skipMisc(xml, i, true);
    if (next < 0) break;
    i = skipSpace(xml, next);
  }
  if (!/^<testsuites?(?=[\s/>]|$)/.test(xml.slice(i, i + 12))) return invalid;
  const stack: XmlTag[] = [];
  const tests: TestCase[] = [];
  const failedFiles: FailedFile[] = [];
  const entries: ReportEntry[] = [];
  const durations = new Map<string, number>();
  let suiteExecutionFailed: true | undefined;
  const suiteIdentity = (suite: XmlTag | undefined, test?: XmlTag): TestIdentity | undefined => {
    if (!suite) return undefined;
    const file = selection ? (test && attribute(test, 'file')) ?? attribute(suite, 'file') : undefined;
    const identity = identityOf('suite', attribute(suite, 'name') ?? file);
    return identity && file ? { ...identity, path: file } : identity;
  };
  const closeTag = (tag: XmlTag, end: number) => {
    const parent = stack.at(-1);
    if (tag.name === 'testcase') {
      const name = attribute(tag, 'name');
      const suite = stack.findLast((entry) => entry.name === 'testsuite');
      const identity = suiteIdentity(suite, tag);
      if (name !== undefined) tests.push({ name, ...(tag.result ?? { status: 'passed' }), ...(identity ? { identity } : {}) });
    } else if (tag.name === 'error' || tag.name === 'failure') {
      if (parent?.name === 'testcase' && parent.result?.status !== 'failed') {
        parent.result = {
          status: 'failed', ...failureFields(tag.name === 'error' ? 'error' : 'assertion', xmlFailureMessage(xml, tag, end)),
          ...(explain ? { failure: junitFailure(xml, tag, end) } : {}),
        };
      } else if (parent?.name === 'testsuite') {
        suiteExecutionFailed = true;
        parent.suiteFailed = true;
        const name = attribute(parent, 'name');
        const message = xmlFailureMessage(xml, tag, end);
        if (message !== undefined) {
          (parent.suiteMessages ??= []).push(message);
          if (name !== undefined) failedFiles.push({ name, message });
        }
      }
    } else if (tag.name === 'testsuite') {
      const time = attribute(tag, 'time')?.trim();
      if (time && /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(time)) {
        recordFileDuration(durations, attribute(tag, 'file'), Number(time));
      }
      const identity = suiteIdentity(tag);
      entries.push({
        ...(identity ? { identity } : {}),
        failed: tag.suiteFailed === true,
        ...(tag.suiteFailed ? { independent: true } : {}),
        ...(tag.suiteMessages ? { messages: tag.suiteMessages } : {}),
      });
    } else if (tag.name === 'skipped' && parent?.name === 'testcase' && parent.result === undefined) {
      parent.result = { status: 'skipped' };
    }
  };

  while (i < xml.length) {
    if (xml[i] !== '<') {
      i = xml.indexOf('<', i);
      if (i < 0) return cutoff();
      continue;
    }
    if (xml.startsWith('<![CDATA[', i)) {
      i = endOf(xml, i, 9, ']]>');
    } else if (xml.startsWith('<!--', i) || xml.startsWith('<?', i)) {
      i = skipMisc(xml, i, false);
    } else if (xml.startsWith('</', i)) {
      const end = xml.indexOf('>', i + 2);
      if (end < 0) return cutoff();
      const tag = stack.pop();
      if (tag === undefined || xml.slice(i + 2, end).trimEnd() !== tag.name) return invalid;
      closeTag(tag, i);
      i = end + 1;
    } else {
      const name = /^<([^\s>/!?]+)/.exec(xml.slice(i, i + 256))?.[1];
      if (name === undefined) return ['<![CDATA[', '<!--', '<?'].some((prefix) => prefix.startsWith(xml.slice(i))) ? cutoff() : invalid;
      // The tag ends at the first ">" outside a quoted attribute value.
      const attrsStart = i + 1 + name.length;
      let j = attrsStart;
      let quote = '';
      while (j < xml.length && (quote !== '' || xml[j] !== '>')) {
        const c = xml[j] ?? '';
        if (quote === '' && (c === '"' || c === "'")) quote = c;
        else if (c === quote) quote = '';
        j++;
      }
      if (j >= xml.length) return cutoff();
      const selfClosing = xml[j - 1] === '/';
      const tag = { name, attrs: xml.slice(attrsStart, selfClosing ? j - 1 : j), contentStart: j + 1 };
      if (selfClosing) closeTag(tag, j + 1);
      else stack.push(tag);
      i = j + 1;
    }
    if (i < 0) return cutoff();
    if (stack.length === 0) {
      // The root has closed: only whitespace, comments and instructions may follow.
      i = skipSpace(xml, i);
      while (i < xml.length) {
        const next = skipMisc(xml, i, false);
        if (next < 0) return invalid;
        i = skipSpace(xml, next);
      }
      return { tests, ...fileTiming(durations), ...(entries.length ? { entries } : {}), ...(failedFiles.length > 0 ? { failedFiles } : {}), ...(suiteExecutionFailed ? { suiteExecutionFailed } : {}) };
    }
  }
  return cutoff();
}

/** Reads a report file's text in whichever supported format it is. */
export function parseTestReport(text: string, proof = false, selection = false, explain = false): ParsedReport {
  const t = text.trimStart();
  if (t.startsWith('<')) return parseJUnit(t, selection, explain);
  // Parse complete JSON first so a test name or nested property cannot be mistaken for a Dart event.
  let raw: unknown;
  try {
    raw = JSON.parse(t);
  } catch {
    return parseDartEvents(t, proof || selection, explain) ?? (t.startsWith('{') || t.startsWith('[')
      ? earlyEnd('the report is cut off or is not valid JSON')
      : { error: 'the test report is neither JSON nor JUnit XML' });
  }
  const r = JestJson.safeParse(raw);
  if (!r.success) return parseDartEvents(t, proof || selection, explain) ?? { error: 'the JSON test report is not in the vitest/jest or Dart format' };
  if (r.data.wasInterrupted === true) return earlyEnd('Jest marked the test run interrupted (wasInterrupted)');
  if (record(r.data.runExecError)) {
    const message = typeof r.data.runExecError.message === 'string' ? firstLine(r.data.runExecError.message) : undefined;
    return earlyEnd(`the test report contains a run execution error (runExecError)${message === undefined ? '' : ': ' + message}`);
  }
  const failedFiles = r.data.testResults.flatMap((f): FailedFile[] => {
    const message = f.status === 'failed' ? firstLine(f.message) : undefined;
    return message === undefined || f.name === undefined ? [] : [{ name: f.name, message }];
  });
  const entries = r.data.testResults.map((file): ReportEntry => {
    const identity = identityOf('file', file.name);
    const failed = file.status === 'failed';
    const message = failed ? firstLine(file.message) : undefined;
    return {
      ...(identity ? { identity } : {}),
      failed,
      ...(failed && !file.assertionResults.some((a) => a.status === 'failed') ? { independent: true } : {}),
      ...(message === undefined ? {} : { messages: [message] }),
    };
  });
  const durations = new Map<string, number>();
  for (const { name, startTime, endTime } of r.data.testResults) {
    if (validSeconds(startTime) && validSeconds(endTime)) recordFileDuration(durations, name, (endTime - startTime) / 1000);
  }
  return {
    ...fileTiming(durations),
    ...(failedFiles.length > 0 ? { failedFiles } : {}),
    ...(entries.length ? { entries } : {}),
    ...(entries.some((entry) => entry.independent) ? { suiteExecutionFailed: true } : {}),
    tests: r.data.testResults.flatMap((f) => {
      const identity = identityOf('file', f.name);
      return f.assertionResults.map((a): TestCase => {
        const status = statusOf(a.status);
        return {
          name: a.title, status, ...(identity ? { identity } : {}),
          ...(a.fullName ? { fullName: a.fullName } : {}),
          ...(a.ancestorTitles ? { ancestorTitles: a.ancestorTitles } : {}),
          ...(status === 'failed' ? jestFailure(a.failureDetails, a.failureMessages, explain) : {}),
        };
      });
    }),
  };
}

/** vitest/jest: the failure's type name is its failureDetails name, else the name that starts its message. */
function jestFailure(details: readonly unknown[] | undefined, messages: readonly unknown[] | undefined, explain: boolean): Pick<TestCase, 'failureKind' | 'firstErrorLine' | 'failure'> {
  const message = typeof messages?.[0] === 'string' ? messages[0] : undefined;
  const d = details?.[0];
  const named = typeof d === 'object' && d !== null && 'name' in d && typeof d.name === 'string' && d.name !== '' ? d.name : undefined;
  const typeName = named ?? (message === undefined ? undefined : /^\s*([A-Za-z_$][\w$.]*)(?:\s*\[[^\]\n]*\])?\s*:/.exec(message)?.[1]);
  const kind: TestFailureKind | undefined = typeName === undefined ? undefined : /Assertion|Expected/.test(typeName) ? 'assertion' : 'error';
  return { ...failureFields(kind, message), ...(explain && message !== undefined ? { failure: { message } } : {}) };
}

/**
 * A test covers a scenario when its name starts with the scenario ID and a space
 * ("PRV-002/S1 Fallback enabled"). For stacks whose test names must be identifiers, the ID with
 * `-` and `/` as `_` also counts, after an optional `test`/`Test` prefix ("test_PRV_002_S1_x",
 * "TestPRV_002_S1X"). Tests grouped by feature also count: a group "PRV-002" around a test
 * "S1 Fallback enabled" reports "PRV-002 S1 Fallback enabled" (Dart, Flutter).
 */
/** The scenario a test's name says it covers, in any of the styles coversScenario accepts; else null. */
export function scenarioOfTest(testName: string): string | null {
  const direct = /^([A-Z]{2,4}-\d{3,4}\/S\d+)(?: |$)/.exec(testName);
  if (direct?.[1]) return direct[1];
  const grouped = /^([A-Z]{2,4}-\d{3,4}) (S\d+)(?: |$)/.exec(testName);
  if (grouped?.[1] && grouped[2]) return `${grouped[1]}/${grouped[2]}`;
  const ident = /^([A-Z]{2,4})_(\d{3,4})_S(\d+)(?![0-9])/.exec(testName.replace(/^(test_?|Test_?)/, ''));
  if (ident?.[1] && ident[2] && ident[3]) return `${ident[1]}-${ident[2]}/S${ident[3]}`;
  return null;
}

/**
 * The scenario of this spec a test's name claims: scenarioOfTest's, when its feature prefix is one
 * of `prefixes`. Another spec's ID in a test name (a fixture's, an example's) claims nothing, as in
 * lint's L026.
 */
export function claimedScenario(testName: string, prefixes: ReadonlySet<string>): string | null {
  const s = scenarioOfTest(testName);
  return s !== null && prefixes.has(s.slice(0, s.indexOf('-'))) ? s : null;
}

export function coversScenario(testName: string, scenarioId: string): boolean {
  if (testName.startsWith(`${scenarioId} `) || testName === scenarioId) return true;
  // PIP-011/R2: a feature group's name is the feature ID, a space and the scenario number, on its own
  // ("PRV-002 S1", for a test named "S1") or followed by a space.
  const slash = scenarioId.indexOf('/');
  if (slash > 0) {
    const grouped = `${scenarioId.slice(0, slash)} ${scenarioId.slice(slash + 1)}`;
    if (testName === grouped || testName.startsWith(`${grouped} `)) return true;
  }
  const ident = scenarioId.replace(/[-/]/g, '_');
  const bare = testName.replace(/^(test_?|Test_?)/, '');
  return bare === ident || (bare.startsWith(ident) && !/[0-9]/.test(bare[ident.length] ?? ''));
}

/** The name of a test that covers `to`, with only that ID replaced by `from` in the same form (PIP-068/R1). */
export function nameUnderId(testName: string, to: string, from: string): string {
  for (const form of [(id: string) => id, (id: string) => id.replace('/', ' '), (id: string) => id.replace(/[-/]/g, '_')]) {
    const at = testName.indexOf(form(to));
    if (at >= 0 && /^(?:[Tt]est_?)?$/.test(testName.slice(0, at))) {
      return testName.slice(0, at) + form(from) + testName.slice(at + form(to).length);
    }
  }
  return testName;
}

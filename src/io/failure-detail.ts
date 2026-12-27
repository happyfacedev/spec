// PIP-063/R5: what a failed test said and where in the project, from the raw text its report holds.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { terminalLine, type TestCase, type TestFailureText } from '../core/test-report';
import { runnerPaths } from './test-command';

const MAX_LINES = 20;
// eslint-disable-next-line no-control-regex -- terminal colour and cursor codes start with ESC.
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]/g;
/** A JavaScript or Java stack line. */
const STACK_LINE = /^\s*at .*(?::\d+(?::\d+)?\)|:\d+:\d+|\((?:native|<anonymous>|Native Method|Unknown Source|index \d+)\))\s*$/;
/** A file and line number: Python, Dart's terse stack, a parenthesized or leading "path:line", then any word. */
const LOCATIONS = [
  /File "([^"]+)", line (\d+)/g,
  /^\s*(.+?\.dart) (\d+):\d+(?:\s|$)/g,
  /\((.+?):(\d+)(?::\d+)?\)\s*$/g,
  /^\s*(?:at (?:async )?)?(.+?):(\d+)(?::\d+)?:?(?:\s|$)/g,
  /([^\s"'()]+?):(\d+)/g,
  // A file URL after a label, as Flutter names a widget: "Row:file:///…/cart.dart:17:48".
  /(file:\/\/\S+?):(\d+)/g,
];

export const plainText = (text: string): string => text.replace(ANSI, '').replace(/\r\n?/g, '\n');

export function failureExplainer(root: string): (failure: TestFailureText) => Pick<TestCase, 'failureMessage' | 'failureFrame'> {
  const extant = runnerPaths(root, true);
  let pubspecName: string | undefined;
  const dartPackage = () => {
    if (pubspecName === undefined) {
      try {
        pubspecName = /^name:\s*([\w]+)/m.exec(readFileSync(join(root, 'pubspec.yaml'), 'utf8'))?.[1] ?? '';
      } catch {
        pubspecName = '';
      }
    }
    return pubspecName;
  };
  const projectFile = (name: string): string | null => {
    let path = name;
    if (path.startsWith('package:')) {
      const [own, ...rest] = path.slice('package:'.length).split('/');
      if (own !== dartPackage()) return null;
      path = ['lib', ...rest].join('/');
    } else if (path.startsWith('file://')) {
      try {
        path = fileURLToPath(path);
      } catch {
        return null;
      }
    }
    const file = extant(path).path ?? null;
    return file === null || file.split('/').includes('node_modules') ? null : file;
  };
  const frameOf = (lines: readonly string[]): string | undefined => {
    for (const line of lines) {
      // A dumped value can put megabytes on one line, which the patterns would search quadratically.
      if (line.length > 2000) continue;
      for (const pattern of LOCATIONS) {
        for (const [, name = '', row = ''] of line.matchAll(pattern)) {
          const file = projectFile(name);
          if (file !== null) return `${file}:${row}`;
        }
      }
    }
    return undefined;
  };
  return ({ message = '', stack }) => {
    const lines = plainText(message).split('\n');
    // A report with no separate stack holds it after the message.
    const at = stack === undefined ? lines.findIndex((line) => STACK_LINE.test(line)) : -1;
    const own = at < 0 ? lines : lines.slice(0, at);
    while (own.length > 0 && own.at(-1)?.trim() === '') own.pop();
    while (own[0]?.trim() === '') own.shift();
    const more = own.length - MAX_LINES;
    const kept = more > 0 ? [...own.slice(0, MAX_LINES), `... ${more} more lines`] : own;
    const frame = frameOf(stack === undefined ? lines.slice(Math.max(at, 0)) : plainText(stack).split('\n'));
    return {
      ...(kept.length > 0 ? { failureMessage: kept.map(terminalLine).join('\n') } : {}),
      ...(frame === undefined ? {} : { failureFrame: terminalLine(frame) }),
    };
  };
}

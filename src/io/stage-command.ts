import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommandSlots } from '../core/stage-command';

/** A shell single-quoted word, including paths that aren't UTF-8. */
function quotedWord(value: Buffer): Buffer {
  const quote = Buffer.from("'");
  const parts: Buffer[] = [quote];
  let start = 0;
  for (let i = value.indexOf(39); i >= 0; i = value.indexOf(39, start)) {
    parts.push(value.subarray(start, i), Buffer.from("'\\''"));
    start = i + 1;
  }
  return Buffer.concat([...parts, value.subarray(start), quote]);
}

export interface StageCommandArguments {
  readonly base: string;
  readonly files: readonly Buffer[];
  readonly scenario?: true;
}

/** Shell variables keep path data separate from user shell syntax. A file preserves the original bytes. */
export function prepareStageCommand(template: string, args: StageCommandArguments, temp: string, report: string): string | null {
  const slots = stageCommandSlots(template, args.scenario);
  if (slots === null) return null;
  const prefix = '_spec_' + randomUUID().replaceAll('-', '') + '_';
  const bindings: Buffer[] = [];
  const bind = (suffix: string, value: Buffer) => {
    const name = prefix + suffix;
    bindings.push(Buffer.from(name + '='), quotedWord(value), Buffer.from('\n'));
    return '"$' + name + '"';
  };
  const files = slots.some((s) => s.name === 'files' || s.name === 'testFiles')
    ? args.files.map((f, i) => bind(`file${i}`, f)).join(' ') : '';
  const values = {
    report: bind('report', Buffer.from(report)),
    base: slots.some((s) => s.name === 'base') ? bind('base', Buffer.from(args.base)) : '',
    files,
    testFiles: files,
  };
  let command = '';
  let at = 0;
  for (const slot of slots) {
    const value = slot.quote === '"' ? '${' + values.report.slice(2, -1) + '}'
      : slot.quote === "'" ? "'" + values.report + "'" : values[slot.name];
    command += template.slice(at, slot.start) + value;
    at = slot.end;
  }
  const script = join(temp, 'stage');
  writeFileSync(script, Buffer.concat([...bindings, Buffer.from(command + template.slice(at) + '\n')]), { mode: 0o600 });
  return '. ' + quotedWord(Buffer.from(script)).toString();
}

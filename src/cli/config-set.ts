import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { isClaudeCodeModel } from '../core/delegation';
import { closestId } from '../core/ids';
import { parseConfig, parseLocalConfig } from '../core/parse/tickets';
import { ConfigSchema, STAGE_ROLES } from '../core/schemas';
import { localConfigDiagnostic, localConfigReadFailure } from '../io/local-config';
import { realPath, replaceFileSync } from '../io/fs';
import { type Lock, lockPath, tryLock } from '../io/lock';
import { resolveProjectRoot } from '../io/root';
import { type Args, USAGE } from './args';
import { sharedConfigWriteRefusal } from './enforcement';
import { type Out, json, ok, usageError } from './output';

interface JsonMember {
  readonly key: string;
  readonly start: number;
  readonly value: JsonNode;
}
interface JsonNode {
  readonly type: 'object' | 'array' | 'scalar';
  readonly start: number;
  readonly end: number;
  readonly close?: number;
  readonly members?: readonly JsonMember[];
  readonly elements?: readonly JsonNode[];
}

function whitespace(text: string, at: number): number {
  while (/\s/.test(text[at] ?? '')) at++;
  return at;
}

function stringEnd(text: string, at: number): number {
  at++;
  while (at < text.length) {
    if (text[at] === '\\') at += 2;
    else if (text[at] === '"') return at + 1;
    else at++;
  }
  throw new Error('invalid JSON string');
}

function parseNode(text: string, start: number): JsonNode {
  const at = whitespace(text, start);
  const first = text[at];
  if (first === '"') return { type: 'scalar', start: at, end: stringEnd(text, at) };
  if (first === '{') {
    let cursor = whitespace(text, at + 1);
    const members: JsonMember[] = [];
    if (text[cursor] === '}') return { type: 'object', start: at, close: cursor, end: cursor + 1, members };
    while (cursor < text.length) {
      const memberStart = whitespace(text, cursor);
      if (text[memberStart] !== '"') throw new Error('invalid JSON object');
      const keyEnd = stringEnd(text, memberStart);
      const key = JSON.parse(text.slice(memberStart, keyEnd)) as string;
      cursor = whitespace(text, keyEnd);
      if (text[cursor] !== ':') throw new Error('invalid JSON object');
      const value = parseNode(text, cursor + 1);
      members.push({ key, start: memberStart, value });
      cursor = whitespace(text, value.end);
      if (text[cursor] === '}') return { type: 'object', start: at, close: cursor, end: cursor + 1, members };
      if (text[cursor] !== ',') throw new Error('invalid JSON object');
      cursor = whitespace(text, cursor + 1);
    }
    throw new Error('invalid JSON object');
  }
  if (first === '[') {
    let cursor = whitespace(text, at + 1);
    const elements: JsonNode[] = [];
    if (text[cursor] === ']') return { type: 'array', start: at, close: cursor, end: cursor + 1, elements };
    while (cursor < text.length) {
      const value = parseNode(text, cursor);
      elements.push(value);
      cursor = whitespace(text, value.end);
      if (text[cursor] === ']') return { type: 'array', start: at, close: cursor, end: cursor + 1, elements };
      if (text[cursor] !== ',') throw new Error('invalid JSON array');
      cursor = whitespace(text, cursor + 1);
    }
    throw new Error('invalid JSON array');
  }
  let end = at;
  while (end < text.length && !/[\s,}\]]/.test(text[end] ?? '')) end++;
  return { type: 'scalar', start: at, end };
}

function parseRoot(text: string): JsonNode {
  JSON.parse(text);
  const root = parseNode(text, 0);
  if (root.type !== 'object') throw new Error('config must be a JSON object');
  return root;
}

function memberOf(node: JsonNode, key: string): JsonMember | undefined {
  return node.members?.findLast((member) => member.key === key);
}

const LINE_BREAK = /\r\n|\n|\r/;

function lineStart(text: string, offset: number): number {
  return Math.max(text.lastIndexOf('\n', offset - 1), text.lastIndexOf('\r', offset - 1)) + 1;
}

function indentAt(text: string, offset: number): string {
  return /^[ \t]*/.exec(text.slice(lineStart(text, offset), offset))?.[0] ?? '';
}

function childIndent(text: string, node: JsonNode, close: number): string {
  const children = [...(node.members ?? []), ...(node.elements ?? [])];
  const ownLine = children.find(({ start }) => start - lineStart(text, start) === indentAt(text, start).length);
  if (ownLine) return indentAt(text, ownLine.start);
  const step = /(?:\r\n|\n|\r)([ \t]+)"/.exec(text)?.[1] ?? '  ';
  return indentAt(text, close) + step;
}

function encodeReplacement(text: string, node: JsonNode, value: unknown): string {
  const close = node.close;
  const newline = LINE_BREAK.exec(text.slice(node.start, node.end))?.[0];
  if (close === undefined || !newline || value === null || typeof value !== 'object') return JSON.stringify(value);
  const indent = childIndent(text, node, close);
  const items = Array.isArray(value)
    ? value.map((element: unknown) => JSON.stringify(element))
    : Object.entries(value).map(([key, child]) => {
      const previous = memberOf(node, key)?.value;
      return `${JSON.stringify(key)}: ${previous ? encodeReplacement(text, previous, child) : JSON.stringify(child)}`;
    });
  const [open, end] = Array.isArray(value) ? ['[', ']'] : ['{', '}'];
  return open + items.map((item) => newline + indent + item).join(',') + newline + indentAt(text, close) + end;
}

function insertMember(text: string, node: JsonNode, key: string, value: unknown): string {
  const close = node.close;
  if (node.type !== 'object' || close === undefined) throw new Error('config parent must be an object');
  const encoded = `${JSON.stringify(key)}: ${JSON.stringify(value)}`;
  const last = node.members?.at(-1);
  const newline = LINE_BREAK.exec(text.slice(node.start, close))?.[0];
  if (!newline) {
    if (!last) return text.slice(0, close) + encoded + text.slice(close);
    return text.slice(0, last.value.end) + ', ' + encoded + text.slice(last.value.end);
  }

  const after = last?.value.end ?? node.start + 1;
  const trailing = text.slice(after, close);
  const breakAfter = LINE_BREAK.exec(trailing);
  const insertion = breakAfter ? breakAfter.index + breakAfter[0].length : 0;
  const indent = childIndent(text, node, close);
  return text.slice(0, after) + (last ? ',' : '') + trailing.slice(0, insertion)
    + (breakAfter ? '' : newline) + indent + encoded + newline + text.slice(after + insertion);
}

export function setJsonPath(text: string, path: readonly string[], value: unknown): string {
  const root = parseRoot(text);
  let node = root;
  for (let i = 0; i < path.length - 1; i++) {
    const segment = path[i] ?? '';
    const member = memberOf(node, segment);
    if (!member) return setJsonPath(insertMember(text, node, segment, {}), path, value);
    if (member.value.type !== 'object') throw new Error(`${path.slice(0, i + 1).join('.')} must be an object`);
    node = member.value;
  }
  const key = path.at(-1);
  if (!key) throw new Error('a config key is required');
  const existing = memberOf(node, key);
  if (existing) return text.slice(0, existing.value.start) + encodeReplacement(text, existing.value, value) + text.slice(existing.value.end);
  return insertMember(text, node, key, value);
}

function sharedField(key: string): z.core.$ZodType {
  let schema: z.core.$ZodType = ConfigSchema.shape[key as keyof typeof ConfigSchema.shape];
  while (schema instanceof z.ZodOptional || schema instanceof z.ZodDefault) schema = schema.unwrap();
  return schema;
}

function valueFor(path: readonly string[], raw: string): unknown {
  const key = path.join('.');
  if (path.length === 1) {
    const schema = sharedField(key);
    if (schema instanceof z.ZodString || schema instanceof z.ZodEnum) return raw;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      const example = key === 'checkCommands' ? '["npm run lint"]' : key === 'testFunctions' ? '["testUi"]' : '["src/**"]';
      if (schema instanceof z.ZodArray) throw new Error(`${key} must be a JSON array, for example ${example}`);
      throw new Error(`${key} must be a JSON value`);
    }
  }
  if (path[0] === 'unavailableModels') {
    if (raw !== 'true' && raw !== 'false') throw new Error(`${key} must be true or false`);
    return raw === 'true';
  }
  if (raw.trimStart().startsWith('[')) {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      // Another harness's delegate role name is free-form, so text that is no list stays text (CLI-008/R9).
      if (path[1] !== 'claude-code') return raw;
      throw new Error(`${key} must be a model or a JSON list, for example '[{"model":"sonnet","effort":"high"}]'`);
    }
  }
  return raw;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function harnessName(name: string): string {
  const harness = name.trim();
  if (harness === '') throw new Error('delegation harness name must not be empty');
  return harness;
}

function validateHarness(harness: string, force: boolean): void {
  if (harness !== 'claude-code' && harness !== 'astro' && !force) {
    throw new Error(`unsupported delegation harness ${harness}; pass --force to configure a custom harness`);
  }
}

function validateModel(file: string, harness: string, role: string, setting: unknown): void {
  if (harness !== 'claude-code') {
    if (Array.isArray(setting)) throw new Error(`${file} delegation.${harness}.${role}: a list of models is accepted only under claude-code`);
    return;
  }
  const choices: unknown[] = Array.isArray(setting) ? setting : [setting];
  for (const choice of choices) {
    const model = isObject(choice) ? choice.model : choice;
    // The resulting config schema checks the shape of the setting.
    if (typeof model === 'string' && !isClaudeCodeModel(model)) throw new Error(`unsupported Claude Code model ${model}; use sonnet, opus, haiku or fable`);
  }
}

function delegationValue(file: string, path: readonly string[], value: unknown, force: boolean): unknown {
  const [, harness, role] = path;
  if (harness !== undefined && role !== undefined) {
    validateHarness(harness, force);
    validateModel(file, harness, role, value);
  } else if (isObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([name, settings]) => {
      const normalized = harnessName(name);
      validateHarness(normalized, force);
      if (isObject(settings)) {
        for (const [role, setting] of Object.entries(settings)) {
          validateRole(role);
          validateModel(file, normalized, role, setting);
        }
      }
      return [normalized, settings] as const;
    }));
  }
  return value;
}

function ensureLocalConfigIgnored(specRoot: string): void {
  const path = join(specRoot, '.gitignore');
  const current = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (current.split(/\r?\n/).some((line) => line.trim() === 'config.local.json')) return;
  const newline = current.includes('\r\n') ? '\r\n' : '\n';
  const separator = current === '' || current.endsWith('\n') ? '' : newline;
  writeFileSync(path, `${current}${separator}config.local.json${newline}`);
}

function suggestion(key: string, keys: readonly string[]): string {
  const nearest = closestId(key, keys, Infinity);
  return nearest === null ? '' : `; did you mean ${nearest}?`;
}

function validateRole(role: string): void {
  if (!(STAGE_ROLES as readonly string[]).includes(role)) throw new Error(`unknown delegation role ${role}${suggestion(role, STAGE_ROLES)}`);
}

function keyPath(key: string, local: boolean): string[] {
  if (!local && Object.hasOwn(ConfigSchema.shape, key)) return [key];
  const pieces = key.split('.');
  if (pieces.length === 2 && pieces[0] === 'unavailableModels' && isClaudeCodeModel(pieces[1])) {
    if (!local) throw new Error(`${key} needs --local`);
    return pieces;
  }
  const [head, harness, role] = pieces;
  if (pieces.length === 3 && head === 'delegation' && harness !== undefined && role !== undefined) {
    const normalized = harnessName(harness);
    validateRole(role);
    return [head, normalized, role];
  }
  if (local) throw new Error('--local is allowed only for delegation.<harness>.<role> and unavailableModels.<sonnet|opus|haiku|fable>');
  const hint = suggestion(head ?? key, Object.keys(ConfigSchema.shape));
  throw new Error(`unknown or unsupported config key ${key}${hint}`);
}

const refused = (reason: string): Out => ({ stdout: '', stderr: reason + '\n', code: 1 });
const symlinkMessage = (name: string): string => `spec/${name} is a symlink; not written`;
type PinnedConfig = (projectRoot: string) => (() => Promise<Out>) | null;

interface ConfigSet {
  readonly path: readonly string[];
  readonly value: unknown;
  readonly name: 'config.json' | 'config.local.json';
  readonly local: boolean;
  readonly format: Args['format'];
}

/** R23: Reject argument errors before looking up or inspecting the target config. */
export function configSetArguments(args: Args): ConfigSet | Out {
  const [action, key, raw] = args.positionals;
  if (action !== 'set' || !key || raw === undefined || args.positionals.length !== 3) {
    return usageError('usage: spec config set <key> <value> [--local]', USAGE);
  }
  try {
    const name = args.local ? 'config.local.json' : 'config.json';
    const path = keyPath(key, args.local);
    const input = valueFor(path, raw);
    const value = path[0] === 'delegation' ? delegationValue(name, path, input, args.force) : input;
    return { path, value, name, local: args.local, format: args.format };
  } catch (e) {
    return usageError(e instanceof Error ? e.message : String(e), USAGE);
  }
}

function setConfig(
  configSet: ConfigSet, specRoot: string, file: string, now: () => string, pinned: PinnedConfig | undefined,
): Out | (() => Promise<Out>) {
  const { local, name, path, value, format } = configSet;
  // The target may have changed while we waited; never read it through a link.
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) return refused(symlinkMessage(name));
  if (!local && !stat) return usageError('spec/config.json does not exist; run spec init first', USAGE);

  let text: string;
  try {
    if (local && stat && !stat.isFile()) throw new Error('expected a regular file');
    text = stat ? readFileSync(file, 'utf8') : '{\n  "delegation": {}\n}\n';
  } catch (error) {
    if (!local) throw error;
    throw new Error(localConfigDiagnostic([localConfigReadFailure(error)]), { cause: error });
  }
  if (pinned) {
    const shared = join(specRoot, 'config.json');
    const configText = !local ? text : existsSync(shared) ? readFileSync(shared, 'utf8') : null;
    const projectRoot = resolveProjectRoot(specRoot, configText === null ? undefined : parseConfig('config.json', configText).config?.projectRoot);
    const delegate = pinned(projectRoot);
    if (delegate) return delegate;
  }

  let updated: string;
  try {
    updated = setJsonPath(text, path, value);
  } catch (error) {
    const diagnostic = local ? localConfigDiagnostic(parseLocalConfig(name, text).findings) : '';
    throw diagnostic === '' ? error : new Error(diagnostic, { cause: error });
  }
  if (local) {
    const diagnostic = localConfigDiagnostic(parseLocalConfig(name, updated).findings);
    if (diagnostic !== '') throw new Error(diagnostic);
  } else {
    const result = ConfigSchema.safeParse(JSON.parse(updated));
    if (!result.success) {
      const issue = result.error.issues[0];
      const at = issue?.path.map(String).join('.') || '(root)';
      throw new Error(`${name} ${at}: ${issue?.message ?? 'invalid value'}`);
    }
  }

  const current = local ? null : JSON.parse(text) as Record<string, unknown>;
  const checkBypass = () => current === null ? null : sharedConfigWriteRefusal(specRoot, current, now);
  try {
    const beforeWrite = checkBypass();
    if (beforeWrite !== null) return refused(beforeWrite);
    const beforePublish = replaceFileSync(file, updated, stat?.mode, () => {
      if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) return symlinkMessage(name);
      if (local) ensureLocalConfigIgnored(specRoot);
      return checkBypass();
    });
    if (beforePublish !== null) return refused(beforePublish);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return local ? usageError(message, USAGE) : refused(message);
  }

  const key = path.join('.');
  const response = { path: `spec/${name}`, key, value, local };
  return format === 'json' ? json(response) : ok(`set ${key} in ${response.path}\n`);
}

const CONFIG_LOCK_WAIT_MS = 60_000;

function configLockTimeout(value: string | undefined): number {
  const ms = value !== undefined && /^\d+$/.test(value) ? Number(value) : 0;
  return ms > 0 && ms < CONFIG_LOCK_WAIT_MS ? ms : CONFIG_LOCK_WAIT_MS;
}

async function waitForConfigLock(path: string, timeoutMs: number, onWait: (holder: number | null) => void): Promise<Lock> {
  // An unreadable PID cannot prove that the config lock's holder has ended.
  const acquire = () => tryLock(path, { keepUnknownOwner: true });
  let lock = acquire();
  if (lock.ok) return lock;
  const until = performance.now() + timeoutMs;
  onWait(lock.holder);
  for (;;) {
    const remaining = until - performance.now();
    if (remaining <= 0) return lock;
    await new Promise((done) => setTimeout(done, Math.min(100, remaining)));
    lock = acquire();
    if (lock.ok) return lock;
  }
}

interface ConfigSetOptions {
  readonly now: () => string;
  readonly lockTimeout?: string | undefined;
  readonly stderr?: ((text: string) => void) | undefined;
  readonly pinned?: PinnedConfig | undefined;
}

export async function cmdConfigSet(configSet: ConfigSet, root: string, options: ConfigSetOptions): Promise<Out> {
  const specRoot = realPath(root);
  const file = join(specRoot, configSet.name);
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) return refused(symlinkMessage(configSet.name));

  const path = lockPath(specRoot, 'config.lock');
  let notice = '';
  const lock = path === null ? null : await waitForConfigLock(path, configLockTimeout(options.lockTimeout), (holder) => {
    const line = `spec config set: waiting for the config lock held by pid ${holder ?? '?'}\n`;
    if (options.stderr) options.stderr(line);
    else notice = line;
  });
  if (lock && !lock.ok) {
    const out = refused(`spec config set: the config lock is held by pid ${lock.holder ?? '?'}; run it again when it ends`);
    return { ...out, stderr: notice + out.stderr };
  }

  let result: Out | (() => Promise<Out>);
  try {
    result = setConfig(configSet, specRoot, file, options.now, options.pinned);
  } catch (e) {
    result = usageError(e instanceof Error ? e.message : String(e), USAGE);
  } finally {
    lock?.release();
  }
  // Release before delegating; the pinned CLI locks and re-reads the config.
  const out = typeof result === 'function' ? await result() : result;
  return { ...out, stderr: notice + out.stderr };
}

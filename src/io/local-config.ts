import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { finding, type Finding } from '../core/findings';
import { parseLocalConfig } from '../core/parse/tickets';

const name = 'config.local.json';

export function localConfigReadFailure(error: unknown): Finding {
  const reason = error instanceof Error ? error.message : String(error);
  return finding('L001', name, 1, null, `${name} cannot be read: ${reason}`, 'restore a readable local config file');
}

export function readLocalConfig(specRoot: string): ReturnType<typeof parseLocalConfig> {
  const path = join(specRoot, name);
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) throw new Error('expected a regular file');
      return parseLocalConfig(name, readFileSync(fd, 'utf8'));
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT' && !lstatSync(path, { throwIfNoEntry: false });
    return { delegation: {}, unavailableModels: [], findings: missing ? [] : [localConfigReadFailure(error)] };
  }
}

export function localConfigDiagnostic(findings: readonly Finding[]): string {
  return findings.map(({ file, line, severity, rule, message }) => `${file}:${line} ${severity} ${rule}: ${message}`).join('\n');
}

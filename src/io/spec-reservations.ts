import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { PATTERNS } from '../core/ids';
import { isReservableId } from '../core/spec-additions';
import { realPath, replaceFileSync } from './fs';
import { commonDir } from './git';
import { waitForLockSync } from './lock';

const claimSchema = z.strictObject({
  branch: z.string().regex(/^ticket\/PROP-\d+$/),
  folder: z.string().min(1),
  tip: z.string().regex(PATTERNS.objectId),
  startedOnBase: z.boolean(),
});
const storeSchema = z.strictObject({
  version: z.literal(1),
  issued: z.record(z.string().refine(isReservableId), claimSchema.nullable()),
});

export type SpecClaim = z.infer<typeof claimSchema>;
export type SpecReservations = Map<string, SpecClaim | null>;

function readStore(file: string): SpecReservations {
  try {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat === undefined) return new Map();
    if (!stat.isFile()) throw new Error('expected a regular file');
    const { issued } = storeSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
    return new Map(Object.entries(issued));
  } catch (error) {
    throw new Error('cannot verify shared reservation data', { cause: error });
  }
}

/** Replacing the complete ledger under the common lock publishes the number and its claim together. */
export function updateSpecReservations<T>(root: string, update: (issued: SpecReservations) => T): T {
  const common = commonDir(root);
  if (common === null) throw new Error('cannot locate the common Git directory for reservations');
  const dir = join(realPath(common), 'spec');
  const lock = waitForLockSync(join(dir, 'reservations.lock'), 15_000);
  if (!lock.ok) throw new Error('cannot acquire the shared reservation lock');
  try {
    const file = join(dir, 'reservations.json');
    const issued = readStore(file);
    const serialize = () => JSON.stringify({ version: 1, issued: Object.fromEntries(issued) }) + '\n';
    const before = serialize();
    const result = update(issued);
    const after = serialize();
    if (after !== before) replaceFileSync(file, after, 0o600);
    return result;
  } finally {
    lock.release();
  }
}

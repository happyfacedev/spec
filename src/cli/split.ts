import { lstatSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { planSplit } from '../core/split';
import { buildIndex } from '../core/units';
import { realPath, relativeInside, replaceFileSync } from '../io/fs';
import type { Workspace } from '../io/workspace';
import { featureAllocationIndexes } from './lint-base';
import { type Out, ok } from './output';

export function cmdSplit(ws: Workspace, feature: string, units: readonly string[], title: string): Out {
  const plan = planSplit(ws.spec, buildIndex(ws.spec), { feature, units, title }, () => featureAllocationIndexes(ws));
  if ('refusal' in plan) return { stdout: '', stderr: `spec split: ${plan.refusal}; nothing written\n`, code: 1 };

  const create = join(ws.specRoot, plan.create.file);
  const rollback: (() => void)[] = [];
  try {
    if (relativeInside(dirname(create), ws.specRoot) === null) throw new Error(`${plan.create.file} is outside the spec root`);
    const exists = replaceFileSync(create, plan.create.text, undefined, () =>
      lstatSync(create, { throwIfNoEntry: false }) ? `${plan.create.file} already exists` : null,
    );
    if (exists !== null) throw new Error(exists);
    rollback.push(() => { rmSync(create, { force: true }); });

    for (const edit of plan.update) {
      const path = realPath(join(ws.specRoot, edit.file));
      if (relativeInside(path, ws.specRoot) === null) throw new Error(`${edit.file} is outside the spec root`);
      const before = readFileSync(path, 'utf8');
      if (before.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') !== edit.before) throw new Error(`${edit.file} changed while preparing the split`);
      const mode = statSync(path).mode & 0o777;
      const after = before.includes('\r\n') && !/(?<!\r)\n/.test(before) ? edit.after.replace(/\n/g, '\r\n') : edit.after;
      replaceFileSync(path, (before.startsWith('\uFEFF') ? '\uFEFF' : '') + after, mode);
      rollback.push(() => { replaceFileSync(path, before, mode); });
    }
  } catch (error) {
    const failures: string[] = [];
    for (const undo of rollback.reverse()) {
      try { undo(); } catch (failure) { failures.push(String(failure)); }
    }
    if (failures.length > 0) throw new Error(`${String(error)}; split rollback failed: ${failures.join('; ')}`, { cause: error });
    throw error;
  }
  return ok([...plan.moved].map(([old, replacement]) => `${old} -> ${replacement}\n`).join(''));
}

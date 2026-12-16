// The model impact index: which spec units the executable models cite, so a brief can name the models a ticket touches.
// It is computed (src/io/model-impact.ts) from the models and the spec whenever a brief or the guard needs it, so no edit leaves it stale.
// This file keeps the guard's scoping and the optional local report, `models/_generated/impact.json`: untracked, never checked.
import { gitEnvironment } from '../src/io/git-environment';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MODEL_IMPACT_PATH } from '../src/core/brief';
import { isFeatureId } from '../src/core/ids';
import { type ModelImpactIndex, buildModelImpact, featureIdAtPath } from '../src/io/model-impact';

export const impactPath = MODEL_IMPACT_PATH;
export const buildImpact = buildModelImpact;
export type { ModelImpactIndex as ModelImpact } from '../src/io/model-impact';

/** One line for each unit and each model, so a change to a model's citations is a small diff. */
export function render(impact: ModelImpactIndex): string {
  const lines = (list: [string, unknown][]) => list.map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n');
  return `{\n "formatVersion": ${impact.formatVersion},\n "units": {\n${lines(Object.entries(impact.units))}\n },\n "models": {\n${lines(Object.entries(impact.models))}\n }\n}\n`;
}

/** A guarded run scopes Quint by the working-tree diff, including additions not yet staged. The cited features are computed now, from the models and spec as they are. */
export function touchesModelledFeature(root: string, base: string): boolean {
  const git = (args: string[]) => execFileSync('git', args, { cwd: root, env: gitEnvironment('target'), encoding: 'utf8' }).split('\0').filter(Boolean);
  const paths = [
    ...git(['diff', '--name-only', '--no-renames', '-z', base, '--', 'models', 'spec/modules']),
    ...git(['ls-files', '--others', '--exclude-standard', '-z', '--', 'models', 'spec/modules']),
  ];
  if (paths.some((path) => path.startsWith('models/'))) return true;
  const cited = new Set(Object.keys(buildModelImpact(root).units).map((id) => id.split('/')[0]));
  return paths.some((path) => cited.has(featureIdAtPath(path)));
}

/**
 * What the models cite now, as the index. The local report `models/_generated/impact.json` is written only when `write` is set; it is
 * ignored by git and nothing reads it, so it can never fail a gate or a stage.
 */
export function writeImpact(root: string, write = false): { path: string; features: number; models: number; written: boolean } {
  const impact = buildModelImpact(root);
  const path = join(root, impactPath);
  const text = render(impact);
  const written = write && (!existsSync(path) || readFileSync(path, 'utf8') !== text);
  if (written) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return { path: impactPath, features: Object.keys(impact.units).filter((id) => isFeatureId(id)).length, models: Object.keys(impact.models).length, written };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = writeImpact(process.cwd(), true);
  console.log(`${result.path}: ${result.features} features cited by ${result.models} models${result.written ? ' (rewritten)' : ''}`);
}

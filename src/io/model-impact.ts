// The project's model impact index, `models/_generated/impact.json`, generated from the rule IDs its models cite (PIP-012/R17).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { MODEL_IMPACT_PATH, type ModelImpact } from '../core/brief';

const schema = z.object({
  units: z.record(z.string(), z.array(z.string())),
  models: z.record(z.string(), z.object({ gate: z.string().optional() })),
});

/** The index, or null when the project has none or it does not read: a brief then has no "## Executable models". */
export function readModelImpact(projectRoot: string): ModelImpact | null {
  try {
    const parsed = schema.safeParse(JSON.parse(readFileSync(join(projectRoot, MODEL_IMPACT_PATH), 'utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { REPO } from './fixture-template';

/**
 * The CLI bundle as built at spec 0ca7c31c, before the stage test selection, flaky rerun and test time limit
 * settings existed. Tests run it as a pinned older CLI to check that it refuses those settings. It is kept as a
 * file because the commit it came from is not in the public history.
 */
export function preSettingsBundle(): Buffer {
  return gunzipSync(readFileSync(join(REPO, 'fixtures/pinned-cli/spec-0ca7c31c.cjs.gz')));
}

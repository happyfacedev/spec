// Use the same fake load source in a fixture's outer CLI and any nested CLI it starts.
import { readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';

os.loadavg = () => JSON.parse(readFileSync(process.env.SPEC_FIXTURE_LOAD_FILE, 'utf8'));
syncBuiltinESMExports();

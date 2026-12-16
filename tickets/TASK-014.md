---
id: TASK-014
type: task
title: The test run keeps Node's compile cache inside its own temp folder, so fixture copies of the bundle do not fill the disk
status: open
stage: null
touches: [CLI-002]
violates: []
depends_on: []
changed: []
questions: []
---
Field finding 2026-12-07: PROP-180's merge and implementer advances failed with 493 and then 49 unrelated failures (PIP-009, INS-015, INS-016, PIP-022, CLI-007 ...). The same files pass when run by hand. Cause: the disk was full (413 MB free). The launcher (scripts/build.ts LAUNCHER) calls module.enableCompileCache(), and Node writes one cache entry per distinct script path into $TMPDIR/node-compile-cache and never evicts. Every test fixture copies .spec/bin/spec.cjs to a fresh temp path, so each suite run adds thousands of ~0.5 MB entries. After two weeks there were 58k entries (29 GB).

What I want, with no behaviour change to the CLI:
1. tests/global-setup.ts sets process.env.NODE_COMPILE_CACHE to a folder inside the run's own temp home (spec-run-*), before any worker or CLI child starts, so every CLI the suite runs caches there. The existing teardown already removes that home; under SPEC_KEEP_TMP=1 it is kept like the rest.
2. A caller that already set NODE_COMPILE_CACHE or NODE_DISABLE_COMPILE_CACHE is still overridden for the suite (the suite's cache is always its own).
3. Add a test, or extend an existing setup test, showing that a CLI run by the suite writes no entry under $TMPDIR/node-compile-cache. One way: run the fixture CLI once with the setup's env and check that the per-run folder gained an entry and the shared one did not.

Must still hold: the installed launcher still enables the compile cache for real projects (stable path, bounded entries); suite timing is not worse.

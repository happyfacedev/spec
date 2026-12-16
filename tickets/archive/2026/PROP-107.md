---
id: PROP-107
type: proposal
title: spec upgrade replaces the pinned CLI atomically, so a failed copy never leaves a broken launcher
status: done
stage: null
touches: [INS-013]
violates: []
depends_on: []
changed: [INS-013/R7, INS-013/S28, INS-013/S29, INS-013/S30, INS-013/S31, INS-013/S32, INS-013/S33]
questions: []
---
Found by PROP-100's reviewer. `spec upgrade` (src/cli/init.ts, around line 586) copies the new launcher and bundle directly over the live .spec/bin files with no rollback. A copy that fails part way (disk full, permissions, an interrupted process) can leave a launcher without its bundle, or a truncated bundle, and every hook and stage that runs .spec/bin/spec then fails. Write each file to a temporary name in the same folder and rename it into place, bundle before launcher, so .spec/bin always holds a complete old or new install; on failure leave the old files and report the error.

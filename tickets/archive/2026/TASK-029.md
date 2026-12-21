---
id: TASK-029
type: task
title: PIP-052/S2's relative-path case fails on macOS temp folders
status: done
stage: null
touches: [PIP-052]
violates: []
depends_on: []
changed: []
questions: []
---
On macOS, PIP-052/S2 (tests/cli/reserve.test.ts) fails on main: `spec reserve: spec root /private/private/var/folders/.../PROP-202/spec does not exist`. The macOS temp folder /var/folders/... is a symlink to /private/var/folders/...; the fixture's `location` (tests/cli/reservation-fixture.ts, tempDir) keeps the /var spelling while the checkouts resolve to /private/var, so the 'relative' spelling builds a path from one form that the child resolves from the other. Linux CI has no such symlink, so it passes there. Fix the fixture so location and the checkouts use one spelling (for example realpathSync on the temp dir). Tests only; this blocks PROP-309's full-suite check on macOS.

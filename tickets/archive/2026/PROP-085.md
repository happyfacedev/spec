---
id: PROP-085
type: proposal
title: Governed-path checks see through symlinks that point outside the project
status: done
stage: null
touches: [INS-015]
violates: []
depends_on: [PROP-084]
changed: [INS-015/R1, INS-015/S1, INS-016/R14, INS-016/R15, INS-016/S12, INS-016/S13, INV-010, INV-011]
questions:
  - id: Q1
    kind: blocker
    text: syncing ticket/PROP-085 with main conflicts in spec/core/invariants.md; a person must merge
    default: null
    cites: []
    answer: "Merged main by hand: kept PROP-083's INV-009 and this ticket's INV-010 and INV-011."
    raised_by: spec-review
---
Found by PROP-084's reviewer, and older than that ticket. The enforcement hooks' governed-path filtering resolves paths with realpath (src/cli/enforcement.ts around :277). A staged symlink inside a governed folder (spec/, tickets/, roles) that points outside the project can therefore be skipped as not governed, so its commit passes pre-commit without a ticket or bypass. A staged path is governed by where it sits in the tree, not by where a symlink points. A symlink staged under a governed path is checked like any file there, and a symlink that points outside the project is refused in governed paths. Reproduce it with the current build in a scratch repo with the hooks installed before writing the spec.

From PROP-086: The pinned CLI under .spec/bin is a governed path

Found by PROP-084's spec-writer. `.spec/bin/spec` and `.spec/bin/spec.cjs` are not governed paths by default (INS-015/R1), so a base-branch commit that changes the pinned bundle needs no ticket. Every self-hosted check, `verify-history` and `lint --ci` included, then runs whatever bundle is checked out. Change: `.spec/bin/**` is governed. Commits that change it go through a ticket, `spec upgrade` (under a spec-owned marker, as ticket filing does) or a bypass, and verify-history treats an unmarked change to it as an offender.

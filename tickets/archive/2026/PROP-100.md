---
id: PROP-100
type: proposal
title: spec upgrade delivers a rebuilt CLI even when the version string is unchanged
status: done
stage: null
touches: [INS-013]
violates: []
depends_on: []
changed: [INS-013, INS-013/R1, INS-013/R6, INS-013/S3, INS-013/S4, INS-013/S17, INS-013/S18, INS-013/S21, INS-013/S22, INS-013/S23, INS-013/S24, INS-013/S25, INS-013/S26, INS-013/S27, install.Upgrade, install.UpgradeResult, install.UpgradeResult.rebuilt]
questions: []
---
Found in the 2026-11-01 plugin live check. INS-013/R1 copies the launcher and bundle only when the installed version differs, and R2 reads the version with --version. spec's version has been 0.1.0 through every merge, so `spec upgrade . --from <plugin>` printed 'up to date 0.1.0' and left a project's .spec/bin/spec.cjs on an old build that lacked merged fixes (PROP-096's --root task text, the report path). `--force` only allows downgrades and did not copy either. A project can therefore never receive merged CLI changes through upgrade. Make upgrade notice a different build at the same version (for example compare the bundle's content hash, or a build id the bundle reports), and say in its output what it did. Keep R1's intent: an identical bundle is still 'up to date'. Version bumping policy is a separate question; this ticket only makes upgrade correct when versions are equal.

---
id: PROP-055
type: proposal
title: Merge and the stage sync rebuild a project's own generated files instead of stopping on their conflicts
status: done
stage: null
touches: [WSP-006, PIP-002]
violates: []
depends_on: []
changed: [FMT-002, FMT-002/R8, FMT-002/S17, INS-001, PIP-002, PIP-002/R6, PIP-002/S24, WSP-006, WSP-006/R2, WSP-006/S5, WSP-009, WSP-009/R1, WSP-009/R2, WSP-009/R3, WSP-009/S1, WSP-009/S2, WSP-009/S3, format.Config, format.Config.generated, format.GeneratedConfig, format.GeneratedConfig.command, format.GeneratedConfig.globs, workspace.GeneratedRebuildFails]
questions:
  - id: Q1
    kind: blocker
    text: "Tests needed before the fix: (1) a generated command that writes the conflicted file, another matching file and a new matching file, then exits 1: merge and sync leave no partial output, no MERGE_HEAD and no unrelated edit lost; (2) a successful rebuild that rewrites a non-conflicted matching file and creates a new one: both are in the merge or sync commit; (3) generated.command changed, added or removed on the incoming branch: classification and the command follow the merged config."
    default: null
    cites: [WSP-009/R2, WSP-009/R3, WSP-009/S2, WSP-009/S3]
    answer: "Yes: the tester adds these three regressions first, then the implementer fixes them."
    raised_by: implementer
---
Self-hosting finding P31. This repository's src/generated/assets.ts is built by `npm run build` from the role and skill templates, so any two tickets that change templates conflict in it. WSP-006/R2 and PIP-002/S24 rebuild only spec's own generated files (index.md, _generated/, compiled agents, the bundled CLI); a conflict in assets.ts stopped PROP-042's merge for a person, who took either side and ran the build. Let a project name its own generated paths (for example in config.json) so that a conflict there takes either side and the project's build rewrites them before the tests run, in `spec merge` and in the stage-start sync. The spec-writer decides how the paths are declared and which command rebuilds them.

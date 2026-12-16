---
id: PROP-066
type: proposal
title: spec init writes a project marker in the common git dir; the edit guard and pull hook use it
status: done
stage: null
touches: [INS-015, INS-016]
violates: []
depends_on: []
changed: [INS-016, INS-016/R10, INS-016/R11, INS-016/R13, INS-016/S8, INS-016/S10, INS-016/S11]
questions:
  - id: Q1
    kind: blocker
    text: 'The INS-016/S10 test (tests/cli/enforcement.test.ts:1004-1010) removes spec/config.json, then expects a Write to src/new.ts to be denied by the marker alone. With no config, ws.config is null and codeGlobs is empty, so src/new.ts is not governed and the hook allows it before it checks ownership. With the marker present, a governed spec/ path is denied (checked by hand). The brief does not say what is governed when config.json is missing, and making src/** governed by default is new behaviour I will not invent. Ruling needed: either the test deletes something other than config.json or targets a spec/ path, or the spec states default governed globs when config.json is absent. Its changes are kept in git stash "PROP-066 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [INS-016/S10, INS-016/R10, INS-016/R13, INS-015/R1]
    answer: "The test is wrong: with config.json gone no globs apply. The tester makes S10's marker-only case target a spec/ path (governed without config), or keeps config.json and removes the other ownership evidence instead. No default globs are added."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: 'git stash "PROP-066 implementer: blocked" does not apply to ticket/PROP-066: it conflicts in .spec/bin/spec.cjs, plugin/scripts/spec.cjs. A person must apply it by hand (git stash list names it), then answer to resume.'
    default: null
    cites: []
    answer: Re-stashed without the two generated bundles; the implementer rebuilds them.
    raised_by: implementer
---
From the S3 final review (U2, U3). (1) A subfolder project whose parent repo has no commits and an external core.hooksPath counts as not owning the repo until something is committed, so the before-edit guard allows governed edits in that window (B3). `spec init` writes a small marker into `<common-dir>/spec/projects/<hash of project path>` whatever hooksPath is, and `projectOwnsGitRoot` (src/cli/enforcement.ts:196-224) checks it. (2) Every pull merge re-scans history back to enforceSince through verifyHistory (src/cli/enforcement.ts:802-826); the pull hook only needs the used ticket and bypass IDs — collect them without re-validating every commit.

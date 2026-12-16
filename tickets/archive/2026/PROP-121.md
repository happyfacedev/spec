---
id: PROP-121
type: proposal
title: Code pointer checks read only code files git does not ignore
status: done
stage: null
touches: [ADP-004, LNT-003]
violates: []
depends_on: []
changed: [ADP-004, ADP-004/R1, ADP-004/R2, ADP-004/R3, ADP-004/S1, ADP-004/S2, ADP-004/S3, ADP-004/S4, ADP-004/S5, ADP-004/S6, ADP-004/S7, ADP-004/S8, ADP-004/S9, ADP-004/S10, ADP-004/S11, ADP-004/S12, ADP-004/S13, ADP-004/S14, ADP-004/S15, LNT-003, LNT-003/R3, LNT-003/S29, LNT-003/S30]
questions:
  - id: Q1
    kind: blocker
    text: "tests/dist.test.ts needs the generated bundle (plugin/scripts/spec.cjs, dist/) rebuilt by spec/config.json generated.command `npm run build --silent`, because src/cli/adopt.ts and src/io/fs.ts changed. Failing: 'build output matches committed plugin files without rewriting them', 'builds the marketplace manifest, plugin manifest, bundles and skills', 'INS-014/S3 The plugin bundle is built and committed'. My allowed shell commands do not include npm run build, and the bundle is not hand-editable. Run `npm run build` in the worktree (previous tickets committed the rebuilt plugin/scripts/spec.cjs), then re-run check-report. Its changes are kept in git stash \"PROP-121 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [INS-014/S3]
    answer: "Run the build yourself in the worktree: npm --prefix /Users/alexpavelm/dev/happyface/spec.worktrees/PROP-121 run build (run it from the project root with --prefix, as you did for lint and typecheck; it is the generated.command). Earlier implementers (PROP-108, PROP-109, PROP-110) committed the rebuilt plugin/scripts/spec.cjs and bundle files in their stage the same way. Then rerun only tests/dist.test.ts and check-report."
    raised_by: implementer
---
Seen on astro (2026-11-02): with codeGlobs ["apps/**", "packages/**", ...], `spec gaps --no-tests` and `spec lint --ci` both die with 'JavaScript heap out of memory' (exit 134). codeFiles (src/cli/adopt.ts:17) calls loadDir on the whole project root and reads every file into memory before filtering by codeGlobs, including about 21,000 gitignored files (packages/*/node_modules, apps/flutter-shell/build, .dart_tool, a vendored sidecar). Plain `spec lint` is fine because it skips the code check.

Wanted behaviour: the code-pointer check (ADP-004 for gaps, L024 in LNT-003 for lint --ci) only considers files that match codeGlobs and not testGlobs, and in a Git work tree only files Git tracks or that are untracked and not ignored (`git ls-files --cached --others --exclude-standard`). A file Git ignores never counts as code, even when it matches codeGlobs, and is never read. Files are filtered by path before any is read. Outside a Git work tree (or when Git cannot list files) the check keeps today's behaviour of walking the project, but still filters by path before reading. A project with a large ignored tree (for example node_modules with thousands of files under a code glob) completes the check.

---
id: PROP-087
type: proposal
title: A dangling symlink under spec/ is a lint error, not a crash
status: done
stage: null
touches: [LNT-001]
violates: []
depends_on: [PROP-085]
changed: [LNT-019, LNT-019/R1, LNT-019/S1, LNT-019/S2, TKT-001/R7, WSP-006/S4, lint.RuleCode]
questions: []
---
Found by PROP-085's tester. A symlink under spec/ whose target does not exist makes the spec loader crash with ENOENT on stat, before lint, the hooks or any other command can give a verdict. Every spec command run on that tree fails with an internal error. Change: the loader skips a dangling or unreadable entry under spec/, and lint reports it as an error naming the path and saying it cannot be read, so the person sees one clear finding.

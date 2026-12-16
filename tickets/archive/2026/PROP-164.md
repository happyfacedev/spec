---
id: PROP-164
type: proposal
title: LNT-004's config-finding fix text points to docs/FORMAT.md, as the CLI already says
status: done
stage: null
touches: [LNT-004]
violates: []
depends_on: []
changed: [LNT-004/S5, LNT-004/S8, LNT-004/S9, LNT-004/S13, LNT-004/S14, LNT-004/S15, LNT-004/S16]
questions: []
---
Found by PROP-118's tester (2026-12-05): LNT-004/S8, S9, S13, S15 and S16 pin lint.Finding.fix for config findings as pointing to the README, while the CLI (src/core/parse/tickets.ts around line 147) points to docs/FORMAT.md, and no test was named for those scenarios, so the drift went unnoticed. The owner is away; decisions are written here.

What I want: the scenarios say what the CLI says, docs/FORMAT.md, which is where the format is documented (the README no longer carries it). Add tests named for LNT-004/S8, S9, S13, S15 and S16 so the text cannot drift again. Wording only; the CLI does not change.

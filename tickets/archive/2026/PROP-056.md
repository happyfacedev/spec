---
id: PROP-056
type: proposal
title: The usage text lists --max for dispatch and orchestrate
status: done
stage: null
touches: [CLI-001]
violates: []
depends_on: []
changed: [CLI-001, CLI-001/S1]
questions: []
---
The CLI accepts `--max <n>` (src/cli/args.ts), and `spec dispatch` with no ticket prints "usage: spec dispatch <TICKET>... [--restart] [--max <n>]" (WSP-005), but the usage text of CLI-001/S1 lists neither `--max` on the dispatch line nor on the orchestrate line. Add it to both lines, in the usage text and in CLI-001/S1. Check src/cli for whether orchestrate takes --max today before writing it in.

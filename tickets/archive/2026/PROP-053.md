---
id: PROP-053
type: proposal
title: spec merge knows a ticket is already merged when its tickets live outside the repository
status: done
stage: null
touches: [WSP-007]
violates: []
depends_on: [PROP-050]
changed: [WSP-007, WSP-007/R1, WSP-007/S18]
questions: []
---
Found by PROP-050's implementer. With a files ticket store outside the repository (`--tickets` or `tickets.dir` outside it), src/io/workspace.ts sets ticketGit to NO_TICKET_GIT, so `spec merge`'s already-merged check (`mergeLocked`, reading `ws.ticketGit.mergedIntoBase`) never sees a merged branch. A re-merge of such a ticket is not refused as already merged and does not run the leftover cleanup of WSP-007/R1. Take merge membership from the repository's own branches, as `spec worktree list` does since PROP-050.

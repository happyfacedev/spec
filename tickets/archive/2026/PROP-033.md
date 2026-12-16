---
id: PROP-033
type: proposal
title: Merge can run an afterMerge command, for repos that ship spec itself
status: done
stage: null
touches: [WSP-006, FMT-002, INS-001]
violates: []
depends_on: []
changed: [FMT-002/R7, FMT-002/S16, WSP-006/R6, WSP-006/S18, WSP-006/S19, WSP-006/S20, WSP-006/S21, WSP-006/S22, WSP-006/S23, format.Config, format.Config.afterMerge, workspace.AfterMergeFails, workspace.MergeResult, workspace.MergeResult.afterMergeError]
questions: []
---
Self-hosting finding I10. A new optional config key afterMerge (a shell command) runs on the base branch after each successful merge, for example rebuilding and copying the bundled CLI. When it changes files, merge commits them as "<ID>: after merge". A failing afterMerge leaves the merge in place and is reported, and the run exits 1. Without afterMerge, nothing changes.

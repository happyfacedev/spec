---
id: PROP-336
type: proposal
title: spec test runs several scenario IDs as one file-scoped batch and prints the failures it found
status: open
stage: null
touches: [PIP-009, PIP-017]
violates: []
depends_on: []
changed: []
questions: []
---
From a study of Clustr's tester and implementer time on 25 Dec 2026 (GPT 6.3 Astra, read-only): /private/tmp/claude-501/-Users-alexpavelm-astro/61d80cfc-34d3-4306-9b4f-52cc918a5405/scratchpad/impl-test-speed/findings.md, rank 1. In Clustr, 1,008 of 1,194 scenario calls by stage agents waited for the one shared test slot; interactive scenario calls took about 11 of 19 tester hours and 13 of 26 implementer hours. Cause: cmdTest (src/cli/report.ts:1026-1058) takes one ID and runs testCommand with a name filter even when scenarioTestCommand exists (src/io/test-run-turn.ts:972-981), so Flutter loads every suite: 48 s by name against 2.9 s with the file given (measured). The role prompts ask for one call per ID (src/cli/next.ts:105-108). (1) spec test accepts several IDs, or a ticket ID meaning its selection, in one request; resolves them to test files through the retained runner identities plus added and changed test definitions; runs one scenarioTestCommand with the explicit files (running every test in those files is fine when a filter is uncertain); checks every requested ID got a result, never accepting an empty match, and broadens or refuses clearly on missing evidence. (2) The same call prints, for each failure, its kind, expected and actual, and the first useful stack frame, so no second run is needed to see why. (3) The tester and implementer prompts ask for one batch after each meaningful edit, with all the ticket's IDs, and a stated reason to rerun unchanged inputs. A manually narrowed run never satisfies a wider gate. Merge and check-report are unchanged. Record per call: IDs, files, queue wait and run time.

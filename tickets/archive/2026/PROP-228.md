---
id: PROP-228
type: proposal
title: Specify ticket archive and migrate tickets as commands, the ticket-store lock and two gate and combine details
status: absorbed
resolved_by: d8b833fd2d10a6f25ec4b66a205a725abd315543
stage: null
touches: [TKT-003, TKT-007, TKT-012]
violates: []
depends_on: []
changed: []
questions: []
---
Specify behaviour the code already has and no rule states, so the spec is complete. Change no code. Each item below is current behaviour; write it as rules and scenarios in the owning feature (or a new feature where none fits), and keep each scenario true of today's code.

Feature TKT-003 (files store):
- [K1+K2] `spec ticket archive [--before YYYY-MM-DD|--all-done]` (K2 export `cmdArchiveTickets`, src/cli/ticket-storage.ts:145; K1 name `.git/spec/merge.lock`, src/cli/ticket-storage.ts:52, 112). TKT-003/R7, R8 and S11 state what an archive moves, the `--before` cut-off and the `Spec-Archive: tickets` commit. Not stated: the usage error ('usage: spec ticket archive [--before YYYY-MM-DD|--all-done]') for any extra word, for `--all-done` with `--before`, or for a `--before` that is not a real day; the refusals 'ticket archive requires a file ticket store', 'run spec ticket archive from <base branch>', 'archive requires committed tickets' and 'commit changes to the tickets being archived first'; that it takes the same `spec/merge.lock` in the common Git directory as a merge (a merge-triggered archive reuses the lock the merge already holds), so a run while a merge holds it fails; that a failed commit rolls the move back; the output 'Archived <n> ticket(s)' with ': <IDs>' when any, and JSON `{archived: [IDs]}`. WSP-006/R7 states the one-merge-at-a-time lock but not that archive and `migrate --write` use it.
- [K2] `spec migrate tickets [--write]` (K2 export `cmdMigrateTickets`, src/cli/ticket-storage.ts:48). TKT-003/R10 and S13 state the preview, what write mode does and that a repeat has no effect. Not stated: the usage error ('usage: spec migrate tickets [--write]'); the refusals 'ticket migration requires a file ticket store' and 'ticket migration requires a supported spec config'; the stops '<file> has both inline history and a different event log', 'migrating <file> would change its data or body', '<ID> has more than one definition' and '<file> has no ticket definition'; that `--write` takes `spec/merge.lock` and otherwise fails with 'another merge or ticket archive is running'; the order of writes (event log first, then the definition, so a retry finishes); the output 'Dry run: <n> ticket definitions, <m> stage events, <k> archived; format 3 ...' or 'Migrated: ...' and the JSON summary (dryRun, definitions, events, archived, configChanged, attributesChanged).
- [K1] `.git/spec/ticket-store-<ticket>.lock` (src/io/ticket-store.ts:247): the lock one ticket update of the file store holds, in the common Git directory. An update of an ID that is not a ticket ID fails with '<id> is not a ticket ID'; an update while another process holds the lock does not wait and fails with '<id> is being updated by another process'; with no repository there is no lock.

Feature TKT-007 (gate):
- [K3] Draft rule: Print open preferences in natural question-ID order. Why no rule states it: The gate rules order blockers but give no order for a list of multiple open preferences. Code: src/core/gate.ts:171 (finish). 2 mutant(s) survived or went uncovered here.

Feature TKT-012 (ticket combine):
- [K3] Draft rule: Report a schema blocker when an absorbed ticket has no close reason and an absorbed blocker when its destination chain has no valid destination. Why no rule states it: The absorbed gate rule gives guidance for a valid destination or resolution, but does not specify the gate result for an invalid chain. Code: src/core/gate.ts:73 (gateTicket); src/core/gate.ts:74 (gateTicket). 14 mutant(s) survived or went uncovered here.
- [K3] Draft rule: When an absorbed ticket has no valid destination, render “nothing to clear: no valid destination was found” as its remediation. Why no rule states it: The absorbed gate rule does not specify the remediation copy for a broken destination chain. Code: src/core/gate.ts:197 (renderGate). 2 mutant(s) survived or went uncovered here.

If an item turns out to be wrong behaviour rather than unstated behaviour, do not specify it: report it as a finding.

---
id: PROP-285
type: proposal
title: A test run never waits on a turn record that names its own process
status: open
stage: null
touches: [PIP-039, PIP-009]
violates: []
depends_on: []
changed: [ADR-087, PIP-009, PIP-009/R3, PIP-009/S18, PIP-009/S31, PIP-026/S20, PIP-032/S6, PIP-034/S5, PIP-034/S6, PIP-039/R1, PIP-039/R2, PIP-039/S7, PIP-039/S17, WSP-006/S17]
questions: []
---
Split from BUG-014 (tester, 2026-12-19; first found by the PROP-271 reviewer). A run whose own held turn record stays valid but whose <pid>.acquisition sibling was changed before launch requests a replacement turn, counts its own live record as a holder, and waits forever, printing 'waiting for a test run to finish' naming its own pid, until a person removes the record. Reproduced on main by models/repro/test_run_turns.py (BUG-014 branch). PIP-039/S7 requires the record to stay intact and PIP-039/R1 counts a valid record toward capacity; no scenario decides the self case.

Specify: a run never waits on a record that names its own pid (it either reuses or replaces its own record), so it cannot wait on itself. Keep PIP-039/S7's guarantee that another process's intact record is never removed.

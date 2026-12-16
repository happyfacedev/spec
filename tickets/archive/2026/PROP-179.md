---
id: PROP-179
type: proposal
title: A done ticket is not held behind an earlier ticket that cannot progress until something later merges
status: absorbed
absorbed_into: PROP-178
stage: null
touches: [PIP-027, TKT-011]
violates: []
depends_on: [BUG-005]
changed: []
questions: []
---
Seen on this repository, 2026-12-06. PROP-127 was done and approved; `spec merge PROP-127` refused with 'merge PROP-164 first'. PROP-164 started earlier and overlaps PROP-127, but it was parked: its tester could not pass the test-first check until PROP-176 (an unrelated, later ticket) merged. So a finished ticket waited behind a ticket that was itself waiting on a third. BUG-005 exempts the younger ticket only when its own number blocks the older one; this case is wider. The owner is away; decisions are written here.

What I want: merge order holds a done ticket behind an earlier one only while that earlier ticket's next stage can start now. When the earlier ticket is waiting on a later-started ticket (a start wait, a merge wait or a dependency on an unmerged ticket that started after the done one), the done ticket may merge first, and the earlier ticket syncs with main as usual. `spec plan` shows the reason ('PROP-164 waits on PROP-176; PROP-127 may merge first'). A person may also yield explicitly: `spec ticket yield <ID>` marks an earlier ticket as not holding merge order until its next stage starts.

Must still hold: two tickets that edit the same unit merge in first-stage order whenever both can progress; no cycle of waits.

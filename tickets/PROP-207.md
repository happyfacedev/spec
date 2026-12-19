---
id: PROP-207
type: proposal
title: check-report says which features a report's changed list pulls into coverage, and a test-only edit does not widen it
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-008, PIP-023]
violates: []
depends_on: []
changed: []
questions: []
---
From SPEC-SYSTEM-NOTES 31e (high impact). A tester that lists one scenario in `changed` because it edited that scenario's test (for example, updating a version pin) silently makes the scenario's whole feature a touched feature. spec then demands named tests for every other scenario of that feature. On astro this cost several record attempts, including one ticket's last (PROP-008 with OBS-002/S1, and others with PRO-002, SRV-008 and UPD-001).

What I want:
1. When a tester or implementer report's `changed` list (or the branch diff) brings a feature into required coverage that the ticket's touches, violates and spec-stage changed list did not already include, check-report prints a notice before the test run: "<FEATURE> is now in scope because <ID> is listed; N of its scenarios have no named test: <IDs>". The check stays a refusal only where today's rules require it.
2. A tester may list a scenario under a new report field `testEdits` (scenarios whose tests it changed without the scenario's meaning changing). Those do not widen required coverage and do not count as changed scenarios for test-first. The reviewer's brief lists them.
3. The tester role prompt says to use testEdits for incidental test maintenance.

Must still hold: a scenario listed in `changed` still needs a test as today; a spec-stage changed scenario still widens coverage as today; testEdits never satisfies a coverage requirement on its own.

Test seams: a fixture ticket that touches one feature and whose tester report lists a scenario of a second feature, with and without testEdits.

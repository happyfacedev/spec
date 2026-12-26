---
id: PROP-329
type: proposal
title: Documentation claims find tests written through a project's own wrapper
status: open
stage: null
touches: [PIP-048]
violates: []
depends_on: []
changed: [CLI-008/S16, FMT-002/R22, FMT-002/S35, INS-001, PIP-048/R4, PIP-048/S6, format.Config.testFunctions, format.ModelsConfig]
questions: []
---
From Clustr: its tests use a wrapper, testUi(name, body), that calls testWidgets(name, failsAsItDid(body)). check-report's documentation claim (PIP-048, PIP-033) finds only a complete literal title passed to a test function it knows, so a scenario whose test uses testUi is refused with 'no matching complete literal test title was found', and the tester has to rewrite that test as testWidgets(..., failsAsItDid(...)) (PROP-130, PROP-139, and the ten copy tests PROP-143 renames). Let a project name its extra test functions in config (for example testFunctions: ["testUi"]) so their first literal argument counts as a test title, or else accept any call whose first argument is a complete literal string starting with a scenario ID. Keep refusing titles built at run time.

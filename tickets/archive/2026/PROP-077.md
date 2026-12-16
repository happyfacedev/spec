---
id: PROP-077
type: proposal
title: The tester updates existing tests that encode behaviour the ticket's changed scenarios replace
status: done
stage: null
touches: [PIP-017]
violates: []
depends_on: []
changed: [PIP-017/R9, PIP-017/S12]
questions: []
---
Measured on this repo (SELF-HOSTING P42). PROP-060's implementer found 20 existing tests that still drove the old stage order, and PROP-062's implementer found a test asserting text the spec now quotes differently. Old tests like these pass on the old code, so the tester's run cannot show them. They surface only after the implementer writes the code, which costs a blocked stage and a tester round. Change the tester role prompt (roles/tester.md, and spec/roles via update-roles). For each changed scenario or rule, the tester searches the existing tests for the behaviour it replaces, such as an old message text, a stage order, a default or a flag, and updates those tests in the same stage. It lists their scenario IDs under changed. In its report it names any it could not decide under assumed.

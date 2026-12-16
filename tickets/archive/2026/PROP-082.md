---
id: PROP-082
type: proposal
title: Over budget, a brief's Features in scope quotes the changed scenarios in full and lists the rest by title
status: done
stage: null
touches: [PIP-013, PIP-012]
violates: []
depends_on: [PROP-078]
changed: [PIP-012/S7, PIP-013, PIP-013/R2, PIP-013/R3, PIP-013/R5, PIP-013/R6, PIP-013/S3, PIP-013/S4, PIP-013/S5, PIP-013/S8, PIP-013/S9, PIP-013/S10, PIP-013/S11]
questions: []
---
Measured on this repo (SELF-HOSTING P44b). `spec brief tester PROP-060` is 193,943 bytes after PROP-078, about 48,000 tokens against a tester budget of 4,000. By group: Features in scope 130,049 bytes, Contracts 36,445, Ticket 18,002, everything else under 4,000 each. Features in scope quotes every scenario and rule of every feature in the ticket's scope, and PIP-013 never cuts scenarios because they are required. So a ticket that touches ten features hands each stage the full text of all ten. The first live spec reviewer called such a brief oversized. Change: when a brief is over budget after today's cuts, Features in scope keeps in full the scenarios and rules the ticket's spec stage changed (the 'New in the spec' set) and the ones the ticket cites. Every other scenario and rule of an in-scope feature becomes one line, '<ID> <title>', with the `spec show` hint, cut in feature order until the brief fits. Contracts that no kept scenario names are cut the same way. Nothing the ticket changed or cites is ever cut.

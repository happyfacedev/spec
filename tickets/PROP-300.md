---
id: PROP-300
type: proposal
title: A check-report reuses a kept test run for the same inputs
status: open
stage: null
touches: [PIP-037, PIP-008, PIP-026]
violates: []
depends_on: []
changed: []
questions: []
---
From process review 2026-12-20-3 section 6 item 3. PIP-037/R2 makes every fresh check-report of an editing role run the stage's tests again, so a delegate's own passing check-report and the relay's pre-check run the same tests twice before the advance reuses one: PROP-290's tester paid about 33 min, PROP-292's about 5. Change: check-report reuses a kept run under the same match the advance uses and prints the reuse line; `--fresh` forces a new run; a refused check still follows PROP-292's keep rules (no reusable evidence from a skipped full run).

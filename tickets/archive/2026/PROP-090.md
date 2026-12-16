---
id: PROP-090
type: proposal
title: The lock-takeover test runs deterministically under load
status: done
stage: null
touches: [PIP-002]
violates: []
depends_on: []
changed: [PIP-002/S26]
questions: []
---
Measured on this repo (SELF-HOSTING P61). tests/io/lock.test.ts, PIP-002/S26 ('contenders that find a dead owner take the lock over one at a time'), fails now and then under load. It failed at advance on PROP-083 and passed on retry, and a check-report on PROP-077 hit an ENOTEMPTY in the same test. A flaky test inside advance's suite costs a refusal attempt (3 allowed) and agents' time. Change: the takeover scenario is tested without timing races, for example with an injected clock or controlled interleaving, so it passes or fails the same way on every run. The lock's behaviour stays as PIP-002/S26 states it; if the race is in the lock itself rather than the test, the fix goes there.

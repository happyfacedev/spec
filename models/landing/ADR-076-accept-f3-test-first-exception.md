---
id: ADR-076
title: "Accept the F3 test-first exception of merge recovery in the stage-order model"
status: proposed
---
## Decision
Accept three known gaps in `models/known-gaps.json`: the stage-order explorer may report the invariant "test first" violated in exactly these
shapes, all of them merge recovery (finding F3 in `models/FINDINGS.md`). Each is an addition against `main`, which holds no models, so each
needs a person's approval; the digest is what `npm run models -- --guard <base>` prints after `approval required`.

approves: 0e3099bfd93b0358d00216e991f2820a08d907a6012af01c049de8be4462e390  F3, proposal build: the reviewer's approval widened the lane to full, then a refused merge reopens it
approves: 03869eae24db4e1e5c6d5167f5fa85772213af24d58ef3390ecd936c51b6bfdc  F3, proposal docs: the implementer's reopening widened the lane to full, then a refused merge reopens it
approves: 0f959094af1314c3a4b79d63948c78d4680e49b83364400699013bb87f2b189b  F3, proposal docs: the reviewer's approval widened the lane to full, then a refused merge reopens it

## Consequences
- The gate tolerates "test first" violated in these three shapes and in no other. A fourth shape, or one of these shapes no longer reached, is
  reported (a gap that starts holding is flagged by the known-gap staleness check).
- Rewording the reason or removing a gap stays review-visible only; adding another gap needs a new ADR.

## Context
- Merge recovery (WSP-010/R2) names the implementer and widens the lane when the lane skips that role. A reviewer's earlier widening approval
  (PIP-001/R4, R9; PIP-021/R3–R4) can already have put the ticket in the full lane, so the implementer is named with no tester before it.
- The lead classified this as **intended** in F3 (`models/FINDINGS.md`): the hand-off of responsibility is by rule, and the explorer keeps the exception
  visible against the general invariant rather than hiding it.
- Review 2 (GPT-6.3 Astra) found these three digests, and four more (ADR-077), as the guard's complaints against real `main` at `5fec468a`.

## Alternatives
- Change the rule so merge recovery routes through the tester: a behaviour change, not made here; it needs a proposal.
- Remove the gaps from the model: the explorer would then report a violation the spec allows and the gate would fail.

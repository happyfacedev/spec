---
id: ADR-080
title: "Accept the proof-run oracle's message change that follows PIP-033/R1"
status: accepted
---
## Decision
Accept the edit to the stage-order admission oracle "a proof run shows what the build must change and what documents
claim" and its refusal witness: the "no test of <scenario> passes" problem no longer names an unlinked failed file. The
digests are what `npm run models -- --guard main` prints after `approval required`.

approves: 32d9094425fb0a3d803030bde9639087f9f42412052c245cc87773edfc99822c  invariant "a proof run shows what the build must change and what documents claim": the message drops the unlinked file, as PIP-033/R1 now says
approves: 16fb65b789c5febc37604b4b77228e2f11349a0c42e1eb1553fed4a070d99d8f  witness "refusal reached: a proof run shows what the build must change and what documents claim": the same message change

## Consequences
- The oracle still refuses the same reports; only the text of one problem changes, so it names only a failed file linked
  to the claim.

## Context
- PROP-182 made PIP-033/R1 name only a failed file linked to the documents claim. Merging `main` into its branch left the
  oracle naming any failed file, which the merged code no longer does; the guard counts the oracle's edit as a weakening.

## Alternatives
- Keep the old message in the oracle: the gate would fail on the behaviour the merged spec states.

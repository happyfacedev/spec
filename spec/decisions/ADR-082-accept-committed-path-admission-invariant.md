---
id: ADR-082
title: "Accept the strengthened committed-path admission invariant"
status: accepted
---
## Decision
Accept the edit to the invariant "plan and live stage admission require committed paths to decide overlap" under
PIP-045/R1, PIP-045/R2 and PIP-045/R3. The digest is what `npm run --silent models -- --guard main` prints after
`approval required`.

approves: 51b91a9899adb469831241edc012f1544a3e897bc97554391c504e7fa36f112e

## Consequences
- The invariant strengthens the check while preserving the expected outcome for every state the old model could express.
  A missing base still takes priority over a decisive spec-unit wait. A decisive unit wait still takes priority over
  unavailable committed paths. Confirmed absence and readable evidence without a modeled shared path keep their prior
  outcomes.
- Both plan and live admission now check for explicit refusals for a tag or an ambiguous short base name, and a version
  refusal when Git returns 129 on a required ref check. Readable committed evidence of a shared eligible path requires
  a path wait. A resolved ticket tip also rules out an existence probe.
- PIP-045/S2 and PIP-045/S6 specify review admission, and the CLI tests cover that behavior.

## Context
- PROP-270 adds base-ref and path-evidence cases in PIP-045/S4 through PIP-045/S6. The model guard requires approval
  for an edit to an existing invariant body, including a strengthening.

## Alternatives
- Keep the prior invariant body. Its generic outcome for readable paths would leave the shared-path wait unchecked,
  and it would leave the new refusal cases unspecified in the model.

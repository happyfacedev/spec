---
id: ADR-083
title: "Accept the unchecked stage report invariants"
status: accepted
---
## Decision
Accept the edits to "intake binds a report to its run, counts refusals and keeps the third" and "report checks precede recording" under PIP-018/R2, PIP-018/R3, PIP-022/R1 and PIP-046/R3. The digests come from `npm run --silent models -- --guard main`.

approves: 4baf1d6df4ae68764a7cbc6c62d3a8947484d0c29705f2307aaff631171ec2f4
approves: 4ffa4b73fc2d124160b251cd60ee3c1310b0d5eb89241e5b8dff1f4b1873f860

## Consequences
- Intake leaves an otherwise valid report unchecked when the required base policy is unavailable, even before a test command can be established. It uses no refusal attempt. A separate report problem still counts toward the three refusals.
- An unchecked report preserves the running ticket, its history and its refusal count. When the explorer includes admission in the same step, the comparison uses the running stage selected at admission.
- PIP-046/S6, PIP-046/S14, PIP-046/S15 and PIP-022/S1, PIP-022/S3 and PIP-022/S4 cover the applicable outcomes.

## Context
- PROP-254 requires committed base policy for stage checks. The explorer can perform admission and report intake in one step. The trace "bug default → tester done missing evidence" reaches an unchecked report after that admission under PIP-022/R1.

## Alternatives
- Keep the pre-admission state as the comparison. That would flag the admission itself as a change made by the unchecked report.
- Require a configured test command for every unchecked outcome. That would count a refusal when a required base policy is unavailable before the test command can be read.

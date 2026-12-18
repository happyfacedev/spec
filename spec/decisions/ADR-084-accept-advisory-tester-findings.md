---
id: ADR-084
title: "Accept advisory findings from a proposal tester in the stage-order models"
status: accepted
---
## Decision
The owner accepts these intent changes on 2026-12-18:

approves: eab51ee51ad068e5e3762a593f3602dfb85ede890eace83ebcf99ef4844baa3a  invariant "only a review role sets a verdict or findings": replaced by "only a review sets a verdict and a done proposal tester can report advisory findings" (PIP-058/R1)
approves: 2cdcd04fd04f7d3c9a226678e3c30d9947d0caddb505678afe35153460747bb3  witness "refusal reached: only a review role sets a verdict or findings": renamed with the invariant above
approves: 7977989c02e4fdb09ff905d45572d638dc243edd091b1e6488865741d137821a  invariant "accepted reports preserve the stage record and subject": also keeps a done proposal tester's findings (PIP-058/R1)

## Consequences
Advisory findings are review-visible only. They never narrow review or change routing; verdicts stay with the review roles.

## Context
PROP-186 item 3, which the owner wrote in the ticket body, asks that a done proposal tester reports a failing test of an unchanged scenario as a finding, so the reviewer sees it is outside the ticket's intent (PIP-058). The stage-order models said only a review role sets findings, so that invariant and its witness change, and the recorded-report invariant now keeps a done proposal tester's findings.

## Alternatives
Keep advisory notes out of reports and leave them to prose: rejected, because a reviewer then cannot see that a failing unchanged scenario was outside the ticket's intent.

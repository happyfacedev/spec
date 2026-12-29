---
id: ADR-093
title: "Accept that an approval starts the count of review rounds anew"
status: accepted
---
## Decision
Accept the changed checks of the stage-order model for PIP-001/R3, PIP-001/R7 and PIP-002/R8. They counted a review's "changes" over the whole history and now count them since that review's latest approval. The owner accepted this decision itself on 2026-12-29, told of the counting rule and of the eight changed checks in summary, without reading the digests one by one. The digests come from `npm run --silent models -- --guard main --intent-only`.

approves: b23d824dde7e75f616d37be684145bbcd8820a7fadc3642671077c27176ad133  a blocked review judges nothing: reads the rounds and grants of the current count
approves: bde05921fba4fd44d99f320fa9f1c063d9f3caf5381ff677bc6dbe048f635873  an answer leaves a runnable stage or a question: only its failure text uses the count
approves: 0bc3ee8d70ac8a6f8351a6639792e5bc5a114a8c8a7947dec9ff65197c9dc5de  limits wait for a person and grant one round: the limit, the number in the question and the grant are those of the current count
approves: 86cd5e8fb552425ed783e47e3ef660a3a0375b7ff7b5c9f59571d838ab9f1a65  open has a permitted next stage: only its failure text uses the count
approves: 308ca2d65458eb9ae7ab8bf80ecb835799075f2215d15d87cc56fb0265929f93  the witness of an answer after the limit question reads the current count
approves: 568dd10d7529752a41f3f6b162843445c6b0ccbedceb8151bcb2f02f320e9e04  the witness that the two reviews count apart reads all spec-review rounds, since its approval ends their count
approves: e9833cb071c12fe389d20161a9cec876c562c0fba0b79ddaf37551768f89c965  the witness of the reviewer's limit reads the current count
approves: f1790a1e00ad1a3187202d0b791f9958a071af764b178ac7b9e643dca3c0ccc3  the witness of the spec review's limit reads the current count

## Consequences
- A third "changes" without an approval between still blocks the ticket on a person, and one answer still grants one round.
- A new witness shows a ticket that goes on after its third "changes" in all, because an approval came before it (PIP-001/S42).

## Context
- Tickets reopened after an approval met the limit on rounds that the approval had already settled (PROP-316).

## Alternatives
- Keep counting over the whole history. Then a refused merge late in a ticket's life needs a person for its first new finding.

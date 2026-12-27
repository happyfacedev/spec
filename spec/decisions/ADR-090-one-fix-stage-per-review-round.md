---
id: ADR-090
title: "Fix a review round in one implementer stage"
status: accepted
---
## Decision
One implementer stage answers a reviewer's "changes" in code, tests and the cited spec text, and the reviewer reads that fix (PIP-001/R3, PIP-061, PIP-016/R7). In any stage an implementer repairs a wrong test and lists it, instead of being refused (PIP-005/R1). A fix that adds to the spec still goes through the spec-writer and the spec review.

Accept the edits this makes to the stage-order model's checks. The digests come from `npm run --silent models -- --guard main --intent-only`.

approves: 0ec3e49135bd2b138a5aec923eba62971585bf4587820336bd4c526bae94d129
approves: 0f20799316db4658e7bae64211df4b75c94258cdfe27d7b564636b3f875c7c31
approves: 4efe9a470880e68402b797de672c0520593b195b8b401a8e6db389ad69386810
approves: 248d12bafa5c3edb7499521971039f3c6f092cef3d2fe03663d5ebf799c38873
approves: 73f6415c0c36375cf34c361c80959f96e1f9fa18e2b7dd86e8167255ee266bf7
approves: 065bd5e0dd3bf8f1c0d20a7b4cf9db5389aab37f353aeaab325edce6c054d1bf
approves: b96b2ee0761832298cf6b561513f04a74b63ca24508feb7b7736ea895cb4fb65
approves: c19284b864183382f995ee6ca9adddc36a016961b92b1375cd445697e9178afa
approves: 36f6bd27cd995cd55f3801cf948c2c148075d484217e4149333ab2e0a2bb99eb
approves: 4932b31c12ce2591b30d1ae875db3acb9a2d5a85b0c535ab19df35832853261d
approves: ea1816a9498153e51a925b7de65650e7a90c5b3e59801ac3ff260e64dbcfe08e
approves: fa4d96e1e25b866bc678f1f508d556fbdd7c2427119364ad30e88199cffb04ae
approves: 4e6635ab9ead4b311fd0ddd4578f14d84215eff02bb57360a29c1fd1bc97abf2
approves: 07dca1e2cbcfd3d6f63cc7b0756bbccb14bb7f2f5aaec4c7dfc7ae785c9f94d9
approves: c2736a5d8c183249bf64d91e8f99d3f71a6dc29b2c368fd70955736fc4f33448
approves: 1ed75bb8583c81c346e8c1eda4059525692bfe55b8cefafa03304db780a37e05
approves: 2d1332099e189fa74986340d55d4ad776847a0fd634e5789b1bde8f241653e46

## Consequences
- A round costs two stages, not up to five. A review's marks no longer widen a light lane (PIP-021/R8).
- The reviewer alone judges a repaired test and cited spec text, so a listed test edit always brings a review, low risk or not (PIP-043/R1), and both are shown to it apart. A test written for a tests finding is proved by spec (PIP-061/R2).
- The hand-off to the tester and PIP-057 stay, for a test the implementer cannot repair from its scenario or cannot prove. In a fix round the implementer always runs again after that tester, even when every test passes, since the tester's stage proves nothing (PIP-008/R14).
- The model covers the order and the path rules' refusals. Only tests cover a listed test edit, which the model never makes, and the detour through the spec-writer, which depends on a git diff.

## Context
- PROP-335: small findings on a test or a sentence of the spec sent whole tickets back through the tester or the spec-writer.

## Alternatives
- Retire the hand-off with PIP-057: a wrong test the implementer cannot prove would need a person.
- Let spec apply a patch the reviewer wrote: the reviewer's own work would land unreviewed, and a stale patch needs rules of its own.

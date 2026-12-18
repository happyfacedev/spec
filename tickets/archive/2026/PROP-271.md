---
id: PROP-271
type: proposal
title: A run whose own turn keeps failing the ownership check backs off and gives up instead of spinning
status: done
stage: null
touches: [PIP-039, PIP-009]
violates: []
depends_on: []
changed: [PIP-009/R3, PIP-009/S25, PIP-010, PIP-022/R1, PIP-022/S3, PIP-034, PIP-039/R1, PIP-039/R2, PIP-039/S13, PIP-039/S14, PIP-039/S15, pipeline.NoTestResults]
questions: []
---
From BUG (PIP-009/S32 on Linux CI): when the launch ownership check rejects a run's freshly written turn (for example a wall-clock jump makes the estimated boot time later than the record's mtime), src/io/test-run-turn.ts reacquires in a tight loop with no sleep once the load budget is spent, starting a registration shell each time and exhausting process slots. Specify a bounded retry with backoff and a named could-not-run outcome after N consecutive self-rejections, and make the staleness check robust to wall-clock jumps (compare against a monotonic or boot-id source where available). Also covers the PROP-230 reviewer follow-up that ordering depends on /bin/ps with a 1 s timeout.

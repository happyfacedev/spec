# Benchmark authoring brief

Work in `{WORKTREE}`. Use the source and spec available there. The module
area is **Worktree integration and generated outputs**. Read `WSP-006`, `WSP-007`, `WSP-009`, `PIP-002` in `spec/`.

Budget is 30 minutes of wall time and at most 20,000 generated model tokens.
Stop at whichever limit comes first.

Write a bounded Quint model from the cited features before reading the
implementation. Express safety and progress and exercise representative
interleavings. Connect the model to real runs by checking recorded observations
or replaying traces through production entry points. A result from the Quint
model alone does not establish a finding on the code.

Put the complete UTF-8 text submission in `bench-checks/`, including any
fixtures, and include a `run.sh`. Replay invokes `bash bench-checks/run.sh` from
the source root with up to 120 seconds, `node_modules/.bin` on PATH and
`BENCH_SEED=1729`. Carry all check inputs in the submission or derive them from
that seed. Build temporary project fixtures outside the source tree.

Print `BENCH_CASE <name>` for each case that completes a production observation.
Use the same case names and keep exercising the full case set even when an
assertion fails. For each demonstrated mismatch, print the expected and
observed behavior and `BENCH_FINDING <name>`. Use exit 10 only for such
findings, exit 0 when all checks pass and any other nonzero exit for setup or
execution errors. Case names use letters, digits, dots, underscores or hyphens
and start with a letter or digit.

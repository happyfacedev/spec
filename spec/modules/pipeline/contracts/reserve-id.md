# ID reservation contracts

### pipeline.ReserveId
Kind: operation · Status: active
`spec reserve <scope>`: in a proposal's ticket worktree, reserve one new spec ID for its branch and print it on stdout followed by LF. With `--format json`, stdout is one JSON string containing the ID. A successful reservation exits 0.
Output: string | cli.UsageError | pipeline.ReservationRefused

#### pipeline.ReserveId.scope
A module ID for a feature, a feature ID for a scenario, `INV` for an invariant, or `ADR` for a decision. Type: string

### pipeline.ReservationRefused
Kind: error · Status: active
The CLI could not establish the proposal, scope, base or shared reservation state needed to allocate safely. Exits 1 with empty stdout and `spec reserve: <reason>` on stderr, identifying the unavailable or invalid input. No ID is issued.

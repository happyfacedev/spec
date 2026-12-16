# Ticket close contracts

### tickets.TicketClose
Kind: operation · Status: active
`spec ticket close <TICKET> (--superseded-by <ID> | --resolved-by <ADR-ID | commit>)`: retires an open, blocked or in-progress ticket on the base branch. Exactly one reason is required. It keeps the branch and worktree, preserves running work, and names what it kept.
Output: tickets.CloseResult | tickets.CloseRefused | tickets.UnknownTicket | cli.UsageError | tickets.NotOnBaseBranch | tickets.CommitRefused

#### tickets.TicketClose.ticket
The ticket to retire. Type: string

#### tickets.TicketClose.supersededBy
`--superseded-by`: the ticket whose work made it redundant. Type: string?

#### tickets.TicketClose.resolvedBy
`--resolved-by`: an existing base-branch decision unit ID or a full or uniquely abbreviated object ID of a commit reachable from the base branch. Type: string?

### tickets.CloseResult
Kind: type · Status: active
What `spec ticket close --format json` prints.

#### tickets.CloseResult.ticket
The ticket closed. Type: string

#### tickets.CloseResult.absorbedInto
The ticket that superseded it; present only for a superseded close. Type: string?

#### tickets.CloseResult.resolvedBy
The decision ID or complete commit object ID; present only for a resolved close. Type: string?

#### tickets.CloseResult.hadAbsorbedTickets
True when other tickets were absorbed into this ticket at close; left out otherwise (TKT-012/R12). Type: bool?

#### tickets.CloseResult.warning
`a subagent may still be running <role> in <worktree>`, or `a subagent may still be running <role> on <branch> (no worktree)` if the branch is not checked out. Left out when no stage was running. Type: string?

#### tickets.CloseResult.worktree
The ticket's worktree, kept; null when it has none. Type: string | null

#### tickets.CloseResult.branch
The ticket's branch, `ticket/<ID>`, kept; null when it has none. Type: string | null

#### tickets.CloseResult.tip
The kept branch's tip, abbreviated; null when it has no branch. Type: string | null

#### tickets.CloseResult.unmerged
How many commits on the kept branch are not on the base branch; 0 when it has no branch. Type: int

#### tickets.CloseResult.stashes
Stashes kept for the ticket, named "<ID> <role>: blocked", "<ID> build: blocked" or "spec: <ID> closed". Type: tickets.KeptStash[]

#### tickets.CloseResult.cleanup
The commands a person may run to remove what was kept, in the order the text prints them. Type: string[]

### tickets.KeptStash
Kind: type · Status: active
A stash of work that `spec ticket close` kept or made.

#### tickets.KeptStash.name
"<ID> <role>: blocked", "<ID> build: blocked" for a build stage (PIP-021/R11), or "spec: <ID> closed" for work stashed by close. Type: string

#### tickets.KeptStash.ref
Its place in `git stash list` when the close ran, such as "stash@{0}". Type: string

#### tickets.KeptStash.commit
Its stash commit, abbreviated. Type: string

### tickets.CloseRefused
Kind: error · Status: active
`spec ticket close` could not establish the ticket, worktree or close reason is eligible, could not preserve its work, runs while a merge holds the merge lock, or runs where tickets are not files in the project's Git repository. Prints each problem on its own line on stderr and exits 1 without retiring the ticket or clearing a stage. If the close made a stash, it restores the work as TKT-013/R6 says.

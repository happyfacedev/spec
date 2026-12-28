---
id: PIP-071
title: Decide which machinery a ticket has
module: pipeline
status: active
invariants: [INV-002, INV-031]
---
## Intent
A change to the files that tell spec and the agents how to work gets a final review and a person's merge, whether or not the ticket names those files. One answer, from the ticket's touches and the paths its branch changed, serves the review decision, the merge and the reviewer's brief.

## Behaviour
### S1: Machinery a branch changed is reviewed, though the ticket names none
Given "TASK-101" touches only "PRV-001", and the base has an empty format.Config.reviewRiskGlobs and lists no generated paths
When its done implementer report is accepted through pipeline.AdvanceTicket, in separate cases with only "AGENTS.md" edited, only ".gitignore" edited, only ".gitattributes" edited, only ".claude/settings.json" deleted and only ".spec/bin/spec.cjs" edited
Then each time pipeline.StageRecord.reviewRequired is true and pipeline.Advanced.next is "reviewer" (R1, PIP-043/R1, INV-031)
But with only "docs/AGENTS.md" edited, it is false and pipeline.Advanced.status is "done" (R1)

### S2: Only a person merges machinery a branch changed
Given the done proposal "PROP-201" touches only "PRV-001", and its branch changed "spec/roles/tester.md", "spec/config.json", which the base lists as generated, and "src/a.ts"
When an agent (INS-025/R4) runs "spec merge PROP-201" through workspace.Merge
Then it fails with workspace.PersonNeeded, which names "(spec/config.json, spec/roles/tester.md)", and no gate runs (R1, WSP-007/R7, INV-002)
And for a done task that names ".spec/bin" and changed ".spec/bin/spec.cjs", it names "(.spec/bin)" (R1)
But when a person runs "spec merge PROP-201" from their own terminal, the ordinary merge gate runs and "PROP-201" is merged (WSP-007/R7)

### S3: Every candidate is checked before it is published
Given an agent's merge of the done "TASK-101", which has no machinery, is running its tests, and the base's policy allows the replacement of WSP-011/R9
When a commit on "main" changes only tickets.Ticket.touches in "tickets/TASK-101.md", to [".spec/bin"], before the tests pass
Then merging "TASK-101" fails with workspace.PersonNeeded, and "main" stays at that commit (R2, INV-002)

### S4: The machinery of every spec root counts
Given a repository with the spec roots "spec" and "apps/shop/spec", and "fixtures/mini/spec/config.json", which the base's format.Config.testGlobs matches
When the done implementer report of a task of "spec" that touches one unit is accepted through pipeline.AdvanceTicket, in separate cases with only "apps/shop/spec/config.json" changed, only "apps/shop/AGENTS.md" changed and only "apps/new/spec/config.json" added and not yet committed
Then each time pipeline.StageRecord.reviewRequired is true (R1, R3)
But with only "fixtures/mini/spec/config.json" or "fixtures/mini/AGENTS.md" changed, it is false (R3)

### S5: A rebuilt CLI and spec units are not machinery
Given the base's format.Config.generated matches ".spec/bin/**", and the spec root is ".claude/skills/chat-spec"
And the done, unmerged "PROP-202" names no machinery, and its branch changed only "src/a.ts", ".spec/bin/spec.cjs" and ".claude/skills/chat-spec/modules/providers/contracts.md"
When an agent runs "spec merge PROP-202" through workspace.Merge and the merge gate passes
Then "PROP-202" is merged (R1, R3)

### S6: A docs proposal that changes a role prompt leaves the docs lane
Given a docs proposal whose spec-writer changed "spec/roles/tester.md", and whose scenarios all have a covering pass (PIP-044/S2)
When its spec review approval is recorded through pipeline.AdvanceTicket
Then that approval records pipeline.StageRecord.lane "full", and pipeline.Advanced.next is "tester" (R4, PIP-021/R8)

### S7: Changes that cannot be read stop an agent's merge
Given the done "TASK-101", whose branch has no common ancestor with "main"
When an agent runs "spec merge TASK-101" through workspace.Merge
Then it fails with workspace.PublishRefused, no gate runs and "main" does not move (R2, INV-002)

### S8: The implementer's prompt allows the machinery a task names
Given this version's implementer prompt, and a task that names "spec/config.json"
When `spec next` prepares its implementer stage
Then the prompt says never to change spec files, with the machinery a task names among the exceptions (R5)

### S9: The touches come from the ticket store in use
Given a done task whose branch changed only ".spec/bin/spec.cjs", which the base lists as generated, and whose ticket names ".spec/bin"
When an agent runs "spec merge" for it, in separate cases with its ticket in another folder of the repository given by `--tickets`, and in a folder outside the repository
Then each merge fails with workspace.PersonNeeded, which names "(.spec/bin)", and no gate runs (R1, WSP-007/R7)

## Rules
- R1: A ticket's machinery is the entries its touches name (PIP-005/R10), in their order, then, in path order, each path its branch changed that is machinery under TKT-001/R15 and that no entry covers. Paths are written relative to the project root. The changed paths are those of the net ticket diff in PIP-043/R1, the stage being accepted included. The touches come from the selected ticket store (TKT-003/R1): from the base revision for a folder in the repository, where a file that cannot be read names nothing, otherwise from the live ticket. A changed `.spec/bin` path that is generated under the base policy of PIP-043/R2 counts only when an entry names it, since it follows from its source.
- R2: Before its first candidate, a merge compares the ticket branch with their merge base. For every candidate, a replacement under WSP-011/R9 included, it then compares the candidate with its first parent, whose policy and touches it reads. When a comparison fails, an agent's merge is refused with workspace.PublishRefused before that gate or publication. A review decision that cannot read the changed paths follows PIP-043/R2.
- R3: Read TKT-001/R15 for each spec root in the repository: the ticket's own, and every folder named `spec` with a `config.json` on either side of the diff, unless the base's format.Config.testGlobs matches that file, which makes it test data. Under a spec root only its `config.json` and `roles` count, also when the root is inside `.claude`.
- R4: A docs-lane approval of a ticket with machinery widens to the full lane, as PIP-044/R5 says for the shared config.
- R5: This version's implementer prompt gives the machinery a task names as an exception to its rule against changing spec files.

## Out of scope
- Which paths a stage may change: PIP-005
- An agent that works around the check on purpose (INS-015)

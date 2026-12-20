---
id: INS-026
title: Read commit trailers for history verification
module: install
status: active
decisions: [ADR-068]
---
## Intent
Accept contributor credit in governed Git history while keeping ticket and bypass authorization tied to verifiable history evidence (INS-016/R24).

## Behaviour
### S1: Trailer-like body lines supply no authorization
Given an otherwise valid completion merge for "TASK-103" with a governed side commit whose body contains the line `Spec-Bypass: ADR-103` in a paragraph before the final two
And the last two paragraphs contain `Spec-Ticket: TASK-103` and `Co-Authored-By: Alice`, respectively
When `spec verify-history` checks the merge
Then it exits 0 because the earlier body line is ignored (R1, INS-016/R24)
But with `Spec-Ticket: TASK-103` moved to the earlier body paragraph and an intervening paragraph of prose before the attribution, it exits 1 and stdout contains "invalid side commit: side commit must carry exactly Spec-Ticket: TASK-103 and cite the same ticket TASK-103" (R1, R3)

### S2: Attribution can repeat and use folded free text
Given an otherwise valid governed side commit with `Spec-Ticket: TASK-103` and `Co-Authored-By: Alice` in the same footer paragraph
When `spec verify-history` checks its completion merge with `co-authored-by:` added below those trailers and the indented physical line `  Release tooling team` immediately below that key
Then it exits 0, with the two attributions read separately and the indented line supplying the second attribution value (R1, R2)
And it also exits 0 when each of `Signed-off-by`, `Reviewed-by`, `Acked-by`, `Tested-by`, `Reported-by` and `Helped-by` is present with the value `Release tooling team` (R2)
And a PIP-035 renumber commit whose footer holds `Spec-Ticket: PROP-209` and two lines of the form `Renumbered: OLD -> NEW` also exits 0, and spec still writes those mappings as trailers in that footer (R2, PIP-035/R3)

### S3: Authorization keys require their exact case and a single-line ID
Given in separate histories an otherwise valid governed ticket commit carrying `Spec-Ticket: TASK-103` and an otherwise valid governed bypass commit carrying `Spec-Bypass: ADR-103`, each with `Co-Authored-By: Alice` in its final paragraph
When `spec verify-history` checks variants with the respective authorization line replaced by `spec-ticket: TASK-103`, `spec-bypass: ADR-103`, or with the ID moved to an indented continuation of its original key
Then it exits 1 and stdout contains "invalid spec trailer" and the first physical line of the malformed authorization trailer verbatim (R2, R3)

## Rules
- R1: The Git trailer block occupies the last paragraph of the commit message, separated from the preceding text by at least one blank line. The first paragraph is the subject and cannot be a trailer block. Ignore trailing blank lines, and treat lines containing only spaces or tabs as blank. The last paragraph is a trailer block when it contains a line starting at column one with a key of ASCII letters, digits or hyphens, optional spaces or tabs, and a colon. For ticket and bypass evidence and for reading a merge's ticket under INS-022/R1 or PIP-020/R13, when that last paragraph consists entirely of valid attribution trailers and their continuations (R2), also read the immediately preceding paragraph if it follows a blank line after the subject and contains a `Spec-Ticket` or `Spec-Bypass` candidate, including a bad case or spacing as in R2. Consider all lines of the selected paragraphs together as the footer. Earlier lines are body text and supply no trailers. Within each selected paragraph, lines starting with a space or tab directly after a trailer or its continuation are part of that trailer value. Join continuation text to the value with a single space between the trimmed non-empty parts. An unindented prose line without a colon or an unattached indented line in the footer is a non-trailer line (R3). [Git trailer block and continuation rules](https://git-scm.com/docs/git-interpret-trailers)
- R2: The authorization keys `Spec-Ticket` and `Spec-Bypass` require exact casing, a colon immediately after the key, and one well-formed ID on the same physical line, optionally padded with spaces or tabs. An authorization trailer with a continuation is invalid. Recognize these keys with different casing or whitespace before the colon as malformed authorization candidates. A renumber commit (PIP-035/R3) also carries its `Renumbered: OLD -> NEW` trailers in that footer, one per pair, as written by spec on that commit and in history; they record the mapping and confer no authority. The only attribution keys are `Co-Authored-By`, `Signed-off-by`, `Reviewed-by`, `Acked-by`, `Tested-by`, `Reported-by` and `Helped-by`, matched case-insensitively with a colon immediately after the key. Attribution keys may repeat. Each value is free text and must be non-empty after unfolding and trimming. Any other unindented line containing a colon is an unknown trailer, including a malformed attribution key such as `Co-Authored-By :`. Committers set attribution. The verifier grants authority solely from the required authorization trailer and history evidence (INS-016/R24). [Git contribution and sign-off conventions](https://git-scm.com/docs/SubmittingPatches)
- R3: For a governed ticket or bypass commit, a footer violation makes `spec verify-history` exit 1 and list the offending commit on stdout. In text output include the offending physical line verbatim, including its original spelling and whitespace, together with the reason. Use "unknown trailer" for an unknown key, "empty attribution trailer" for an empty attribution value, "non-trailer line in footer" for prose or an unattached indented line, "invalid spec trailer" for malformed authorization, "multiple spec trailers" with the first additional authorization line for a duplicate or conflict, and "wrong ticket for merge" with the ticket line if the governed side commit names a different ticket. For a trailer that fails its history evidence check, include the trailer line with the reason for the evidence failure. If the required authorization trailer is absent, give the missing-trailer reason without an offending line. For a ticket side commit, use "invalid side commit: side commit must carry exactly Spec-Ticket: <ID> and cite the same ticket <ID>", with the merge ticket in both places. For a governed first-parent commit requiring ticket or bypass evidence, use "missing Spec-Ticket or Spec-Bypass trailer". The same reasons apply when the footer contains only valid attribution.

## Out of scope
- Authorization routes and evidence requirements: INS-015/R6, INS-015/R7, INS-016/R1.
- Trailers on spec-written ticket commits: INS-016/R12.

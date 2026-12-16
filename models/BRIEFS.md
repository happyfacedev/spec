# Brief sizes: where the tokens go, and the cuts

Stream Z. In the three trials the briefs ran 2 to 5 times over their role budgets (tester 12.4k against 4k,
implementer 14k against 6k, reviewer 22k against 8k, PROP-210's reviewer task 107 KB). Moving ticket history out of
the ticket files (TICKET-STORE.md) did not shrink them, so this measures the briefs section by section, on real tickets,
before changing anything.

## Method

- **Sample:** 16 tickets, every role that applies (the spec review only on proposals): 76 briefs. Merged tickets
  (PROP-210, 212, 193, 180, 170, 189, 149, 135, 127, 119; BUG-010, BUG-011; TASK-013) are measured in a detached checkout at
  the second parent of their merge commit, with its first parent as the base, so the branch delta and the reviewer's diff
  are the ticket's own. Open tickets (PROP-181, PROP-186, BUG-012) are measured at their branch against the old `main`
  tip `5fec468a` (main has since been rewritten). A ticket at its tip carries its whole stage history: that is the
  worst case for "## Ticket", and the same before and after.
- **Tokens:** the CLI's estimate, characters divided by 4, rounded up. "Counted" is what the CLI counts toward the
  budget: the reviewer's inline patches and the spec review's "## Spec delta" are left out (PIP-013/R2). A `##` heading
  inside a code fence (a ticket's body, a quoted diff) belongs to the section that holds the fence.
- **Before** runs the brief code of `0b062dae`; **after** runs this branch's. Both use the same checkouts.
- **Reproduce:** make a worktree of `0b062dae` for the before code, link `node_modules` into it, then
  `npx tsx models/brief-sizes.ts out.json --cache <checkouts> --src <that worktree> --open-base 5fec468a` for the before
  column, and the same without `--src` for the after column. The script writes every brief to `out.json.briefs/`.

## Where the tokens went (before)

Mean tokens per brief over the 76 briefs (mean 33,206 tokens; budgets 4,000 to 10,000):

| Section | Tokens | Share |
| --- | ---: | ---: |
| Features in scope | 12,170 | 36.7% |
| Contracts | 6,381 | 19.2% |
| Invariants | 2,927 | 8.8% |
| Ticket | 2,770 | 8.3% |
| Diff (reviewer, not counted) | 1,958 | 5.9% |
| Review checklist (reviewer) | 1,781 | 5.4% |
| Spec delta (spec review, not counted) | 1,764 | 5.3% |
| New in the spec | 1,202 | 3.6% |
| Neighbours | 907 | 2.7% |
| Re-verify | 567 | 1.7% |

Features, contracts, invariants and the ticket are 73% of every brief. Why they are large:

1. **The ticket's own `changed:` list drives the scope.** PIP-012/R4 takes the features of the ticket's touches, violates
   and `changed`; PIP-013/R5 keeps every scenario and rule the ticket file names. `changed:` is what the spec-writer
   reported, not what the branch changed, and it runs far past it. Features in scope are quoted whole and kept scenarios
   and rules are never cut, so the list decides the size:

   | Ticket | `changed:` entries | Units the branch changed | Features the list put in scope | Features the branch changed | Kept scenarios and rules | Kept from the list |
   | --- | ---: | ---: | ---: | ---: | ---: | ---: |
   | PROP-193 | 128 | 70 | 29 | 9 | 220 | 179 |
   | PROP-127 | 98 | 44 | 9 | 8 | 398 | 384 |
   | PROP-135 | 65 | 62 | 13 | 11 | 160 | 131 |
   | PROP-170 | 64 | 71 | 14 | 11 | 167 | 144 |
   | PROP-180 | 47 | 43 | 8 | 9 | 174 | 148 |
   | PROP-210 | 10 | 12 | 4 | 4 | 23 | 15 |

   PROP-193 put 21 features in scope that its branch never touched: 36,108 tokens of "Features in scope" in the tester's
   brief, 71,278 tokens in all.
2. **Every invariant that applies to any quoted contract is quoted whole** (PIP-012/R5). PROP-210 quotes 16 invariants
   (5,003 tokens) because `cli.CommandResult` is cited somewhere; three of them are listed by its features.
3. **Every contract a kept unit names is quoted whole**, and a contract the delta lists is quoted whole even when only
   a member changed (`format.Config`: 1,466 tokens for two new members).
4. **The ticket carries the latest done record of each role as stored**, with the spec-writer's checklist, the tester's
   mutations and the `changed:` list of each record: 1,000 to 2,500 tokens that the spec review and the reviewer
   already receive in groups of their own.
5. **The "New in the spec" lines print a rule's whole text** (CLI-009/R1 is one 3,000-character line), the same text that
   "Features in scope" quotes.
6. **The reviewer's "## Review checklist" repeats every scenario, rule and invariant of every feature in scope** with its
   full text (mean 8,460 tokens before; 5,664 for PROP-212's 25-line change), and "## Re-verify" lists again the
   neighbours the brief quotes.
7. **Nothing could go below the required set.** PIP-013/R3 made every kept scenario and rule, every cited contract and
   every invariant "never cut", so the ladder stopped after step 8 and the brief warned "Nothing required was dropped"
   while being 2 to 18 times its budget.

### The reviewer's diff, and the generated bundles

The generated files are **not** in the reviewer's diff. `.spec/bin/**` and the project's `generated` globs
(`plugin/scripts/**`, `src/generated/**`, ...) are left out of the patches (PIP-016, merged as PROP-119) and appear as
two entries under "### Generated files (patches not shown)" with their line counts and a replay command. Measured on the
reviewer briefs of the sample:

| Ticket | Inline patches (tokens) | Listing (tokens) | Generated files listed | Files over the diff budget |
| --- | ---: | ---: | --- | ---: |
| PROP-210 | 5,453 | 287 | .spec/bin/spec.cjs, plugin/scripts/spec.cjs | 0 |
| PROP-212 | 2,525 | 287 | .spec/bin/spec.cjs, plugin/scripts/spec.cjs | 0 |
| BUG-011 | 2,099 | 287 | .spec/bin/spec.cjs, plugin/scripts/spec.cjs | 0 |
| PROP-193 | 19,347 | 835 | .spec/bin/spec.cjs, plugin/scripts/spec.cjs | 5 |
| PROP-180 | 17,599 | 285 | .spec/bin/spec.cjs, plugin/scripts/spec.cjs | 0 |
| PROP-170 | 20,895 | 1,359 | .spec/bin/spec.cjs, plugin/scripts/spec.cjs | 10 |
| PROP-189 | 817 | 284 | .spec/bin/spec.cjs, plugin/scripts/spec.cjs | 0 |
| PROP-149 | 8,257 | 284 | .spec/bin/spec.cjs, plugin/scripts/spec.cjs | 0 |
| PROP-135 | 21,299 | 624 | .spec/bin/spec.cjs, plugin/scripts/spec.cjs | 3 |
| PROP-127 | 20,701 | 404 | .spec/bin/spec.cjs, plugin/scripts/spec.cjs | 1 |
| BUG-010 | 4,471 | 284 | .spec/bin/spec.cjs, plugin/scripts/spec.cjs | 0 |
| PROP-119 | 16,524 | 285 | .spec/bin/spec.cjs, plugin/scripts/spec.cjs | 0 |
| TASK-013 | 3,107 | 49 | none | 0 |
| BUG-012 | 0 | 48 | none | 0 |

The generated entries cost about 285 tokens a brief; the 1 to 10 oversized files of PROP-193, PROP-170, PROP-135 and
PROP-127 add 120 to 1,100 more. The inline patches are not counted toward the budget; they have their own default of
22,500 tokens (PIP-013/R7), and they make PROP-170's reviewer prompt about 30,000 tokens in all. That is a decision about
the diff budget, not about the brief, and is left as it is (see "Open").

## The cuts

| Cut | Rules | Evidence |
| --- | --- | --- |
| The branch's delta stands in for the `changed:` list: features in scope, kept units and cited contracts come from what the branch changed; the list in the ticket is one comment line; a contract changed only through its members is quoted by those members | PIP-013/R8, R10, PIP-012/R4, R13, PIP-013/S14, S18 | PROP-193's tester brief 71,278 → 33,000 tokens with this cut alone |
| A rule or a contract in "New in the spec" is its first sentence, at most 100 characters | PIP-014/R8, S13 | PROP-210 tester: 1,804 → 306 |
| The ticket's copy of a done record leaves out `checklist`, `changed`, `documents`, `findings`, `blockers` and, outside the reviewer, `mutations` | PIP-012/R13, S24 | PROP-193 ticket 3,859 → 1,936 |
| An invariant is quoted when the ticket, a feature in scope or a kept unit names it, or it applies to a contract the ticket cites; the others are one line | PIP-012/R5, S11 | PROP-210 invariants 5,003 → 1,678 |
| The review checklist is a line per feature with the IDs; the units the branch changed carry their title | PIP-012/R9, S14 | reviewer checklist 8,460 → 887 (mean) |
| "## Re-verify" leaves out the features "## Neighbours" quotes; the cut neighbours are one line of IDs | PIP-012/R10, PIP-013/R4 | spec-writer Re-verify 1,348 → 166 (mean) |
| Steps 9 to 16 of the ladder: the text of what the ticket merely cites, then the listing of what it leaves alone, then invariants, decisions, the re-verify ring, answered questions and contracts, then the text of what the branch changed (last feature first), contracts one at a time | PIP-013/R3, R9, S4, S5, S9, S11, S15 to S19 | every brief now ends at its budget or at its floor |

What is never cut: the ticket (its stage records go to one line at step 14), the ID and title of every unit the branch
changed, the ID of every contract and the ID and title of every invariant, the first three merge failures.

## Before and after

Counted tokens per brief, before then after (budget in the column head; a cross marks a brief over 1.2 times its budget).
All 76 briefs end within 1.2 times their budget; 18% did before.

| Ticket | spec-writer (10,000) | spec-review (10,000) | tester (4,000) | implementer (6,000) | reviewer (8,000) |
| --- | ---: | ---: | ---: | ---: | ---: |
| PROP-210 | 22,528 → 9,889 | 19,731 → 9,378 | 21,400 → 3,283 | 21,700 → 5,991 | 30,343 → 7,888 |
| PROP-212 | 16,586 → 7,577 | 13,138 → 9,903 | 13,300 → 3,948 | 14,460 → 5,979 | 22,736 → 7,502 |
| BUG-011 | 7,256 → 6,343 | — | 4,351 → 3,528 | 5,949 → 5,037 | 9,116 → 6,273 |
| PROP-193 | 74,363 → 9,917 | 70,730 → 8,415 | 71,278 → 3,312 | 72,956 → 5,258 | 107,797 → 8,613 |
| PROP-180 | 38,891 → 9,962 | 36,106 → 9,972 | 37,496 → 2,791 | 38,640 → 5,972 | 50,182 → 8,240 |
| PROP-170 | 59,930 → 8,053 | 56,332 → 9,921 | 61,529 → 3,953 | 63,057 → 5,327 | 91,893 → 9,385 |
| PROP-189 | 9,316 → 9,250 | 9,603 → 9,595 | 5,078 → 2,903 | 5,239 → 5,490 | 8,231 → 7,551 |
| PROP-149 | 15,463 → 8,513 | 14,276 → 9,845 | 16,016 → 2,126 | 16,316 → 5,600 | 21,215 → 7,472 |
| PROP-135 | 57,022 → 9,910 | 53,819 → 9,975 | 57,261 → 3,440 | 58,647 → 3,979 | 80,576 → 6,744 |
| PROP-127 | 28,889 → 8,828 | 27,006 → 9,941 | 27,260 → 2,926 | 27,973 → 5,999 | 33,851 → 8,392 |
| BUG-010 | 4,905 → 4,499 | — | 3,724 → 3,354 | 4,140 → 3,770 | 4,887 → 4,215 |
| PROP-119 | 17,935 → 9,360 | 16,170 → 9,184 | 18,178 → 3,044 | 18,325 → 3,190 | 22,344 → 7,670 |
| TASK-013 | 11,388 → 9,930 | — | 10,029 → 3,398 | 10,322 → 5,976 | 11,908 → 7,532 |
| PROP-181 | 21,160 → 9,347 | 19,155 → 9,689 | 19,774 → 3,918 | 20,800 → 5,384 | 27,233 → 7,947 |
| PROP-186 | 41,446 → 8,692 | 38,163 → 9,668 | 39,705 → 2,667 | 40,753 → 5,887 | 58,534 → 8,038 |
| BUG-012 | 9,987 → 9,738 | — | 8,720 → 3,998 | 9,104 → 5,702 | 10,910 → 7,973 |

within 1.2×: before 14/76 (18%), after 76/76 (100%)

| Role | Budget | Briefs | Mean before | Mean after | Max before | Max after | Within 1.2× before | Within 1.2× after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| spec-writer | 10,000 | 16 | 27,316 | 8,738 | 74,363 | 9,962 | 5 | 16 |
| spec-review | 10,000 | 12 | 31,185 | 9,623 | 70,730 | 9,975 | 1 | 12 |
| tester | 4,000 | 16 | 25,943 | 3,286 | 71,278 | 3,998 | 2 | 16 |
| implementer | 6,000 | 16 | 26,773 | 5,283 | 72,956 | 5,999 | 3 | 16 |
| reviewer | 8,000 | 16 | 36,984 | 7,589 | 107,797 | 9,385 | 3 | 16 |

Mean tokens per section, before and after, per role:

**spec-writer** (mean tokens per brief, 16 briefs)

| Section | Before | After |
| --- | ---: | ---: |
| Features in scope | 11,802 | 3,036 |
| Contracts | 6,201 | 2,425 |
| Invariants | 2,851 | 588 |
| Ticket | 2,675 | 1,108 |
| Re-verify | 1,348 | 166 |
| Neighbours | 890 | 331 |
| Conventions | 525 | 525 |
| Decisions | 496 | 79 |

**spec-review** (mean tokens per brief, 12 briefs)

| Section | Before | After |
| --- | ---: | ---: |
| Features in scope | 14,779 | 3,365 |
| Spec delta | 11,172 | 11,172 |
| Contracts | 7,386 | 2,729 |
| Invariants | 3,333 | 1,101 |
| Ticket | 3,279 | 1,235 |
| Neighbours | 1,281 | 579 |
| Decisions | 587 | 102 |
| Spec-writer's checklist | 336 | 336 |

**tester** (mean tokens per brief, 16 briefs)

| Section | Before | After |
| --- | ---: | ---: |
| Features in scope | 11,390 | 630 |
| Contracts | 6,188 | 818 |
| Invariants | 2,851 | 188 |
| Ticket | 2,675 | 883 |
| New in the spec | 1,914 | 565 |
| Neighbours | 815 | 116 |
| head | 36 | 11 |
| Terms | 30 | 30 |

**implementer** (mean tokens per brief, 16 briefs)

| Section | Before | After |
| --- | ---: | ---: |
| Features in scope | 11,731 | 1,547 |
| Contracts | 6,195 | 1,463 |
| Invariants | 2,851 | 409 |
| Ticket | 2,675 | 951 |
| New in the spec | 1,904 | 556 |
| Neighbours | 815 | 195 |
| Decisions | 496 | 79 |
| head | 35 | 13 |

**reviewer** (mean tokens per brief, 16 briefs)

| Section | Before | After |
| --- | ---: | ---: |
| Features in scope | 11,802 | 1,998 |
| Diff | 9,301 | 9,301 |
| Review checklist | 8,460 | 887 |
| Contracts | 6,188 | 1,761 |
| Invariants | 2,851 | 479 |
| Ticket | 2,675 | 1,007 |
| New in the spec | 1,893 | 545 |
| Re-verify | 1,348 | 162 |

## What a role loses

- **A brief that fits its budget changes only where it was redundant:** invariants it did not name, the checklist's
  repeated text, the re-verify lines the neighbours repeat, a rule's text printed twice, the ticket's copy of lists
  another group shows.
- **A brief over its budget now reaches it.** The steps after step 8 cut the text of what the ticket merely cites, then
  the features it did not change, then the contracts and invariants, before the text of what the branch changed, and
  that only for the last feature first. A ticket that changes 70 units (PROP-193) gives the tester the changed text of
  the first feature in full and every other changed unit as an ID and title in "## New in the spec"; the role runs
  `spec show <ID>` for the rest. `roles/_shared.md` says so.
- **Where the budget is the limit, not the content:** PROP-210's tester needs about 8,000 tokens to hold its three
  features' changed scenarios and rules with their contracts; at 4,000 it gets the changed text of the first feature, the
  delta list and the contracts the branch changed.

## Open

- The reviewer's inline diff (default 22,500 tokens, PIP-013/R7) is larger than the rest of its brief for any change over
  a few hundred lines. Lowering `brief.reviewer.diff`, or listing the files by size, is the person's decision.
- A generated-file entry carries its whole replay command (PIP-016/R5): about 140 tokens an entry, 285 a brief. One command
  with the path as an argument would save half.
- The tester's 4,000 and the implementer's 6,000 budgets hold the delta of a small ticket only. They are kept, and the
  ladder makes every brief fit them.
- `spec lint --ci` compares unit definitions with `main`, which has been rewritten since: it reports one L035 error on the
  base of this branch and twelve more with this change, all on rules of PIP-012 and PIP-013 whose text this branch
  changes. Against this branch's own base (`--base 0b062dae`) it has 0 errors.

# Ticket storage measurement

The `spec` and `astro` clones started at `0aa8b8f8` and `8a92f199d`. Both clones were under
`/private/tmp/claude-501/ticket-store-measure/`. The source checkouts and this branch's
`tickets/` were left in their original layouts.

## Migration

| Clone | Definitions split | Stage events moved | Tickets archived | Definitions left active |
| --- | ---: | ---: | ---: | ---: |
| spec | 238 | 1,397 | 196 | 42 |
| astro | 348 | 1,620 | 303 | 45 |

In each clone the dry run and write reported the same counts. Write mode set format 3
and registered the union driver. A second write reported zero changes. Git showed unchanged
decision directories, including all 11 historical bypass ADRs in spec and all 119 in astro.
The round-trip test compares ticket data, bodies and question contents against a temporary
copy of this repository's actual tickets, in ID order.

## Size and runtime

Sizes are bytes per file. Active files are directly under the ticket folder, excluding
archived files. For runtime, a frozen CLI bundle ran one warm-up and seven fresh processes
per command and layout. The timing check alternated the before and after clones and ran both
with the base checked out. Other local tests shared the machine, so the absolute wall times
include scheduling and IO variation.

| Metric | spec before | spec after | astro before | astro after |
| --- | ---: | ---: | ---: | ---: |
| Active definition median | 4,221 | 1,763 | 4,060.5 | 1,245 |
| Active definition max | 99,367 | 4,358 | 84,904 | 15,351 |
| All active file median | 4,221 | 1,763 | 4,060.5 | 1,258 |
| All active file max | 99,367 | 4,358 | 84,904 | 31,787 |
| `spec queue` median | 10,482 ms | 3,238 ms | 10,799 ms | 3,142 ms |
| `spec stats` median | 9,913 ms | 3,806 ms | 9,660 ms | 4,029 ms |

- `spec queue` ranges were 8,540–11,334 ms before and
  2,402–3,601 ms after in spec, and 9,273–11,864 ms before and
  2,540–3,759 ms after in astro.
- `spec stats` ranges were 7,046–11,159 ms before and
  3,303–4,676 ms after in spec, and 8,944–11,270 ms before and
  3,227–4,291 ms after in astro.
- A first sequential run had lower absolute times. Queue medians were 3,536 → 1,714 ms
  in spec and 4,442 → 1,274 ms in astro. Stats medians were 8,014 → 1,630 ms in spec and
  2,466 → 1,605 ms in astro.
- The migrated spec clone had no active sidecars. Astro had two. Stats included archived
  tickets after migration.

## Role briefs

Token counts use the CLI's estimate of one token per four UTF-16 code units, rounded up.
Five sampled tickets were at their first stage. Their briefs already removed empty inline
history, so their counts were identical across layouts. The astro implementer ticket had
existing stage records and its brief fell by 3,020 estimated tokens.

| Clone | Role and ticket | Before | After |
| --- | --- | ---: | ---: |
| spec | tester BUG-012 | 9,125 | 9,125 |
| spec | spec-writer PROP-120 | 12,095 | 12,095 |
| spec | spec-writer PROP-126 | 10,719 | 10,719 |
| astro | tester BUG-030 | 3,662 | 3,662 |
| astro | tester BUG-032 | 1,545 | 1,545 |
| astro | implementer PROP-150 | 46,659 | 43,639 |

## Parallel stage simulation

Two branches forked the same revision in each layout. Each recorded a distinct stage on
one ticket exclusive to its branch and on one shared ticket. The writes used the file
store's update path, with status and stage fields held fixed to isolate history conflicts.
The count is the number of unmerged paths after a normal two-parent Git merge.

| Clone | Shared ticket | Before | After |
| --- | --- | ---: | ---: |
| spec | PROP-126 | 1 | 0 |
| astro | BUG-033 | 1 | 0 |

The legacy conflict was the shared Markdown definition in each clone. Both event records
survived each format-3 merge. The simulation held definition fields fixed, so it measured
concurrent history appends separately from edits to status, stage or other definition fields.

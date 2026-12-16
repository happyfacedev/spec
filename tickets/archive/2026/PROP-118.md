---
id: PROP-118
type: proposal
title: The decisions still in force move from DECISIONS.md into the spec's own decision units
status: done
stage: null
touches: [FMT-010, WSP-010, TKT-013]
violates: []
depends_on: []
changed: [ADR-001, ADR-002, ADR-013, ADR-014, ADR-015, ADR-016, ADR-017, ADR-018, ADR-019, ADR-020, ADR-021, ADR-022, ADR-023, ADR-024, ADR-025, ADR-026, ADR-027, ADR-028, ADR-029, ADR-030, ADR-031, ADR-032, ADR-033, ADR-034, ADR-035, ADR-036, ADR-037, ADR-038, ADR-039, ADR-040, ADR-041, ADR-042, ADR-043, ADR-044, ADR-045, ADR-046, ADR-047, ADR-048, ADR-049, ADR-050, ADR-051, ADR-052, ADR-053, ADR-054, ADR-055, ADR-056, ADR-057, ADR-058, ADR-059, ADR-060, ADR-061, ADR-062, ADR-063, ADR-064, ADR-065, ADR-066, ADR-067, ADR-068, ADR-069, ADR-070, ADR-071, ADR-072, ADR-073, FMT-010/S1, FMT-010/S2, FMT-010/S3, FMT-010/S4]
questions:
  - id: Q1
    kind: blocker
    text: "Which of X1 to X142 are still in force and worth a unit? Options: (a) only the ones a current contract, invariant or feature depends on, chosen by the spec-writer and listed for your yes before it writes them; (b) all 142; (c) a list you give."
    default: null
    cites: [FMT-010]
    answer: "(a): only the decisions a current contract, invariant or feature depends on; the spec-writer lists them for the person's yes before writing the units (approved in the 2026-11-22 scale review)"
    raised_by: null
  - id: Q2
    kind: blocker
    text: DECISIONS.md backlinks are required, but a done spec-writer report refuses that path. Arrange a person-owned history edit outside this stage or authorize the path for the migration.
    default: null
    cites: [FMT-010, INV-003, PIP-005/S2]
    answer: Do not edit DECISIONS.md in this ticket. It stays as the frozen historical record; each new ADR names the X-entries it came from in its own text, so the trail runs ADR -> DECISIONS.md, and no backlink in DECISIONS.md is needed. Drop the requirement for DECISIONS.md backlinks from the spec change.
    raised_by: spec-writer
  - id: Q3
    kind: blocker
    text: "The done check treats an invariant's Decisions line as a change to its rule. Allow metadata-only links to be recorded without requiring changed behaviour in a showing scenario. Its changes are kept in git stash \"PROP-118 spec-writer: blocked\"; the next spec-writer stage gets them back."
    default: null
    cites: [format.Invariant.decisions, PIP-007/S6, INV-001, INV-002, INV-003, INV-004, INV-005, INV-008, INV-010]
    answer: "Add no Decisions: lines to invariants in this ticket. Link from the ADR side only (each ADR cites the invariants, features and contracts it explains); spec show already lists the backlinks. Revert the invariant metadata edits and keep every other part of the migration."
    raised_by: spec-writer
  - id: Q4
    kind: blocker
    text: 'LNT-004 expects lint.Finding.fix to say README, but the existing CLI says docs/FORMAT.md. Resolve the stale scenario literals without changing ADR migration behavior. Its changes are kept in git stash "PROP-118 tester: blocked"; the next tester stage gets them back.'
    default: null
    cites: [lint.Finding.fix, LNT-004/S8, LNT-004/S9, LNT-004/S13, LNT-004/S15, LNT-004/S16]
    answer: "Owner decision: shrink the ticket instead. The ADR units cite the features, contracts and invariants they explain, and NO feature or contract gets a decisions/backlink line added (same rule as Q3 for invariants; spec show derives backlinks). Back to the spec-writer to remove every edit to features and contracts, keeping only the new ADR files (and their cites), so the features are unchanged and their scenarios fall out of this ticket's coverage. The tester's 223 named tests are not part of this ticket: the next tester stage drops its stash. The LNT-004 README vs docs/FORMAT.md mismatch is filed as its own ticket."
    raised_by: tester
---
Review of 2026-11-10. DECISIONS.md is 1,387 lines and 110 KB (X1 to X142): too large for a role or a person to read in one go, and outside the spec, so spec show, spec impact and briefs never reach it, while the spec's own decision format (FMT-010, spec/decisions/) holds only ten units, eight of them bypass records. The tool's design decisions live outside the tool's decision format. What I want: each decision that is still in force becomes an ADR unit in spec/decisions/, linked from the contracts and invariants it explains (the Decisions: line), so a brief that quotes a contract can quote why. DECISIONS.md stays as the dated history, with each migrated entry pointing at its ADR. This changes no behaviour, so it should run in the docs lane; a person sets lane: docs in this ticket's frontmatter before it starts.

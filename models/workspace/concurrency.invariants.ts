// Intent checks for observations from the workspace concurrency model.
interface Predecessor {
  readonly sharesCommittedEdit: boolean;
  readonly canProgress: boolean;
  readonly wouldCloseCycle: boolean;
  readonly holdsMerge: boolean;
}

interface MergeOrder {
  readonly predecessors: readonly Predecessor[];
  readonly requiredEvidenceAvailable: boolean;
  readonly evidenceRefused: boolean;
}

export const invariants = [
  {
    name: 'only shared edits with a predecessor that can progress hold a later merge',
    rule: 'PIP-027/R1, PIP-027/R2, PIP-027/S6, WSP-007/R5',
    violations: ({ predecessors, evidenceRefused }: MergeOrder) => {
      if (evidenceRefused) return [];
      return predecessors.flatMap(({ sharesCommittedEdit, canProgress, wouldCloseCycle, holdsMerge }) =>
        holdsMerge === (sharesCommittedEdit && canProgress && !wouldCloseCycle) ? [] : ['incorrect merge predecessor']);
    },
  },
  {
    name: 'unavailable evidence refuses merge order',
    rule: 'PIP-027/R3, PIP-027/S8, PIP-027/S26',
    violations: ({ requiredEvidenceAvailable, evidenceRefused }: MergeOrder) =>
      !requiredEvidenceAvailable && !evidenceRefused ? ['merge order decided without required evidence'] : [],
  },
];

export const witnesses = [
  {
    name: 'a startable predecessor with a shared edit holds a merge',
    rule: 'PIP-027/S6, WSP-007/S28',
    reached: (predecessor: Predecessor) =>
      predecessor.sharesCommittedEdit && predecessor.canProgress && predecessor.holdsMerge,
  },
  {
    name: 'an earlier shared edit with a live wait releases a later merge',
    rule: 'PIP-027/S20, PIP-027/S25',
    reached: (predecessor: Predecessor) =>
      predecessor.sharesCommittedEdit && !predecessor.canProgress && !predecessor.holdsMerge,
  },
  {
    name: 'an admission overlap without a shared edit leaves the merge free',
    rule: 'PIP-027/S21',
    reached: (predecessor: Predecessor & { readonly admissionOverlap: boolean }) =>
      predecessor.admissionOverlap && !predecessor.sharesCommittedEdit && !predecessor.holdsMerge,
  },
  {
    name: 'a sync that loses admission keeps saved stage work',
    rule: 'PIP-027/S12',
    reached: (start: { readonly synced: boolean; readonly admissionLost: boolean; readonly savedWorkKept: boolean }) =>
      start.synced && start.admissionLost && start.savedWorkKept,
  },
];

// Intent checks for observations from the workspace concurrency model.
// The setup checks (WSP-001) read an explorer edge ({ before, action, output }, with `before` a SetupState and `action.input` a
// { kind: 'add-existing', checkoutChange: 'same' | 'moved' | 'recreated' }, output 'retried' | 'already-present'); the merge-order
// checks (PIP-027) read one observation. Both kinds sit in the one literal array per registry that the guard and the impact index
// read, so each check keeps its own parameter as written.
import type { Edge } from '../explore';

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

interface SetupState {
  readonly pending: boolean;
  readonly commonFailureToken: string | null;
  readonly checkoutFailureToken: string | null;
}

type CheckoutChange = 'same' | 'moved' | 'recreated';
type SetupAction = { readonly kind: 'add-existing'; readonly checkoutChange: CheckoutChange };
type SetupResult = 'retried' | 'already-present';

function hasMatchingFailure({ commonFailureToken, checkoutFailureToken }: SetupState): boolean {
  const common = commonFailureToken?.trim() ?? '';
  return common !== '' && checkoutFailureToken?.trim() === common;
}

// What a check of this file may read. The array has one element type, and the checks read different things: the setup checks read
// an explorer edge, the merge-order checks one observation they name themselves (a Predecessor, a MergeOrder, a first-start record).
// A check receives the observation it declares or the edge; the intersection lets each parameter be typed from this one type.
type Observed = Edge<SetupState, SetupAction, SetupResult> & MergeOrder & Predecessor
  & { readonly admissionOverlap: boolean }
  & { readonly synced: boolean; readonly admissionLost: boolean; readonly savedWorkKept: boolean };

interface IntentInvariant {
  readonly name: string;
  readonly rule: string;
  readonly violations: (observed: Observed) => readonly string[];
}

interface IntentWitness {
  readonly name: string;
  readonly rule: string;
  readonly reached: (observed: Observed) => boolean;
}

export const invariants: readonly IntentInvariant[] = [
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
  {
    name: 'setup retries only for the current checkout or pending setup',
    rule: 'WSP-001/R5',
    violations: ({ before, output }) =>
      (output === 'retried') === (before.pending || hasMatchingFailure(before))
        ? []
        : ['add chose the wrong setup outcome for the current checkout'],
  },
];

export const witnesses: readonly IntentWitness[] = [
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
  {
    name: 'a moved checkout retries its failed setup',
    rule: 'WSP-001/S26',
    reached: ({ before, action, output }) =>
      action.input.checkoutChange === 'moved' && !before.pending
      && hasMatchingFailure(before) && output === 'retried',
  },
  {
    name: 'a recreated checkout ignores the previous failure',
    rule: 'WSP-001/S27',
    reached: ({ before, action, output }) =>
      action.input.checkoutChange === 'recreated' && !before.pending
      && !!before.commonFailureToken?.trim() && before.checkoutFailureToken === null
      && output === 'already-present',
  },
  {
    name: 'different tokens leave the existing checkout alone',
    rule: 'WSP-001/S28',
    reached: ({ before, action, output }) =>
      action.input.checkoutChange === 'same' && !before.pending
      && !!before.commonFailureToken?.trim() && !!before.checkoutFailureToken?.trim()
      && !hasMatchingFailure(before) && output === 'already-present',
  },
  {
    name: 'a legacy common marker alone leaves the existing checkout alone',
    rule: 'WSP-001/S28',
    reached: ({ before, action, output }) =>
      action.input.checkoutChange === 'same' && !before.pending
      && !!before.commonFailureToken?.trim() && before.checkoutFailureToken === null
      && output === 'already-present',
  },
];

import type { Invariant, Witness } from '../explore';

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

export const invariants: readonly Invariant<SetupState, SetupAction, SetupResult>[] = [
  {
    name: 'setup retries only for the current checkout or pending setup',
    rule: 'WSP-001/R5',
    violations: ({ before, output }) =>
      (output === 'retried') === (before.pending || hasMatchingFailure(before))
        ? []
        : ['add chose the wrong setup outcome for the current checkout'],
  },
];

export const witnesses: readonly Witness<SetupState, SetupAction, SetupResult>[] = [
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

// An ordinary start that has passed the earlier running, busy and terminal checks.
interface StartGateState {
  readonly hasCheckout: boolean;
  readonly openQuestion: boolean;
}

type StartGateAction = { readonly kind: 'ordinary-start' };
type StartEvent = 'initial-gate-passed' | 'checkout' | 'sync' | 'branch-gate' | 'admit';

interface StartGateResult {
  readonly outcome: 'question' | 'sync-conflict' | 'scope-gap' | 'started' | 'refused';
  readonly events: readonly StartEvent[];
  readonly containsBaseAtAdmission: boolean;
}

function precedes(events: readonly StartEvent[], first: StartEvent, second: StartEvent): boolean {
  const index = events.indexOf(first);
  return index >= 0 && index < events.indexOf(second);
}

export const startGateInvariants: readonly Invariant<StartGateState, StartGateAction, StartGateResult>[] = [
  {
    name: 'an open question stops an ordinary start before sync',
    rule: 'CLI-009/S12',
    violations: ({ before, output }) =>
      before.openQuestion && (output.outcome !== 'question' || output.events.includes('sync') || output.events.includes('admit'))
        ? ['start proceeded past an open question']
        : [],
  },
  {
    name: 'an ordinary start syncs in an eligible checkout before the branch gate',
    rule: 'PIP-002/R1, PIP-002/R6',
    violations: ({ before, output: { events, outcome } }) => {
      if (!events.includes('sync')) return [];
      if (!before.hasCheckout && !(precedes(events, 'initial-gate-passed', 'checkout') && precedes(events, 'checkout', 'sync'))) {
        return ['sync began without a checkout eligible for start'];
      }
      if (outcome === 'sync-conflict') {
        return events.includes('branch-gate') ? ['branch gate ran after a sync conflict'] : [];
      }
      return precedes(events, 'branch-gate', 'sync') ? ['branch gate ran before sync'] : [];
    },
  },
  {
    name: 'admission requires the branch gate and the current base',
    rule: 'PIP-002/R1, PIP-002/R6',
    violations: ({ output }) =>
      output.events.includes('admit') && !(precedes(output.events, 'branch-gate', 'admit') && output.containsBaseAtAdmission)
        ? ['stage was admitted without gating on a branch that contains the current base']
        : [],
  },
];

export const startGateWitnesses: readonly Witness<StartGateState, StartGateAction, StartGateResult>[] = [
  {
    name: 'sync exposes a scope gap',
    rule: 'PIP-002/S34, CLI-009/S23',
    reached: ({ before, output }) => before.hasCheckout && output.outcome === 'scope-gap'
      && precedes(output.events, 'sync', 'branch-gate') && !output.events.includes('admit'),
  },
  {
    name: 'a sync conflict reaches no branch gate',
    rule: 'PIP-002/S25, CLI-009/S24',
    reached: ({ before, output }) => before.hasCheckout && output.outcome === 'sync-conflict'
      && output.events.includes('sync') && !output.events.includes('branch-gate'),
  },
];

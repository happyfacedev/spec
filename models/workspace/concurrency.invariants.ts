// The workspace model's setup, merge-order and stage-start observations share the registries read by the model guard.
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

interface StartGateState {
  readonly hasCheckout: boolean;
  readonly preflightBlocked: boolean;
}

type StartGateAction = { readonly request: 'direct-start' | 'start' | 'restart' };
type StartEvent = 'preflight-passed' | 'checkout' | 'sync' | 'branch-gate' | 'admit';

interface StartGateResult {
  readonly outcome: 'preflight-refused' | 'sync-conflict' | 'scope-gap' | 'unresolved' | 'spec-error'
    | 'admission-refused' | 'stale-base' | 'lock-timeout' | 'stash-conflict' | 'started';
  readonly events: readonly StartEvent[];
  readonly containsBaseAtAdmission: boolean;
  readonly canUndo: boolean;
  readonly syncUndone: boolean;
  readonly switchedToTicket: boolean;
  readonly ticketCheckedOutBeforeRestore: boolean;
  readonly restoreAttempted: boolean;
  readonly checkoutAfter: 'ticket' | 'previous' | 'other' | 'none';
}

type StartGate = Edge<StartGateState, StartGateAction, StartGateResult>;

interface BatchLanding {
  readonly outcome: 'published' | 'refused' | 'indeterminate';
  readonly requestedTickets: readonly string[];
  readonly closedTickets: readonly string[];
  readonly testedCandidate: string | null;
  readonly verifiedCandidate: string | null;
  readonly publishedCandidate: string | null;
}

function closesRequestedTickets({ requestedTickets, closedTickets }: BatchLanding): boolean {
  return closedTickets.length === requestedTickets.length && requestedTickets.every(ticket => closedTickets.includes(ticket));
}

function precedes(events: readonly StartEvent[], first: StartEvent, second: StartEvent): boolean {
  const index = events.indexOf(first);
  return index >= 0 && index < events.indexOf(second);
}

// What a check of this file may read. The array has one element type, and the checks read different things: the setup checks read
// an explorer edge, the merge-order checks one observation they name themselves (a Predecessor, a MergeOrder, a first-start record).
// A check receives the observation it declares or the edge; the intersection lets each parameter be typed from this one type.
type Observed = Edge<SetupState, SetupAction, SetupResult> & MergeOrder & Predecessor & StartGate & BatchLanding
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
    name: 'landing publishes the tested and verified candidate with all its ticket closures',
    rule: 'WSP-012/R3, WSP-012/R4, WSP-012/S1, WSP-012/S3, WSP-012/S4',
    violations: (landing: BatchLanding) => {
      const { outcome, publishedCandidate, testedCandidate, verifiedCandidate, closedTickets } = landing;
      if (outcome === 'refused' && (publishedCandidate !== null || closedTickets.length > 0)) {
        return ['a refused landing published changes'];
      }
      if (publishedCandidate !== null && (publishedCandidate !== testedCandidate
        || publishedCandidate !== verifiedCandidate || !closesRequestedTickets(landing))) {
        return ['landing published an unchecked or incomplete batch'];
      }
      return outcome === 'published' && publishedCandidate === null ? ['landing reported a publication without a candidate'] : [];
    },
  },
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
  {
    name: 'preflight blockers stop starts before checkout and sync',
    rule: 'PIP-002/R1, CLI-009/S1, CLI-009/S12',
    violations: ({ before, output }: StartGate) =>
      before.preflightBlocked && (output.outcome !== 'preflight-refused'
        || output.events.some(event => event === 'checkout' || event === 'sync' || event === 'admit'))
        ? ['start proceeded past a preflight blocker']
        : [],
  },
  {
    name: 'sync finishes before the deferred branch gate',
    rule: 'PIP-002/R1, CLI-009/S11, CLI-009/S24',
    violations: ({ before, output: { events, outcome } }: StartGate) => {
      if (!events.includes('sync')) return [];
      if (!before.hasCheckout && !(precedes(events, 'preflight-passed', 'checkout') && precedes(events, 'checkout', 'sync'))) {
        return ['sync began before an eligible checkout existed'];
      }
      if (outcome === 'sync-conflict') {
        return events.includes('branch-gate') ? ['branch gate ran after a sync conflict'] : [];
      }
      return precedes(events, 'sync', 'branch-gate') ? [] : ['completed sync did not reach the deferred gate'];
    },
  },
  {
    name: 'admission requires a passed branch gate and the current base',
    rule: 'PIP-002/R1, PIP-002/R6, CLI-009/S26',
    violations: ({ output }: StartGate) =>
      output.events.includes('admit') && !((output.outcome === 'started' || output.outcome === 'stash-conflict')
        && precedes(output.events, 'branch-gate', 'admit') && output.containsBaseAtAdmission)
        ? ['stage was admitted without gating on a branch that contains the current base']
        : [],
  },
  {
    name: 'a refusal after sync undoes the sync when safe',
    rule: 'PIP-002/R6, CLI-009/S4, CLI-009/S26',
    violations: ({ output }: StartGate) =>
      precedes(output.events, 'sync', 'branch-gate') && !output.events.includes('admit') && output.syncUndone !== output.canUndo
        ? ['a refusal or read error did not follow the guarded sync undo']
        : [],
  },
  {
    name: 'only a base move before admission or a lock timeout can restore a direct start checkout',
    rule: 'PIP-002/R5, PIP-002/R6, PIP-002/R7, CLI-009/S27',
    violations: ({ action, output }: StartGate) => {
      const shouldAttemptRestore = action.input.request === 'direct-start'
        && output.switchedToTicket && output.ticketCheckedOutBeforeRestore
        && (output.outcome === 'stale-base' || output.outcome === 'lock-timeout');
      if (output.restoreAttempted !== shouldAttemptRestore) {
        return ['start handled the previous branch incorrectly'];
      }
      if (output.ticketCheckedOutBeforeRestore && !shouldAttemptRestore && output.checkoutAfter !== 'ticket') {
        return ['start did not keep the ticket branch checked out'];
      }
      return [];
    },
  },
  {
    name: 'a repository-lock timeout keeps a worktree created for the attempt',
    rule: 'PIP-002/R7, PIP-002/S23',
    violations: ({ before, action, output }: StartGate) =>
      action.input.request !== 'direct-start' && !before.hasCheckout && output.events.includes('checkout')
        && output.outcome === 'lock-timeout' && output.checkoutAfter !== 'ticket'
        ? ['start lost the worktree it created before the lock timeout']
        : [],
  },
];

export const witnesses: readonly IntentWitness[] = [
  {
    name: 'one landing publishes multiple ticket closures',
    rule: 'WSP-012/S1',
    reached: (landing: BatchLanding) => landing.outcome === 'published' && landing.requestedTickets.length > 1
      && closesRequestedTickets(landing),
  },
  {
    name: 'history refusal follows a passing batch gate and closes no ticket',
    rule: 'WSP-012/S4',
    reached: (landing: BatchLanding) => landing.outcome === 'refused' && landing.testedCandidate !== null
      && landing.verifiedCandidate === null && landing.publishedCandidate === null && landing.closedTickets.length === 0,
  },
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
  {
    name: 'sync exposes a scope gap',
    rule: 'PIP-002/S35, CLI-009/S23',
    reached: ({ output }: StartGate) => output.outcome === 'scope-gap'
      && precedes(output.events, 'sync', 'branch-gate') && output.syncUndone,
  },
  {
    name: 'a sync conflict reaches no branch gate',
    rule: 'PIP-002/S25, CLI-009/S24',
    reached: ({ output }: StartGate) => output.outcome === 'sync-conflict'
      && output.events.includes('sync') && !output.events.includes('branch-gate'),
  },
  {
    name: 'a restart undoes its sync on a deferred gate refusal',
    rule: 'CLI-007/S26, PIP-002/R6',
    reached: ({ action, output }: StartGate) => action.input.request === 'restart'
      && output.outcome === 'scope-gap' && output.syncUndone,
  },
  {
    name: 'a new base tip prevents admission after the gate',
    rule: 'CLI-009/S26, PIP-002/R6',
    reached: ({ output }: StartGate) => output.outcome === 'stale-base'
      && precedes(output.events, 'sync', 'branch-gate') && !output.containsBaseAtAdmission && output.syncUndone,
  },
  {
    name: 'a direct start leaves a scope gap in the ticket checkout',
    rule: 'CLI-009/S11, CLI-009/S27',
    reached: ({ action, output }: StartGate) => action.input.request === 'direct-start'
      && output.switchedToTicket && output.outcome === 'scope-gap' && output.syncUndone
      && !output.restoreAttempted && output.checkoutAfter === 'ticket',
  },
  {
    name: 'a direct start can return to the previous branch after the base moves',
    rule: 'CLI-009/S27',
    reached: ({ action, output }: StartGate) => action.input.request === 'direct-start'
      && output.switchedToTicket && output.outcome === 'stale-base' && output.syncUndone
      && output.restoreAttempted && output.checkoutAfter === 'previous',
  },
  {
    name: 'a timeout keeps the worktree created by next',
    rule: 'PIP-002/S23',
    reached: ({ before, action, output }: StartGate) => action.input.request === 'start'
      && !before.hasCheckout && output.events.includes('checkout') && output.outcome === 'lock-timeout'
      && output.syncUndone && output.checkoutAfter === 'ticket',
  },
];

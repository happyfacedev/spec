// Intent checks for observations from the scripted workspace model.
interface DoneAdmissionWait {
  readonly admissionBlockers: readonly string[];
  readonly planAfter: readonly string[];
  readonly doneTicket: string;
  readonly doneTicketInPlan: boolean;
  readonly testerWave: number | null;
}

type Evidence = 'recorded' | 'legacy-time' | 'unavailable';

interface PathDecision {
  readonly pathComparisonRequired: boolean;
  readonly pathEvidence: 'readable' | 'no-branch' | 'no-eligible-edits' | 'unavailable' | 'unsupported-git';
  readonly unitOverlapHolds: boolean;
  readonly sharesEligiblePath?: boolean;
  readonly checkedPresentTicketRef?: boolean;
  readonly outcome: 'refused-naming-base' | 'refused-for-tag' | 'refused-for-ambiguity' | 'refused-for-git-version' | 'unit-wait'
    | 'path-wait' | 'refused-for-paths' | 'other';
}

interface PathAdmission {
  readonly baseMissing: boolean;
  readonly baseIsTag?: boolean;
  readonly baseAmbiguous?: boolean;
  readonly reviewStage?: boolean;
  readonly plan: PathDecision;
  readonly admission: PathDecision;
}

function expectedPathOutcome(
  { baseMissing, baseIsTag, baseAmbiguous, reviewStage }: PathAdmission,
  decision: PathDecision,
): PathDecision['outcome'] {
  if (reviewStage) return 'other';
  if (baseAmbiguous) return 'refused-for-ambiguity';
  if (baseIsTag) return 'refused-for-tag';
  if (baseMissing) return 'refused-naming-base';
  if (decision.unitOverlapHolds) return 'unit-wait';
  if (!decision.pathComparisonRequired) return 'other';
  if (decision.pathEvidence === 'unsupported-git') return 'refused-for-git-version';
  if (decision.pathEvidence === 'unavailable') return 'refused-for-paths';
  if (decision.pathEvidence === 'readable' && decision.sharesEligiblePath) return 'path-wait';
  return 'other';
}

export const invariants = [
  {
    name: 'the plan keeps a live done-ticket overlap wait at wave two when it is the only wait',
    rule: 'PIP-027/S23, TKT-011/R8, TKT-011/R9',
    violations: ({ admissionBlockers, doneTicket, doneTicketInPlan, planAfter, testerWave }: DoneAdmissionWait) => {
      if (doneTicketInPlan || !admissionBlockers.includes(doneTicket)) return [];
      if (!planAfter.includes(doneTicket)) return ['plan lost the admission wait'];
      return planAfter.length === 1 && testerWave !== 2 ? ['sole omitted done blocker must place the tester in wave 2'] : [];
    },
  },
  {
    name: 'required first-start evidence may use the legacy time but cannot be missing',
    rule: 'PIP-027/R3, PIP-027/S8, PIP-027/S17',
    violations: ({ evidence, evidenceRefused }: { readonly evidence: Evidence; readonly evidenceRefused: boolean }) =>
      evidenceRefused === (evidence === 'unavailable') ? [] : ['incorrect first-start evidence decision'],
  },
  {
    name: 'plan and live stage admission require committed paths to decide overlap',
    rule: 'PIP-045/R1, PIP-045/R2, PIP-045/R3, PIP-045/S1, PIP-045/S2, PIP-045/S3, PIP-045/S4, PIP-045/S5, PIP-045/S6',
    violations: (state: PathAdmission) => [
      ...(state.plan.outcome === expectedPathOutcome(state, state.plan) ? [] : ['incorrect plan overlap decision']),
      ...(state.admission.outcome === expectedPathOutcome(state, state.admission) ? [] : ['incorrect live admission decision']),
      ...(state.plan.checkedPresentTicketRef || state.admission.checkedPresentTicketRef
        ? ['a resolved ticket tip must not require the ref existence check'] : []),
    ],
  },
];

export const witnesses = [
  {
    name: 'the later merge releases an earlier tester in wave two',
    rule: 'PIP-027/S19, PIP-027/S23, TKT-011/S17',
    reached: (wait: DoneAdmissionWait & { readonly landed: boolean; readonly admissionBlockersAfter: readonly string[] }) =>
      wait.testerWave === 2 && wait.planAfter.includes(wait.doneTicket)
      && wait.landed && !wait.admissionBlockersAfter.includes(wait.doneTicket),
  },
  {
    name: 'the merge clears an admission wait while the upstream dependency remains',
    rule: 'PIP-027/R1, PIP-027/S25',
    reached: (chain: { readonly landed: boolean; readonly admissionWaitBefore: boolean; readonly admissionWaitAfter: boolean;
      readonly dependencyWaitBefore: boolean; readonly dependencyWaitAfter: boolean }) =>
      chain.landed && chain.admissionWaitBefore && !chain.admissionWaitAfter
      && chain.dependencyWaitBefore && chain.dependencyWaitAfter,
  },
  {
    name: 'unavailable evidence after a start crash refuses the operation',
    rule: 'PIP-027/S8, PIP-027/S26',
    reached: (start: { readonly crashedBeforeRecording: boolean; readonly evidenceRefused: boolean }) =>
      start.crashedBeforeRecording && start.evidenceRefused,
  },
  {
    name: 'an unreadable running branch holds a file-changing start until evidence is readable',
    rule: 'PIP-045/S1',
    reached: ({ baseMissing, plan, admission, contenderRunning, evidenceRestored, overlapWaitAfter }: PathAdmission
      & { readonly contenderRunning: boolean; readonly evidenceRestored: boolean; readonly overlapWaitAfter: boolean }) =>
      contenderRunning && !baseMissing && !admission.unitOverlapHolds
      && admission.pathComparisonRequired && admission.pathEvidence === 'unavailable'
      && plan.outcome === 'refused-for-paths' && admission.outcome === 'refused-for-paths'
      && evidenceRestored && overlapWaitAfter,
  },
  {
    name: 'an unavailable path list leaves an established unit wait in place',
    rule: 'PIP-045/S3',
    reached: ({ baseMissing, plan, admission }: PathAdmission) =>
      !baseMissing && admission.unitOverlapHolds && admission.pathEvidence === 'unavailable'
      && plan.outcome === 'unit-wait' && admission.outcome === 'unit-wait',
  },
  {
    name: 'the configured remote-tracking base gives a path wait even when local main contains the contender',
    rule: 'PIP-045/S4',
    reached: ({ baseMissing, baseAmbiguous, plan, admission, configuredBaseRef, localMainContainsContender, configuredBaseContainsContender }: PathAdmission
      & { readonly configuredBaseRef: string; readonly localMainContainsContender: boolean; readonly configuredBaseContainsContender: boolean }) =>
      !baseMissing && !baseAmbiguous && configuredBaseRef === 'refs/remotes/origin/main'
      && localMainContainsContender && !configuredBaseContainsContender
      && plan.outcome === 'path-wait' && admission.outcome === 'path-wait',
  },
  {
    name: 'overlap refuses a short base name that matches both branch namespaces',
    rule: 'PIP-045/S4',
    reached: ({ baseAmbiguous, plan, admission }: PathAdmission) =>
      baseAmbiguous === true && plan.outcome === 'refused-for-ambiguity' && admission.outcome === 'refused-for-ambiguity',
  },
  {
    name: 'a ref probe on unsupported Git produces a version refusal for an absent ticket branch',
    rule: 'PIP-045/S6',
    reached: ({ baseMissing, plan, admission, ticketRefAbsent }: PathAdmission & { readonly ticketRefAbsent: boolean }) =>
      !baseMissing && ticketRefAbsent
      && plan.pathEvidence === 'unsupported-git' && admission.pathEvidence === 'unsupported-git'
      && plan.outcome === 'refused-for-git-version' && admission.outcome === 'refused-for-git-version',
  },
  {
    name: 'unsupported Git leaves a decisive unit wait in place',
    rule: 'PIP-045/S6',
    reached: ({ plan, admission }: PathAdmission) =>
      plan.pathEvidence === 'unsupported-git' && admission.pathEvidence === 'unsupported-git'
      && plan.unitOverlapHolds && admission.unitOverlapHolds
      && plan.outcome === 'unit-wait' && admission.outcome === 'unit-wait',
  },
];

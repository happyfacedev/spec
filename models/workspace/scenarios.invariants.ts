// Intent checks for observations from the scripted workspace model.
interface DoneAdmissionWait {
  readonly admissionBlockers: readonly string[];
  readonly planAfter: readonly string[];
  readonly doneTicket: string;
  readonly doneTicketInPlan: boolean;
  readonly testerWave: number | null;
}

type Evidence = 'recorded' | 'legacy-time' | 'unavailable';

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
];

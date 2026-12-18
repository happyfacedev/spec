import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitFixture, report, tempDir, validSpecWriterChecklist, validTesterMutations } from '../helpers';
import { config, entry, failed, gitOk, NOW, passed, put, quote, setTicket, withHistory } from './stage-selection-fixture';

type Role = 'spec-writer' | 'spec-review' | 'tester' | 'implementer' | 'reviewer';
type Lane = 'full' | 'tests' | 'build';
export const invariantId = 'models/workspace/turns.qnt#invariant/inv_held';
export const witnessId = 'models/workspace/turns.qnt#witness/w_waiter';
export const failureIds = [invariantId, witnessId];
export const failures = [
  { id: invariantId, kind: 'invariant', added: true, cites: ['CNV-001/S1'] },
  { id: witnessId, kind: 'witness', added: true, cites: ['CNV-001/S2'] },
] as const;
type Failure = { id: string; kind: string; added: boolean; cites: readonly string[] };
export const evidence = (rows: readonly Failure[] = failures) => 'SPEC_MODEL_FAILURES ' + JSON.stringify(rows);
export const protocol = (command: string, protocolGlobs = ['models/workspace/turns.*']) => ({
  command, stages: 'protocol', protocolGlobs,
});

export function protocolStage(options: {
  role?: Role;
  lane?: Lane;
  afterImplementer?: boolean;
  recordedBase?: string;
  checks: (marker: (label: string) => string) => unknown[];
  setup?: (dir: string) => void;
}) {
  const { role = 'tester', lane, afterImplementer = false, recordedBase } = options;
  const ticket = role === 'reviewer' || (role === 'implementer' && !lane) ? 'TASK-101' : 'PROP-205';
  const scratch = tempDir('protocol-stage-');
  const log = join(scratch, 'checks');
  const marker = (label: string) => `printf '%s\\n' "${label}:\${SPEC_CHECK_BASE:-}" >> ${quote(log)}`;
  const fx = gitFixture('protocol-stage-repo', {
    setup(dir) {
      config(dir, (cfg) => {
        cfg.checkCommands = options.checks(marker);
        cfg.testGlobs = ['tests/**', 'models/**'];
        cfg.testCommand = 'cp test-report.json "{report}"';
      });
      put(dir, 'test-report.json', JSON.stringify({
        testResults: [{ assertionResults: [
          role === 'tester' && !afterImplementer && lane !== 'tests'
            ? failed('CNV-001/S1 Send to active provider')
            : passed('CNV-001/S1 Send to active provider'),
          passed('CNV-001/S2 Active provider disabled'),
        ] }],
      }));
      put(dir, 'models/workspace/turns.qnt', 'module turns {\n  val inv_existing = true\n}\n');
      put(dir, 'models/workspace/turns.gate.json', '{\n  "witnesses": []\n}\n');
      setTicket(dir, ticket, (text) => {
        const history = [];
        if (role !== 'spec-writer' && ticket === 'PROP-205') {
          history.push(entry('spec-writer', lane === 'tests' ? { lane } : {}));
        }
        if (role !== 'spec-review' && ticket === 'PROP-205' && lane !== 'tests') history.push(entry('spec-review', { verdict: 'approve' }));
        if (role === 'implementer' && lane === 'full') history.push(entry('tester'));
        if (role === 'reviewer' || afterImplementer) history.push(entry('implementer'));
        const [first, ...later] = history;
        const routedHistory = first && recordedBase ? [{ ...first, routingBase: recordedBase }, ...later] : history;
        return withHistory(text.replace(/^status: open$/m, 'status: in_progress')
          .replace(/^stage: null$/m, `stage: ${role}${lane ? `\nlane: ${lane}` : ''}`), routedHistory);
      });
      options.setup?.(dir);
    },
  });
  gitOk(fx, 'switch', '-qc', 'ticket/' + ticket);
  const base = gitOk(fx, 'rev-parse', 'main');
  gitOk(fx, 'commit', '--allow-empty', '-qm', 'Distinct ticket tip');
  if (recordedBase !== undefined) {
    gitOk(fx, 'show', `${recordedBase}:spec/config.json`);
    put(fx.repo, `.git/spec/stages/${ticket}.json`, JSON.stringify({ stage: role, started: NOW, routingBase: recordedBase }));
    put(fx.repo, `.git/spec/stages/${ticket}.routing`, 'recorded\n');
  }

  function message(ids?: string[], blocked = false) {
    return report([
      `role: ${role}`, `ticket: ${ticket}`, `result: ${blocked ? 'blocked' : 'done'}`, 'summary: Finished',
      blocked ? `blockers: [{ text: waiting, cites: [${ticket}] }]` : '',
      !blocked && (role === 'spec-review' || role === 'reviewer') ? 'verdict: approve' : '',
      !blocked && role === 'spec-writer' ? validSpecWriterChecklist() : '',
      !blocked && role === 'tester' ? validTesterMutations('CNV-001/S1') : '',
      ids === undefined ? '' : 'expectedModelFailures: ' + JSON.stringify(ids),
    ].filter(Boolean).join('\n'));
  }
  const check = (ids?: string[], blocked = false) => fx.spec(message(ids, blocked), 'check-report', role, ticket, '--format', 'json');
  const advance = (ids?: string[]) => fx.spec(message(ids), 'ticket', 'advance', ticket, '--report', '-', '--format', 'json');
  return {
    fx, ticket, base, check, advance, message,
    events: () => existsSync(log) ? readFileSync(log, 'utf8').trimEnd().split('\n') : [],
  };
}

export function addProperties(repo: string) {
  put(repo, 'models/workspace/turns.qnt', 'module turns {\n  val inv_existing = true\n  val inv_held = false\n  val w_waiter = true\n}\n');
  put(repo, 'models/workspace/turns.gate.json', '{\n  "witnesses": [\n    { "name": "w_waiter", "step": "step", "samples": 1, "steps": 2 }\n  ]\n}\n');
}

export function failingProtocolStage(options: {
  lane?: Lane;
  role?: Role;
  afterImplementer?: boolean;
} = {}) {
  let command = '';
  const f = protocolStage({
    ...options,
    checks(marker) {
      command = marker('protocol') + '; sh protocol-fixture.sh';
      return [protocol(command)];
    },
    setup(dir) {
      put(dir, 'protocol-fixture.sh', `printf '%s\\n' ${quote(evidence())}\nexit 1\n`);
    },
  });
  addProperties(f.fx.repo);
  return { ...f, command };
}

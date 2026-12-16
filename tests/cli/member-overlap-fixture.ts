import { report, validSpecWriterChecklist } from '../helpers';
import { config, fixture, invoke, pinnedLayout, ticketPath, tree, write } from './next-waits-fixture';
import { history, overlapTicket, setState } from './overlap-fixture';

export const FIRST = 'PROP-901';
export const SECOND = 'PROP-903';
export const SIBLING = 'TASK-901';
export const SAME = 'TASK-902';
export const CONTRACT = 'options.Settings';
export const LIMIT = CONTRACT + '.limit';
export const TIMEOUT = CONTRACT + '.timeout';
export const RETRIES = CONTRACT + '.retries';
export const CONTRACTS = 'spec/modules/options/contracts.md';
export const MODULE = 'spec/modules/options/_module.md';

export const featurePath = (id: string, module = 'options') => `spec/modules/${module}/features/${id}-fixture.md`;
export const scenario = (n: number, step: string) => `### S${n}: Case ${n}\nGiven a request\nWhen the request runs\nThen ${step}`;
export function feature(id: string, cases: string[], fields: { module?: string; links?: string[]; rules?: string[] } = {}) {
  const { module = 'options', links = [], rules = [] } = fields;
  return [
    '---', 'id: ' + id, 'title: Fixture ' + id, 'module: ' + module, 'status: active', ...links, '---',
    '', '## Intent', 'Exercise the feature.', '', '## Behaviour', cases.join('\n\n'),
    '', '## Rules', rules.length ? rules.join('\n') : 'None', '', '## Out of scope', 'None', '',
  ].join('\n');
}
const moduleFile = (name: string, prefix: string) =>
  `---\nid: ${name}\nprefix: ${prefix}\ndomain: workspace\nstatus: active\n---\nFixture module.\n\n## Owns\n- Fixture settings\n\n## Non-goals\nNone\n`;

export function settings(members = [LIMIT, TIMEOUT], description = 'Options for a request.', separator = '\n\n') {
  return [
    '# options contracts', '', '### ' + CONTRACT, 'Kind: entity · Status: active', description, '',
    members.map((id) => `#### ${id}\nThe value of ${id.slice(id.lastIndexOf('.') + 1)}. Type: number`).join(separator), '',
  ].join('\n');
}

type State = NonNullable<Parameters<typeof setState>[2]>;

export const approved = (id: string) => history(id === FIRST ? 'PROP-201' : id, 'spec-writer', 'spec-review');

export function memberRepo(tickets: Record<string, State>, setup?: (dir: string) => void) {
  const fx = fixture('member-overlap', [], (dir) => {
    pinnedLayout(dir);
    config(dir, {
      testCommand: `printf '%s' '{"testResults":[{"assertionResults":[{"title":"fixture check","status":"passed"}]}]}' > "{report}"`,
    });
    write(dir, MODULE, moduleFile('options', 'OPT'));
    write(dir, CONTRACTS, settings());
    write(dir, featurePath('OPT-001'), feature('OPT-001', [scenario(1, 'a request starts')]));
    write(dir, featurePath('OPT-002'), feature('OPT-002', [scenario(1, `it reads ${TIMEOUT}`)], { links: [`reads: [${TIMEOUT}]`] }));
    write(dir, featurePath('OPT-003'), feature('OPT-003', [scenario(1, `it reads ${LIMIT}`)], { links: [`reads: [${LIMIT}]`] }));
    write(dir, 'spec/modules/orders/_module.md', moduleFile('orders', 'ORD'));
    write(dir, featurePath('ORD-001', 'orders'), feature('ORD-001', [scenario(1, 'an order is ready')], { module: 'orders' }));
    for (const [id, state] of Object.entries(tickets)) write(dir, ticketPath(id), overlapTicket(id, state));
    setup?.(dir);
  });
  const checkout = (id: string, state?: State, edits: Record<string, string> = {}) => {
    const dir = tree(fx, id);
    for (const [path, content] of Object.entries(edits)) write(dir, path, content);
    if (state) setState(dir, id, { ...tickets[id], ...state }, ...Object.keys(edits));
    return dir;
  };
  return { fx, checkout };
}

export const limitEdit = settings().replace('The value of limit.', 'The upper bound.');

export const advanceMember = (dir: string, id: string, member: string, cites: string) =>
  invoke(dir, ['ticket', 'advance', id], { stdin: report(
    `role: spec-writer\nticket: ${id}\nresult: done\nsummary: Refined a member\nchanged: [${member}]\n`
    + validSpecWriterChecklist(cites),
  ) });

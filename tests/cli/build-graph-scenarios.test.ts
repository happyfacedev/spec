import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { Graph } from '../../src/core/graph';
import * as files from '../../src/io/fs';
import { gitFixture } from '../helpers';
import { ALP, ALPHA_CONTRACTS, baseFile, citationProject } from './citation-fixture';

const GRAPH = '_generated/graph.json';

function chatProject() {
  const fx = gitFixture('spec-build-graph');
  const root = join(fx.repo, 'spec');
  const output = join(root, GRAPH);
  rmSync(output, { force: true });
  async function build() {
    const out = await fx.spec('', 'build');
    expect(out.code, out.stderr).toBe(0);
    expect(out.stdout.split('\n')).toContain(`wrote ${GRAPH}`);
    return readFileSync(output);
  }
  return { root, output, build };
}

function parseGraph(bytes: Buffer): Graph {
  return JSON.parse(bytes.toString('utf8')) as Graph;
}

async function chatGraph(): Promise<Graph> {
  return parseGraph(await chatProject().build());
}

function withQuestions(questions: string) {
  return citationProject({ [ALP]: baseFile(ALP).replace('status: active\n', `status: active\nquestions:\n${questions}\n`) });
}

it('GRF-003/S1 The top-level keys', async () => {
  const graph = await chatGraph();

  expect(graph).toBeTypeOf('object');
  expect(Object.keys(graph)).toEqual(['spec', 'nodes', 'edges', 'scenarios', 'questions', 'terms']);
  expect(graph.spec).toMatch(/^spec@[0-9a-f]{8}$/);
});

it('GRF-003/S2 A contract node', async () => {
  const { nodes } = await chatGraph();
  const expected = {
    id: 'conversation.DeliveryMeta',
    type: 'contract',
    kind: 'type',
    module: 'conversation',
    title: 'How a reply was delivered. A member that does not apply is left out.',
    status: 'active',
    file: 'modules/conversation/contracts.md',
    line: 24,
  };
  const node = nodes.find(({ id }) => id === expected.id);

  expect(node).toEqual(expected);
  expect(Object.keys(node ?? {})).toEqual(Object.keys(expected));
});

it("GRF-003/S3 A rule node takes its feature's module and status", async () => {
  const { nodes } = await chatGraph();

  expect(nodes).toContainEqual({
    id: 'PRV-002/R1',
    type: 'rule',
    module: 'providers',
    title: 'The fallback is used only when it is enabled in this workspace (INV-001)',
    status: 'active',
    file: 'modules/providers/features/PRV-002-fall-back-on-rate-limit.md',
    line: 46,
  });
});

it('GRF-003/S4 Modules and members carry no title', async () => {
  const { nodes } = await chatGraph();
  const module = nodes.find(({ id }) => id === 'providers');
  const member = nodes.find(({ id }) => id === 'conversation.Message.meta');

  expect(Object.keys(module ?? {}).sort()).toEqual(['file', 'id', 'line', 'status', 'type']);
  expect(Object.keys(member ?? {}).sort()).toEqual(['file', 'id', 'line', 'module', 'status', 'type']);
  expect(member).toMatchObject({ type: 'field', module: 'conversation' });
});

it('GRF-003/S5 Scenarios are listed apart, with what they cite', async () => {
  const { nodes, scenarios } = await chatGraph();

  expect(nodes.some(({ id, type }) => type === 'scenario' || /\/S\d+$/.test(id))).toBe(false);
  expect(scenarios[0]).toEqual({
    id: 'CNV-001/S1',
    feature: 'CNV-001',
    title: 'Send to active provider',
    cites: ['providers.ProviderConfig', 'providers.StreamReply', 'conversation.Message.content'],
  });
});

it("GRF-003/S6 A scenario's cites are not edges, a rule's are", async () => {
  const { edges } = await chatGraph();

  expect(edges.some(({ from }) => from === 'PRV-002/S4')).toBe(false);
  expect(edges).toContainEqual({ from: 'PRV-002/R1', to: 'INV-001', kind: 'cites' });
});

it('GRF-003/S7 Edges are sorted and each is listed once', async () => {
  const feature = baseFile(ALP)
    .replace('writes: [alpha.Widget]', 'writes: [alpha.Widget.size]\nobserves: [alpha.Widget.size]')
    .replace('Given no widget exists', 'Given alpha.Widget.size is 1\nAnd alpha.Widget.size10 is 10\nAnd alpha.Widget.size2 is 2')
    .replace('## Rules', `### S2: Widget remade
Given alpha.Widget.size is 2
When the user makes a widget of size 3
Then alpha.Widget.size is 3

## Rules`);
  const contracts = baseFile(ALPHA_CONTRACTS).replace('### alpha.WidgetMade', `#### alpha.Widget.size2
The second size. Type: number

#### alpha.Widget.size10
The tenth size. Type: number

### alpha.WidgetMade`);

  const { edges } = await citationProject({ [ALP]: feature, [ALPHA_CONTRACTS]: contracts }).graph();

  expect(edges.filter(({ from, to, kind }) => from === 'ALP-001' && to === 'alpha.Widget.size' && kind === 'reads')).toHaveLength(1);
  // Compare adjacent triples independently of the production sorter. The fixture's numbers fit in ten digits.
  const naturalKey = (id: string) => id.replace(/\d+/g, (digits) => digits.padStart(10, '0'));
  function key({ from, to, kind }: Graph['edges'][number]) {
    return [naturalKey(from), naturalKey(to), kind].join('\0');
  }
  let previous: Graph['edges'][number] | undefined;
  for (const edge of edges) {
    if (previous) {
      expect(key(previous) <= key(edge), `${JSON.stringify(previous)} before ${JSON.stringify(edge)}`).toBe(true);
    }
    previous = edge;
  }
});

it('GRF-003/S8 An open question and an answered one', async () => {
  const { questions } = await withQuestions(`  - id: Q2
    kind: preference
    text: Keep the current size?
    default: "yes"
    cites: []
    answer: "yes"
    raised_by: null
  - id: Q1
    kind: blocker
    text: Which sizes are supported?
    default: null
    cites: []
    answer: null
    raised_by: null`).graph();

  expect(questions).toEqual([
    { owner: 'ALP-001', id: 'Q1', kind: 'blocker', open: true },
    { owner: 'ALP-001', id: 'Q2', kind: 'preference', open: false },
  ]);
});

it("GRF-003/S9 A question's cites are edges from the question", async () => {
  const { edges } = await withQuestions(`  - id: Q1
    kind: blocker
    text: Which sizes are supported?
    default: null
    cites: [alpha.Widget.size]
    answer: null
    raised_by: null`).graph();

  expect(edges).toContainEqual({ from: 'ALP-001#Q1', to: 'alpha.Widget.size', kind: 'cites' });
});

it('GRF-003/S10 Terms list the features that use them', async () => {
  const { terms } = await chatGraph();
  const fallback = terms.find(({ term }) => term === 'Fallback');
  const message = terms.find(({ term }) => term === 'Message');

  expect(fallback?.usedBy).toEqual(['PRV-001', 'PRV-002', 'SET-001']);
  expect(message?.aliases).toEqual(['messages']);
  expect(message?.usedBy).toEqual(['CNV-001', 'CNV-002', 'CNV-003', 'PRV-001', 'PRV-002', 'PRV-003', 'SET-001']);
  expect(message?.usedBy).not.toContain('SET-002');
});

it('GRF-003/S11 Two builds give the same bytes', async () => {
  const spec = chatProject();
  const first = await spec.build();
  rmSync(spec.output);
  const loadDir = files.loadDir;
  // The filesystem loader sorts paths. Reverse its result for the workspace's spec load only.
  const reversed = vi.spyOn(files, 'loadDir').mockImplementation((...args) => {
    const loaded = loadDir(...args);
    return args[0] === spec.root ? loaded.reverse() : loaded;
  });
  try {
    const second = await spec.build();

    expect(reversed.mock.calls.some(([dir]) => dir === spec.root)).toBe(true);
    expect(second).toEqual(first);
    expect(parseGraph(second).spec).toBe(parseGraph(first).spec);
  } finally {
    reversed.mockRestore();
  }
});

it("GRF-003/S12 The file's layout", async () => {
  const text = (await chatProject().build()).toString('utf8');

  expect(text).not.toContain('\r');
  expect(text.endsWith('\n')).toBe(true);
  expect(text.endsWith('\n\n')).toBe(false);
  let depth = 0;
  for (const [i, line] of text.slice(0, -1).split('\n').entries()) {
    const content = line.trimStart();
    if (content.startsWith('}') || content.startsWith(']')) depth--;
    expect(line.length - content.length, `line ${i + 1}`).toBe(depth * 2);
    expect(line.slice(0, line.length - content.length), `line ${i + 1}`).toMatch(/^ *$/);
    if (content.endsWith('{') || content.endsWith('[')) depth++;
  }
});

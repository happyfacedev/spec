import { existsSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitFixture } from '../helpers';

const GRAPH = '_generated/graph.json';
const INDEX = 'index.md';
const SET_KEYS = 'modules/settings/features/SET-002-manage-api-keys.md';
const fixtureVersion = /^spec@[0-9a-f]{8}$/;
const fixtureSummary = /^spec@[0-9a-f]{8}: 54 nodes, 61 edges, 19 scenarios$/;
const stopped = 'build stopped: the spec does not parse';

type Fixture = ReturnType<typeof gitFixture>;
const specPath = (fx: Fixture, file: string) => join(fx.repo, 'spec', file);

function freshFixture() {
  const fx = gitFixture('spec-build-scenarios');
  rmSync(specPath(fx, INDEX), { force: true });
  rmSync(specPath(fx, '_generated'), { force: true, recursive: true });
  return fx;
}

async function builtFixture() {
  const fx = gitFixture('spec-build-scenarios');
  const out = await fx.spec('', 'build');
  expect(out.code, out.stderr).toBe(0);
  return fx;
}

function editKeys(fx: Fixture, before: string | RegExp, after: string) {
  const file = specPath(fx, SET_KEYS);
  writeFileSync(file, readFileSync(file, 'utf8').replace(before, after));
  return readFileSync(file, 'utf8');
}

function breakTitle(fx: Fixture) {
  const written = editKeys(fx, /^---\n[\s\S]*?\n---/, '---\nid: SET-002\ntitle: [broken\n---');
  expect(written.split('\n').slice(0, 4)).toEqual(['---', 'id: SET-002', 'title: [broken', '---']);
}

function generatedSnapshot(fx: Fixture, file: string) {
  const path = specPath(fx, file);
  const old = new Date('2000-01-01T00:00:00Z');
  utimesSync(path, old, old);
  const contents = readFileSync(path);
  return () => {
    expect(statSync(path).mtimeMs, file).toBe(old.getTime());
    expect(readFileSync(path), file).toEqual(contents);
  };
}

describe('GRF-001: Build the generated files', () => {
  it('GRF-001/S1 A first build writes both files', async () => {
    const fx = freshFixture();

    const out = await fx.spec('', 'build');

    expect(existsSync(specPath(fx, GRAPH))).toBe(true);
    expect(existsSync(specPath(fx, INDEX))).toBe(true);
    const [first, ...rest] = out.stdout.split('\n');
    expect(first).toMatch(fixtureSummary);
    expect(rest).toEqual([`wrote ${GRAPH}`, `wrote ${INDEX}`, '']);
    expect(out.code, out.stderr).toBe(0);
  });

  it('GRF-001/S2 A second build writes nothing', async () => {
    const fx = await builtFixture();
    const graphUnchanged = generatedSnapshot(fx, GRAPH);
    const indexUnchanged = generatedSnapshot(fx, INDEX);

    const out = await fx.spec('', 'build');

    graphUnchanged();
    indexUnchanged();
    const [first, ...rest] = out.stdout.split('\n');
    expect(first).toMatch(fixtureSummary);
    expect(rest).toEqual(['up to date', '']);
    expect(out.code, out.stderr).toBe(0);
  });

  it('GRF-001/S3 Only the file whose content changed is written', async () => {
    const fx = await builtFixture();
    const indexUnchanged = generatedSnapshot(fx, INDEX);
    const graphVersion = () => (JSON.parse(readFileSync(specPath(fx, GRAPH), 'utf8')) as { spec: string }).spec;
    const before = graphVersion();
    const written = editKeys(fx, 'Given no settings.ApiKey exists for "gpt"', 'Given no settings.ApiKey exists for "claude"');
    expect(written).toContain('Given no settings.ApiKey exists for "claude"');

    const out = await fx.spec('', 'build');

    expect(graphVersion()).not.toBe(before);
    indexUnchanged();
    expect(out.stdout.trimEnd().split('\n').filter((line) => line.startsWith('wrote '))).toEqual([`wrote ${GRAPH}`]);
    expect(out.stdout.endsWith(`\nwrote ${GRAPH}\n`)).toBe(true);
  });

  it('GRF-001/S4 The summary as JSON', async () => {
    const fx = await builtFixture();

    const out = await fx.spec('', 'build', '--format', 'json');

    expect(JSON.parse(out.stdout)).toEqual({
      spec: expect.stringMatching(fixtureVersion) as unknown,
      written: [], nodes: 54, edges: 61, scenarios: 19,
    });
    expect(out.code, out.stderr).toBe(0);
  });

  it('GRF-001/S5 A spec that does not parse stops the build', async () => {
    const fx = await builtFixture();
    const graphUnchanged = generatedSnapshot(fx, GRAPH);
    const indexUnchanged = generatedSnapshot(fx, INDEX);
    breakTitle(fx);

    const out = await fx.spec('', 'build');

    graphUnchanged();
    indexUnchanged();
    expect(out.stderr.split('\n').slice(0, 2)).toEqual([
      stopped,
      `${SET_KEYS}:3 error L001: invalid YAML: Flow sequence in block collection must be sufficiently indented and end with a ]`,
    ]);
    expect(out.stdout).toBe('');
    expect(out.code).toBe(1);
  });

  it('GRF-001/S6 The parse failure as JSON', async () => {
    const fx = gitFixture('spec-build-scenarios');
    breakTitle(fx);

    const out = await fx.spec('', 'build', '--format', 'json');

    const result = JSON.parse(out.stdout) as { written: string[]; findings: { rule: string; message: string }[] };
    expect(Object.keys(result)).toEqual(['spec', 'written', 'findings']);
    expect(result.written).toEqual([]);
    expect(result.findings[0]).toMatchObject({ rule: 'L001', severity: 'error', file: SET_KEYS, line: 3 });
    for (const f of result.findings) {
      expect(f.rule).toBe('L001');
      expect(f.message).toMatch(/^invalid YAML: /);
    }
    expect(out.stderr).toBe('');
    expect(out.code).toBe(1);
  });

  it('GRF-001/S7 Lint errors that are not parse errors do not stop the build', async () => {
    const fx = freshFixture();
    const written = editKeys(fx, 'writes: [settings.ApiKey]', 'writes: [settings.Nope]');
    expect(written).toContain('writes: [settings.Nope]');

    const out = await fx.spec('', 'build');

    expect(existsSync(specPath(fx, GRAPH))).toBe(true);
    expect(existsSync(specPath(fx, INDEX))).toBe(true);
    expect(out.code, out.stderr).toBe(0);
    expect((await fx.spec('', 'lint')).code).toBe(1);
  });

  it('GRF-001/S8 An unresolved YAML alias stops the build', async () => {
    const fx = await builtFixture();
    const graphUnchanged = generatedSnapshot(fx, GRAPH);
    const indexUnchanged = generatedSnapshot(fx, INDEX);
    const written = editKeys(fx, 'status: active', 'status: *nope');
    expect(written.split('\n')[4]).toBe('status: *nope');

    const out = await fx.spec('', 'build');

    graphUnchanged();
    indexUnchanged();
    const [header, diagnostic] = out.stderr.split('\n');
    expect(header).toBe(stopped);
    expect(diagnostic?.startsWith(`${SET_KEYS}:5 error L001: invalid YAML: Unresolved alias`)).toBe(true);
    expect(out.stdout).toBe('');
    expect(out.code).toBe(1);
  });
});

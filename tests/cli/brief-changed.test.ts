// PIP-013/S11, R5: what the ticket's branch changed keeps its ID and title in every role's brief, found by real
// git against the merge base with the base branch; without a repository or a base branch nothing counts as changed.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { gitFixture } from '../helpers';
import { OVER_BUDGET, diffGroup, expectListing, gitPatch, patches, rev } from './reviewer-diff-helpers';

type Fx = ReturnType<typeof gitFixture>;
const made: Fx[] = [];
afterAll(() => {
  for (const fx of made) fx.cleanup();
});

/** The text of one `## ` group, without its heading. */
const group = (text: string, name: string) => new RegExp(`(?:^|\\n)## ${name}\\n([\\s\\S]*?)(?=\\n## |$)`).exec(text)?.[1] ?? '';
const FEATURE = 'spec/modules/providers/features/PRV-001-stream-a-reply.md';
const ROLES = ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer'];
const SCENARIO = '### S4: Streams from gemini\nGiven providers.ProviderConfig has "gemini" as the active and enabled provider\nWhen providers.StreamReply runs for a message and "gemini" streams "Hi"\nThen providers.TokenStreamed is emitted once, with "Hi"\n\n## Rules';

/** chat-mini with every role's budget at 1 token, PRV-001/S4 added in the working tree and PROP-201 as the ticket. */
function fresh(prefix: string, opts: { onBranch: boolean }): Fx {
  const addScenario = (dir: string) => {
    const path = join(dir, FEATURE);
    writeFileSync(path, readFileSync(path, 'utf8').replace('## Rules', SCENARIO));
  };
  const fx = gitFixture(prefix, {
    setup: (dir) => {
      const path = join(dir, 'spec/config.json');
      const config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      const budgets = { ...Object.fromEntries(ROLES.map((r) => [`brief.${r}`, 1])), 'brief.reviewer.diff': 1 };
      writeFileSync(path, `${JSON.stringify({ ...config, budgets }, null, 2)}\n`);
      if (!opts.onBranch) addScenario(dir);
    },
  });
  made.push(fx);
  if (opts.onBranch) {
    fx.git('checkout', '-q', '-b', 'ticket/PROP-201');
    addScenario(fx.repo);
    writeFileSync(join(fx.repo, 'src/gemini.ts'), '// BRANCH-CODE-MARKER\nexport const gemini = 1;\n');
    fx.git('add', '-A');
    fx.git('commit', '-q', '-m', 'PROP-201 spec-writer: add a scenario');
  }
  return fx;
}

const WHOLE = '##### S4: Streams from gemini\nGiven providers.ProviderConfig has "gemini" as the active and enabled provider\nWhen providers.StreamReply runs for a message and "gemini" streams "Hi"\nThen providers.TokenStreamed is emitted once, with "Hi"';

function expectBriefWithoutBase(text: string, role: string): void {
  const features = group(text, 'Features in scope');
  expect(text, role).toContain('```ticket');
  if (role === 'reviewer') {
    // Without a base tip, R7 uses the 8,000-token default; this fixture fits without any cuts.
    expect(features, role).toContain(WHOLE);
    expect(features, role).not.toContain('- PRV-001/S4 Streams from gemini');
    expect(features, role).toContain('##### S1: Streams tokens');
    expect(features, role).not.toContain('Listed by title to fit the budget');
    expect(text, role).not.toContain('> Warning');
    return;
  }
  // Nothing counts as changed, so the feature is only a count at this budget (PIP-013/R9).
  expect(features, role).toContain('more scenarios and rules are not listed to fit the budget; run `spec show PRV-001`');
  expect(features, role).not.toContain('- PRV-001/S4 Streams from gemini');
  expect(features, role).not.toContain(WHOLE);
}

describe('PIP-013 what the ticket\'s branch changed is never dropped', () => {
  it("PIP-013/S11 What the ticket's branch changed is never dropped from any role's brief", async () => {
    const fx = fresh('spec-brief-changed', { onBranch: true });
    const base = rev(fx.repo, 'main');
    const tip = rev(fx.repo, 'HEAD');
    for (const role of ROLES) {
      const out = await fx.spec('', 'brief', role, 'PROP-201');
      expect(out.code, role).toBe(0);
      // With a budget of 1 token the unit keeps its ID and title: in "New in the spec", or for the spec-writer in its feature. Every other role has it whole.
      if (role === 'spec-writer') expect(out.stdout).not.toContain(WHOLE);
      else expect(group(out.stdout, 'Features in scope'), role).toContain(WHOLE);
      expect(out.stdout, role).not.toContain('##### S1: Streams tokens');
      if (role === 'spec-writer') expect(group(out.stdout, 'Features in scope'), role).toContain('- PRV-001/S4 Streams from gemini');
      else if (role !== 'spec-review') expect(group(out.stdout, 'New in the spec'), role).toContain('- PRV-001/S4 Streams from gemini (added)');
      if (role === 'spec-review') {
        expect(patches(group(out.stdout, 'Spec delta')).trimEnd()).toBe(gitPatch(fx.repo, base, tip, FEATURE).trimEnd());
      }
      if (role === 'reviewer') {
        const diff = diffGroup(out.stdout);
        expectListing(diff, OVER_BUDGET, fx.repo, base, tip, [['src/gemini.ts', '+2 / -0']]);
        expect(patches(diff)).toBe('');
      }
    }
  }, 120_000);

  it('PIP-013/S11 Without a git repository nothing counts as changed', async () => {
    const fx = fresh('spec-brief-changed-norepo', { onBranch: false });
    rmSync(join(fx.repo, '.git'), { recursive: true, force: true });
    for (const role of ROLES) {
      const out = await fx.spec('', 'brief', role, 'PROP-201');
      expect(out.code, role).toBe(0);
      expectBriefWithoutBase(out.stdout, role);
    }
  }, 120_000);

  it('PIP-013/S11 Without the base branch nothing counts as changed', async () => {
    const fx = fresh('spec-brief-changed-nobase', { onBranch: true });
    const moved = fx.git('branch', '-m', 'main', 'trunk');
    expect(moved.code, moved.stderr).toBe(0);
    for (const role of ROLES) {
      const out = await fx.spec('', 'brief', role, 'PROP-201');
      expect(out.code, role).toBe(0);
      expectBriefWithoutBase(out.stdout, role);
    }
  }, 120_000);
});

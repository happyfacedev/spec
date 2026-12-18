import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitFixture } from '../helpers';
import { config, put, TIMEOUT } from './stage-selection-fixture';

function beforeEdit(fx: ReturnType<typeof gitFixture>, tool: string, path: string) {
  const file = join(fx.repo, path);
  const payload = {
    tool_name: tool,
    tool_input: tool === 'NotebookEdit' ? { notebook_path: file } : { file_path: file },
    agent: 'main',
    run_id: 'astro-run-1',
    cwd: fx.repo,
  };
  return fx.spec(JSON.stringify(payload), 'hook', 'claude-code', 'before-edit');
}

it('INS-015/S1 A governed edit on the base branch is refused', async () => {
  const fx = gitFixture('spec-ins015-edit', {
    setup(dir) {
      config(dir, (cfg) => {
        cfg.enforce = { edits: true };
        cfg.specGlobs = ['models/**/*.qnt'];
        cfg.protectedGlobs = ['locked/**'];
      });
    },
  });
  const edits = [
    ['Edit', 'models/workspace/turns.qnt'],
    ['Write', 'src/new.ts'],
    ['NotebookEdit', 'tests/notebook.ipynb'],
    ['MultiEdit', 'locked/default.json'],
    ['Edit', 'spec/config.json'],
    ['Write', 'tickets/TASK-101.md'],
    ['Edit', '.spec/bin/spec.cjs'],
    ['Edit', '.spec/bypasses.jsonl'],
  ] as const;
  for (const [tool, path] of edits) {
    const denied = await beforeEdit(fx, tool, path);
    const parsed = JSON.parse(denied.stdout) as {
      hookSpecificOutput: { hookEventName: string; permissionDecision: string; permissionDecisionReason: string };
    };
    expect(parsed.hookSpecificOutput, path).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' });
    for (const command of ['/spec:feature', '/spec:change', '/spec:bug', 'spec bypass']) {
      expect(parsed.hookSpecificOutput.permissionDecisionReason, path).toContain(command);
    }
  }
  const allowed = await beforeEdit(fx, 'Edit', 'README.md');
  expect(allowed).toEqual({ stdout: '', stderr: '', code: 0 });
}, TIMEOUT);

it('INS-015/S35 The base edit guard silently allows an unmatched model file', async () => {
  const path = 'models/.gitignore';
  const fx = gitFixture('spec-ins015-unmatched-model', {
    setup(dir) {
      config(dir, (cfg) => { cfg.enforce = { edits: true }; });
      put(dir, path, '_generated/\n');
    },
  });
  const out = await beforeEdit(fx, 'Edit', path);
  expect(out).toEqual({ stdout: '', stderr: '', code: 0 });
}, TIMEOUT);

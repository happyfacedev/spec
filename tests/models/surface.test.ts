import { describe, expect, it } from 'vitest';
import { exactToken, linkSurface, unexpectedSurface } from '../../models/completeness/coverage';
import { extractSurface, type SurfaceKey } from '../../models/completeness/surface';

const cli = `
export const COMMANDS = new Set(['show']);
const OPTIONS = new Map([
  ['--format', ['value']],
  ['--count', ['switch', 'show']],
]);
const read = (env: NodeJS.ProcessEnv, key: string) => env[key];
const opts = { ...process.env };
export function run(args: { command: string }) {
  switch (args.command) {
    case 'show':
      return [opts.SPEC_SHOW, read(opts, 'SPEC_COUNT')];
  }
}
`;
const moduleFile = (owns: string, nonGoals = 'None') => `---
id: cli
prefix: CLI
domain: CLI
status: active
---

The CLI runs commands.

## Owns
${owns}

## Non-goals
${nonGoals}
`;

const files = (text: string) => new Map([['src/cli/fixture.ts', text]]);
const specs = (owns: string, nonGoals?: string) =>
  new Map([['spec/modules/cli/_module.md', moduleFile(owns, nonGoals)]]);
const id = ({ category, scope, name }: SurfaceKey) => [category, scope, name].join(':');

describe('CLI surface completeness', () => {
  it('finds a new registered option, direct and injected environment reads, and a new command', () => {
    const original = extractSurface(files(cli));
    expect(original.map(id)).toEqual([
      'command::show',
      'environment::SPEC_COUNT',
      'environment::SPEC_SHOW',
      'option:*:--format',
      'option:show:--count',
    ]);
    const changed = cli.replace("['show']", "['show', 'inspect']")
      .replace("  ['--count'", "  ['--full', ['switch', 'inspect']],\n  ['--count'")
      .replace("return [opts.SPEC_SHOW", "return [process.env.SPEC_NEW, opts.SPEC_SHOW")
      .replace("switch (args.command) {", "switch (args.command) {\n    case 'inspect': return opts['SPEC_REPORT'];");
    const additions = extractSurface(files(changed)).filter((element) => !original.some((old) => id(old) === id(element)));
    expect(additions.map(id)).toEqual(['command::inspect', 'environment::SPEC_NEW', 'environment::SPEC_REPORT', 'option:inspect:--full']);
    expect(additions.every(({ code }) => code[0]?.file === 'src/cli/fixture.ts' && code[0].line > 0)).toBe(true);
    const named = linkSurface(additions, specs('- `spec inspector` reads `SPEC_NEWER` with `--fuller`.', '- `spec inspect` and `SPEC_REPORT`.'));
    expect(unexpectedSurface(named, [])).toEqual(named);
    expect(unexpectedSurface(named, named.slice(0, 1)).map(id)).toEqual(['environment::SPEC_NEW', 'environment::SPEC_REPORT', 'option:inspect:--full']);
    expect(unexpectedSurface(linkSurface(additions, specs('- `spec inspect --full` reads `SPEC_NEW` and `SPEC_REPORT`.')), [])).toEqual([]);
  });

  it('finds dispatch-only and usage-only commands and ignores option-looking strings outside the registry', () => {
    const code = cli + `
const USAGE = 'usage: spec <command>\\n\\ncommands:\\n  sync  sync the project\\n';
function runExtra(args: { command: string }) {
  if (args.command === 'scan') return '--not-a-flag';
}
`;
    const surface = extractSurface(files(code)).map(id);
    expect(surface).toContain('command::scan');
    expect(surface).toContain('command::sync');
    expect(surface).not.toContain('option:*:--not-a-flag');
  });

  it('matches whole identifiers, option names, paths, and qualified fields with punctuation', () => {
    for (const [needle, text] of [
      ['SPEC_ROOT', 'Use `SPEC_ROOT`.'], ['--ci', '(`--ci=true`)'], ['.spec/bin', 'the .spec/bin/ folder'],
      ['format.Config.tickets', 'see format.Config.tickets.'],
    ]) expect(exactToken(needle ?? '').test(text ?? '')).toBe(true);
    for (const [needle, text] of [
      ['SPEC_ROOT', 'Use SPEC_ROOTS.'], ['--ci', 'Use --ci-fast.'], ['.spec/bin', 'only .spec/bin/spec'],
      ['format.Config.tickets', 'see format.Config.tickets.archiveOnMerge'],
    ]) expect(exactToken(needle ?? '').test(text ?? '')).toBe(false);
  });

  it('walks nested config objects and preserves locations for both config files', () => {
    const surface = extractSurface(new Map([
      ['src/core/schema.ts', `
        const Store = z.object({ dir: z.string() });
        export const ConfigSchema = z.strictObject({
          store: Store.optional(),
          checks: z.array(z.union([z.string(), z.strictObject({ command: z.string() })])),
        });
        export const LocalConfigSchema = z.looseObject({ device: z.string() });
      `],
    ]));
    expect(surface.map(id)).toEqual([
      'config:spec/config.json:checks',
      'config:spec/config.json:checks[].command',
      'config:spec/config.json:store',
      'config:spec/config.json:store.dir',
      'config:spec/config.local.json:device',
    ]);
  });
});

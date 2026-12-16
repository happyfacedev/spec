import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import ts from 'typescript';

interface Position {
  line: number;
  column: number;
}

interface Mutant {
  id: string;
  mutatorName: string;
  status: string;
  location: { start: Position; end: Position };
  replacement?: string;
}

interface Report {
  files: Record<string, { source: string; mutants: Mutant[] }>;
}

const suites = ['explorer', 'vitest'] as const;
const runs = suites.map((suite) => JSON.parse(readFileSync(`models/.mutation/${suite}.json`, 'utf8')) as Report);
const fingerprint = (run: Report) => JSON.stringify(
  Object.entries(run.files).flatMap(([file, { mutants }]) => mutants.map((m) =>
    JSON.stringify([file, m.mutatorName, m.location, m.replacement]))).sort(),
);
const [explorer, vitest] = runs;
if (!explorer || !vitest || fingerprint(explorer) !== fingerprint(vitest)) {
  throw new Error('Mutation suites did not report the same mutants');
}
const statuses = ['Killed', 'Timeout', 'Survived', 'NoCoverage', 'Ignored', 'CompileError', 'RuntimeError'] as const;
const isSurvivor = (status: string) => status === 'Survived' || status === 'NoCoverage';

function scored(mutants: readonly Mutant[]) {
  const count = (status: string) => mutants.filter((mutant) => mutant.status === status).length;
  const killed = count('Killed');
  const timeout = count('Timeout');
  const survivors = count('Survived') + count('NoCoverage');
  const detectedRate = 100 * (killed + timeout) / (killed + timeout + survivors);
  return [detectedRate.toFixed(2) + '%', ...statuses.map(count)];
}

function unit(source: ts.SourceFile, offset: number): string {
  for (const statement of source.statements) {
    if (offset < statement.getStart(source) || offset >= statement.getEnd()) continue;
    if (ts.isFunctionDeclaration(statement) && statement.name) return statement.name.text;
    if (ts.isVariableStatement(statement)) {
      const match = statement.declarationList.declarations.find((d) => offset >= d.getStart(source) && offset < d.getEnd());
      if (match) return match.name.getText(source);
    }
  }
  return '(file scope)';
}

console.log('| Suite | Stryker score | Killed | Timeout | Survived | No coverage | Ignored | Compile error | Runtime error |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const [i, suite] of suites.entries()) {
  const report = runs[i];
  if (!report) throw new Error(`Missing mutation report for ${suite}`);
  console.log('| ' + [suite, ...scored(Object.values(report.files).flatMap((f) => f.mutants))].join(' | ') + ' |');
}
// A mutant either suite detects counts for the union. The reports list the same mutants, not in the same order,
// so they are paired by what the mutant is: its file, mutator, span and replacement.
const detects = (status: string) => status === 'Killed' || status === 'Timeout';
const identity = (file: string, m: Mutant) => JSON.stringify([file, m.mutatorName, m.location, m.replacement]);
const unionOf = (file: string): Mutant[] => {
  const other = new Map((vitest.files[file]?.mutants ?? []).map((m) => [identity(file, m), m.status]));
  return (explorer.files[file]?.mutants ?? []).map((mutant) => {
    const status = other.get(identity(file, mutant));
    return detects(mutant.status) || (status !== undefined && detects(status)) ? { ...mutant, status: 'Killed' } : mutant;
  });
};
console.log('| union | ' + scored(Object.keys(explorer.files).flatMap(unionOf)).join(' | ') + ' |');
console.log('\n| Source file | Explorer score | Vitest score | Union score |');
console.log('| --- | ---: | ---: | ---: |');
for (const file of Object.keys(explorer.files).sort()) {
  const explorerMutants = explorer.files[file]?.mutants ?? [];
  const vitestMutants = vitest.files[file]?.mutants ?? [];
  console.log('| ' + [basename(file), scored(explorerMutants)[0], scored(vitestMutants)[0], scored(unionOf(file))[0]].join(' | ') + ' |');
}
const groups = new Map<string, [number, number]>();
const details = process.argv.includes('--details');
const lines: string[] = [];
for (const [i, suite] of suites.entries()) {
  const report = runs[i];
  if (!report) throw new Error(`Missing mutation report for ${suite}`);
  for (const [file, { source, mutants }] of Object.entries(report.files).sort(([a], [b]) => a < b ? -1 : 1)) {
    const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    for (const mutant of mutants.filter((entry) => isSurvivor(entry.status))) {
      const position = (p: Position) => syntax.getPositionOfLineAndCharacter(p.line - 1, p.column - 1);
      const start = position(mutant.location.start);
      const name = basename(file) + ' · ' + unit(syntax, start);
      const counts = groups.get(name) ?? [0, 0];
      if (suite === 'explorer') counts[0]++;
      else counts[1]++;
      groups.set(name, counts);
      if (details) lines.push(JSON.stringify({ suite, function: name, id: mutant.id, mutator: mutant.mutatorName,
        line: mutant.location.start.line, column: mutant.location.start.column,
        before: source.slice(start, position(mutant.location.end)), after: mutant.replacement }));
    }
  }
}
console.log('\n| Function or constant | Explorer survivors | Vitest survivors |');
console.log('| --- | ---: | ---: |');
for (const [group, counts] of [...groups.entries()].sort(([a], [b]) => a < b ? -1 : 1)) {
  console.log('| ' + [group, ...counts].join(' | ') + ' |');
}
if (details) for (const line of lines) console.log(line);

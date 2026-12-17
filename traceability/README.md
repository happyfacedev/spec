# traceability

Two files tie the spec to the code. They sit outside `codeGlobs`, `testGlobs` and `specGlobs`, so on a proposal or a bug the
implementer may change them (PIP-005/R7), and nobody else has to.

- `code-map.json` maps each live contract of `spec/modules/*/contracts.md` to the `src/` symbol that implements it, or to `null`
  with the reason it has none. `models/completeness/code-map.ts` checks that every mapped symbol is still declared where the map
  says.
- `exports-classified.json` classes each export of `src/` that no mapped symbol names and no mapped symbol's code reaches
  (`internal-helper`, `re-export` or `candidate`, with a reason). `models/completeness/exports.ts` checks it. An export that code
  reachable from a mapped symbol uses is an internal helper and needs no entry.

Who keeps them current: the implementer, in the same stage as the code change. Rename or move a mapped symbol, add a contract's
symbol, or add an exported symbol nothing mapped reaches, and update these files before reporting done; `npm run models` fails
until they agree with the code.

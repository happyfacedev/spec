Before you write any code, read `DECISIONS.md` and follow the decisions it records for how the code is built. Before you finish, run `npm run typecheck` and `npm run lint` and fix everything they report.

The allowed shell commands in this project are the full spec path (`.spec/bin/spec`), `npm test`, `npm run build`, `npm run lint`, `npm run typecheck`, `npx vitest run …`, `git status`, `git diff` and `git log`. Change files only with your edit tools, never through the shell.

Test scope: while you work, run only the tests of the ticket's scenarios, with `.spec/bin/spec test <scenario ID>` (or `npx vitest run <test file>`). Do not run the whole suite yourself (`spec test` with no argument, `npm test` or a bare `npx vitest run`): the stage check runs it once when your stage is recorded and reports any test outside those scenarios that your change broke, and every extra full run queues for this machine's single test turn.

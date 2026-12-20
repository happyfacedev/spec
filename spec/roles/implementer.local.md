Before you write any code, read `DECISIONS.md` and follow the decisions it records for how the code is built. Before you finish, run `npm run typecheck` and `npm run lint` and fix everything they report.

The allowed shell commands in this project are the full spec path (`.spec/bin/spec`), `npm run build`, `npm run lint`, `npm run typecheck`, `git status`, `git diff` and `git log`. Change files only with your edit tools, never through the shell.

While you work, run only the ticket's scenario tests with `.spec/bin/spec test <scenario ID>`.

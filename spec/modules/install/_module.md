---
id: install
prefix: INS
domain: platform
status: active
---
Putting spec into a repository and keeping the Claude Code plugin in step with it: the pinned project CLI, stage role prompts, plugin skills, hooks, manifest and the happyface marketplace registration.

## Owns
- `spec init <repo> --name <project>`, `spec init <repo> --update-roles [--yes]`
- `spec hook <harness> <event>`
- The Claude Code plugin and its skills/hooks, the pinned project CLI and settings
- The legacy project skill at `.claude/skills/<slug>-spec`, its launcher `.claude/skills/<slug>-spec/scripts/spec`, and its bundle `.claude/skills/<slug>-spec/scripts/spec.cjs` (INS-013)
- `spec upgrade [<repo>]`

## Non-goals
- What the spec files mean: format

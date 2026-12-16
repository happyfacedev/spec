---
id: PROP-084
type: proposal
title: Project additions to a role prompt live in their own file, and update-roles commits through the hooks
status: done
stage: null
touches: [INS-005]
violates: []
depends_on: []
changed: [INS-005, INS-005/R3, INS-005/R4, INS-005/R5, INS-005/S18, INS-005/S19, INS-005/S20, INS-005/S21, INS-005/S22, INS-014/S8, INS-015/R4, INS-015/R6, INS-015/S5, INS-015/S9, INS-015/S11, PIP-017/R11, PIP-017/S14, install.LocalRoleFile, install.LocalRoleFile.role, install.LocalRoleFile.text, install.RoleChange, install.RoleChange.extra, install.RoleFile, install.RoleUpdate, install.RoleUpdate.commit, install.RoleUpdate.moved, install.RolesCommitRefused, install.ShippedRole, install.ShippedRole.role, install.UpdateRoles]
questions: []
---
Measured on this repo (SELF-HOSTING P48). This week's prompt changes do not reach this repo's own stages: the tester's sweep of replaced behaviour (PROP-077), the implementer's `tests: true` hand-off mark (PROP-076), the review finding classes (PROP-063) and the mutation reset. `spec next` reads the installed spec/roles/<role>.md, and nothing refreshes it. Two problems block the refresh. (1) The installed tester.md carries project paragraphs the shipped prompt lacks ('Follow the patterns of the existing tests…', 'Before you finish, run npm run lint and npm run typecheck…'), so `spec init . --update-roles --yes` would drop them. (2) With the enforcement hooks installed, the refreshed files can only be committed through a person's bypass. Change: a project's own additions to a role live in spec/roles/<role>.local.md, which `spec next` appends to the role prompt after the shipped text. update-roles never touches .local.md, and it moves text the installed file has beyond the shipped prompt into .local.md the first time, saying so. update-roles commits the files it writes under a spec-owned marker with a `Spec-Bypass`-free trailer the hooks and verify-history accept, as ticket new and combine do. A role prompt change merged on this repo can then be applied with one `spec init . --update-roles --yes`.

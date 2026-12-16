---
id: PROP-122
type: proposal
title: A nested project's init does not take over the enclosing project's Git hooks
status: done
stage: null
touches: [INS-015]
violates: []
depends_on: []
changed: [INS-015, INS-015/S3, INS-018, INS-018/R1, INS-018/R2, INS-018/R3, INS-018/S1, INS-018/S2, INS-018/S3, INS-018/S4]
questions: []
---
Seen 2026-11-04 in spec's own repository: during TASK-001's review a probe ran `spec init` in a temporary folder inside the repository (.review-tmp-TASK-001/spec-ins005-later-init-R7bdHf). Because INS-015/S3 updates any existing spec-managed hook, init rewrote the repository's common pre-commit, pre-merge-commit and commit-msg hooks to point at that nested project. The folder was then deleted, so every hook now prints 'pinned CLI missing' and exits 0 (INS-015/S16): commit enforcement for the real project is silently off. Wanted: when an existing spec-managed hook already serves a different project path than the one being initialized or upgraded, init and upgrade leave that hook file unchanged and report it (naming both project paths and how to repoint it deliberately), like a project-owned hook. A spec-managed hook for the same project path is still updated as today. Also, a spec-managed hook whose recorded project path no longer exists may be taken over by the project being initialized, since it serves nothing.

---
id: PROP-111
type: proposal
title: When an upgrade's rollback itself fails, the backup is kept and the error reported
status: done
stage: null
touches: [INS-013]
violates: []
depends_on: []
changed: [INS-013/R8, INS-013/S34]
questions: []
---
Follow-up from PROP-107's reviewer, picked by the person on 2026-11-01. replacePinnedCli (src/cli/init.ts ~578-599) keeps the old bundle aside while it renames the new files into place and restores it if the launcher rename fails. If the restore itself fails (a second I/O error), the code deletes the aside copy and reports only the first error, so the person loses the one good copy and doesn't know .spec/bin is broken. Keep the aside backup when the restore fails, leave it in .spec/bin under a name the message gives, and report both errors with a line saying how to put the backup back by hand. Exit 1 as for any failed upgrade (INS-013/R7).

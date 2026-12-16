---
id: PROP-108
type: proposal
title: check-report takes --report-file, as ticket advance does
status: done
stage: null
touches: [PIP-004, CLI-001]
violates: []
depends_on: []
changed: [CLI-001, CLI-001/R4, CLI-001/S1, CLI-001/S16, PIP-004, PIP-004/R10, PIP-004/R11, PIP-004/R12, PIP-004/S24, PIP-004/S25, PIP-004/S26, PIP-004/S27, PIP-004/S28, pipeline.CheckReport, pipeline.CheckReport.message, pipeline.CheckReport.reportFile, pipeline.UnreadableReportFile, pipeline.UnreadableReportFile.path]
questions: []
---
Self-hosting finding P77, decided by the person on 2026-11-01. The shipped role prompts (PROP-103) tell every stage to save its report to the named file and run `spec check-report <role> <ID>` until 'report ok'. check-report reads only stdin and silently ignores `--report-file`: `spec check-report reviewer PROP-107 --report-file reports/PROP-107-r.md` answers 'the final message has no ```report block' even though the file holds a valid report. Three subagents could not run the check the prompts ask for. Make check-report accept `--report-file <path>` with the same meaning and precedence as `ticket advance --report-file` (PIP-018/R1), and refuse an unknown or unreadable path with a clear error. Keep stdin as before. If check-report can wait on something (a lock, a test run), it says so on stderr so a caller is not left guessing.

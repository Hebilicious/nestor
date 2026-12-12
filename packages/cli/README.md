# Nestor CLI

`@nestor/cli` serves the AcidCat `cli` target as the `nestor` command-line executable.

Run `moon run cli:build` to bundle `.artifacts/cli/main.js` and `.artifacts/cli/pull.js` (`moon run cli:daemon` runs the self-contained external polling service, and `moon run cli:pull` runs a single `--once` pull cycle).

## Single-repository briefing

With the Nestor URL and bearer token loaded and GitHub CLI signed in, run `moon run cli:pull -- --briefing-only --repo Hebilicious/gommage` to print one report. Set `NESTOR_BRIEFING_THREAD` to a dedicated T3 thread ID to queue the report there. The thread must accept an approval-required MCP session. Use `cli:daemon` with the same flags for recurring reports. Keep the thread dedicated to one repository. The sender checks the last 20 messages and skips an unchanged report.

Briefing mode reads GitHub and the Worker digest. It never claims a job or runs a sweep. A PR whose head has changed awaits a fresh classification. Older Workers omit pending jobs, so the report labels that data unavailable.

# Nestor CLI

`@nestor/cli` serves the AcidCat `cli` target as the `nestor` command-line executable.

Run `moon run cli:build` to bundle `.artifacts/cli/main.js` and `.artifacts/cli/pull.js` (`moon run cli:daemon` runs the self-contained external polling service, and `moon run cli:pull` runs a single `--once` pull cycle).

To dispatch a specific queued job without claiming earlier work, run `moon run cli:pull -- --repo owner/name --job <id>` against a Worker supporting targeted claims. A missing, mismatched or already claimed job returns idle.

## Project inboxes

With the Worker credentials loaded and GitHub CLI signed in, run `moon run cli:pull -- --briefing-only --repo <owner>/<repo>` to print the full report, including queued work and unclassified PRs.

Use `moon run cli:daemon -- --inbox` for recurring T3 delivery across enabled repositories. Add `--repo <owner>/<repo>` to limit delivery to one repository. Use `cli:pull` with the same flags for a single pass. Neither mode claims jobs or runs sweeps.

On the first decision, Nestor opens a conversation in the target repository’s T3 project. It looks under `NESTOR_REPOS_ROOT` (default `~/GitHub`), clones missing repositories with GitHub CLI and verifies the checkout root and GitHub origin. Nestor uses a short-lived full-access T3 client to manage the inbox. The project thread runs with full access so routine commands on owner follow-ups need no permission prompts. The reporting turn uses only the supplied evidence and takes no action.

Older inboxes opened in Nestor or with approval required move to new conversations in the target projects when idle. The previous conversations retain their history. A pinned thread must already belong to the target project. To reuse an existing conversation, set `NESTOR_BRIEFING_THREAD` and pass `--repo` on the first run. This also works with `--briefing-only`. The pinned thread must run with full access. Unset the variable before polling multiple repositories. The laptop stores thread IDs and decision keys under `$XDG_STATE_HOME/nestor/inboxes` (default `~/.local/state/nestor/inboxes`).

The printed briefing and the T3 inbox flag missing project skills, a missing or empty `AGENTS.md`, and missing configured release setup (default Kazix) on GitHub’s default branch. Each missing component can open the inbox on its own. Fixing one clears that finding on the next poll. Repeated checks stay quiet. The check does not edit the project.

Each project brief opens with the library’s purpose, effective maintenance tier and blueprint, followed by repository statistics and a tooling snapshot. A tier or blueprint change refreshes an outstanding brief once. Archived and unmaintained repositories receive no assignments. The tables cover the whole project. A missing download sample shows as unknown. Open Issues groups reports by symptom. Actionable gives the agents a plan that starts with modernization, then covers eligible Renovate updates and replies or independent fixes for remaining reports. Each line explains what breaks or changes and recommends an action. Human reports include author, contribution status and dates. PRs opened by T3 under your GitHub account are your own work. Only credit outside human contributors. Keep the repository’s authorship rules intact. For outside PRs, start from the default branch and independently implement the behavior. Link the original PR, name the contributor and preserve their GitHub Co-authored-by trailer when squashing. The report separates PR checks from default branch CI. “No checks” means GitHub reported none on that commit. Nestor compares the reports with recent commits and the latest GitHub release. For public projects it also samples package manifests and default branch source files touched by open PRs. These excerpts can explain why an upgrade might help. They cannot prove a fix shipped or passed tests.

Reply in the conversation to approve the plan, narrow it, investigate or dismiss a decision. Approving modernization includes project instructions, installed skills, compatibility tests and matching docs. Maintenance projects upgrade templates on demand. Once the last decision is acknowledged, closed or superseded, Nestor settles the thread on the next poll. New decisions wake it. Nestor waits while a run or approval is pending or the thread is archived or snoozed.

When a provider runs out of credit or quota, Nestor retries the briefing in the same thread. It uses the configured implementation models followed by review models, skipping exhausted providers. If every provider is unavailable, the next poll tries again. The last working model stays selected for replies.

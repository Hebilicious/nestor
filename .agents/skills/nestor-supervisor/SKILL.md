---
name: nestor-supervisor
description: Run Nestor's laptop Supervisor protocol on manual dispatches (routine polling runs outside T3 via the self-contained `.artifacts/cli/pull.js` daemon + `OrchestratorHarness`); claim queued jobs over HTTPS MCP/CLI, reconcile lost launch replies, launch isolated worktree threads, run cross-model reviews, and enforce zero local checkout of external PRs.
---

Act as Nestor's thin laptop execution adapter. Keep all policy, scheduling, and state in the remote `NestorDO` control plane; perform only local git/agent orchestration here.

## Environment

Supply `NESTOR_URL` (`https://...`) and `NESTOR_BEARER_TOKEN` at invocation time (via `varlock run --` or operator environment). Pass the raw token only inside HTTP `Authorization: Bearer` headers to HTTPS endpoints.

## Protocol (per pull tick)

1. **Pull:** Call MCP tool `nestor_jobs_claim` (or run `varlock run -- node .artifacts/cli/main.js callCapability nestor.jobs.claim '{"orchestrator":"t3"}'`) using any `exhaustedProviders` tracked in this session. Stop immediately when `job` is `null`.
2. **External-PR gate:** Whenever `job.kind` involves a pull request (`pr` or `review`) with a `refNumber`, query `gh pr view <ref> --repo <repo> --json isCrossRepository,authorAssociation,author` structurally before creating any workspace. Handle external contributor PRs read-only via GitHub API and diffs, and report `outcome: "blocked"` (including `refNumber`) rather than checking out, building, or running external PR code locally.
3. **External-issue gate:** Whenever `job.kind === "issue"`, verify `job.issueTrust?.ownerApproved` (or verify `author_association === "OWNER"` matching the repo owner via `gh api`) before launching any thread. Never launch unapproved `[external-issue]` jobs, and always launch owner-approved external issues in restricted `approval-required` mode with explicit untrusted-data isolation.
4. **Reconcile lost launch replies:** Before spawning a new thread, query existing T3 threads (`t3_thread_list`) and open GitHub PRs (`gh pr list`) for `job.clientRequestId`. When a matching thread or PR already exists, attach it and call `nestor_jobs_report` directly rather than spawning a duplicate.
5. **Dispatch:** Launch an isolated git worktree thread via `t3_thread_launch` (`workspaceStrategy: "worktree"`) pinned strictly to `job.assignedModel` (`driverKind`/`provider`, `model`, `options`) and passing `clientRequestId: job.clientRequestId`. Report `"running"` with `orchestratorRef` once launched, and instruct the child to include `ClientRequestId: <id>` in commit/PR metadata.
6. **Cross-model review:** Use `job.reviewModel` (always a distinct model family from `implFamily`) for PR review passes via read-only `delegate_task`.
7. **Report:** Call `nestor_jobs_report` with `id`, `claimToken`, `orchestratorRef`, `headSha`, `refNumber`, `summary`, and `outcome`:
   - Report `"quota_limit"` with `exhaustedProvider: job.assignedModel.provider` immediately when a provider hits rate/usage limits so the Worker falls back along the model ladder.
   - Report `"pr_opened"` / `"needs_review"` once work is pushed so the Worker enqueues follow-up review/automerge evaluation.

## Scheduled Polling vs. On-Demand Dispatch

Routine polling runs outside T3 Code via the self-contained service `.artifacts/cli/pull.js` (`moon run cli:daemon`, reading cadence from `--interval` / `NESTOR_POLL_INTERVAL` / `nestor_config_get` `"schedules"`, or one-shot `--once` via `moon run cli:pull`), spending zero LLM tokens and keeping zero polling threads open when idle. Use this skill when running or debugging a manual dispatch inside an interactive T3 session.

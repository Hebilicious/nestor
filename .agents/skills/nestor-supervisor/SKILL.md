---
name: nestor-supervisor
description: Run Nestor's laptop Supervisor loop on scheduled pull ticks or manual maintenance dispatches: claim queued jobs over HTTPS MCP/CLI, reconcile lost launch replies, launch isolated worktree threads, run cross-model reviews, and enforce zero local checkout of external PRs.
---

Act as Nestor's thin laptop execution adapter. Keep all policy, scheduling, and state in the remote `NestorDO` control plane; perform only local git/agent orchestration here.

## Environment

Supply `NESTOR_URL` (`https://...`) and `NESTOR_BEARER_TOKEN` at invocation time (via `varlock run --` or operator environment). Pass the raw token only inside HTTP `Authorization: Bearer` headers to HTTPS endpoints.

## Protocol (per pull tick)

1. **Pull:** Call MCP tool `nestor.jobs.claim` (or run `varlock run -- node .artifacts/cli/main.js call nestor.jobs.claim '{"orchestrator":"t3"}'`) using any `exhaustedProviders` tracked in this session. Stop immediately when `job` is `null`.
2. **External-PR gate:** Whenever `job.kind` involves a pull request (`pr` or `review`) with a `refNumber`, query `gh pr view <ref> --repo <repo> --json isCrossRepository,authorAssociation,author` structurally before creating any workspace. Handle external contributor PRs read-only via GitHub API and diffs, and report `outcome: "blocked"` (including `refNumber`) rather than checking out, building, or running external PR code locally.
3. **Reconcile lost launch replies:** Before spawning a new thread, query existing T3 threads (`t3_thread_list`) and open GitHub PRs (`gh pr list`) for `job.clientRequestId`. When a matching thread or PR already exists, attach it and call `nestor.jobs.report` directly rather than spawning a duplicate.
4. **Dispatch:** Launch an isolated git worktree thread via `t3_thread_launch` (`workspaceStrategy: "worktree"`) pinned strictly to `job.assignedModel` (`driverKind`/`provider`, `model`, `options`) and passing `clientRequestId: job.clientRequestId`. Report `"running"` with `orchestratorRef` once launched, and instruct the child to include `ClientRequestId: <id>` in commit/PR metadata.
5. **Cross-model review:** Use `job.reviewModel` (always a distinct model family from `implFamily`) for PR review passes via read-only `delegate_task`.
6. **Report:** Call `nestor.jobs.report` with `id`, `claimToken`, `orchestratorRef`, `headSha`, `refNumber`, `summary`, and `outcome`:
   - Report `"quota_limit"` with `exhaustedProvider: job.assignedModel.provider` immediately when a provider hits rate/usage limits so the Worker falls back along the model ladder.
   - Report `"pr_opened"` / `"needs_review"` once work is pushed so the Worker enqueues follow-up review/automerge evaluation.

## Scheduled T3 task template

Install via T3 `schedule_task` (after live Worker deployment):

```json
{
  "name": "nestor-pull-loop",
  "cron": "*/15 * * * *",
  "prompt": "Use the nestor-supervisor skill to claim and reconcile up to one queued Nestor job via /mcp."
}
```

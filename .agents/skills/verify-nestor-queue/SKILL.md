---
name: verify-nestor-queue
description: Formally verify NestorDO job-lease, review-round, external-author approval, and cross-model invariants with TLA+ and everystate. Use when editing `packages/nestor/src/job-lease.machine.ts`, `packages/nestor/src/queue.ts`, `packages/nestor/src/sweep.ts` ledger transitions, or `packages/nestor/src/sql/` lease mutations, or when auditing `NestorQueue.tla` drift.
---

# Verify Nestor Queue

Exhaustively model-checks Nestor's Durable Object job-lease protocol in `packages/nestor/specs/NestorQueue.tla` (`packages/nestor/specs/NestorQueue.cfg`) using `everystate` (`moon run nestor:model-check`).

- **Last synced commit:** `fdd6a2c` (`fix(nestor,node-runtime): scope VaporPress gate, supersede stale Renovate batches, and fail over on inbox 429 errors (#44)`).
- Move the sync commit forward only after confirming that `NestorQueue.tla` matches the covered code at the new commit and `moon run nestor:model-check` passes.

## Covered code

If a change touches any file or symbol below, run this check before handing off:

| File | Covered logic | TLA+ actions |
| --- | --- | --- |
| `packages/nestor/src/job-lease.machine.ts` | `jobLeaseMachine`, `evaluateJobClaimTransition`, `evaluateJobReportTransition`, `evaluateJobApproveTransition`, `canRetrySkillsJob` | `ApproveExternalIssue`, `Claim`, `ReportRunning`, `ExpireLease`, `ReportQuotaLimit`, `ReportChangesRequested`, `ReportNeedsReview`, `ReportTerminal`, `RetrySkills` |
| `packages/nestor/src/queue.ts` | `reapExpiredLeasesSync`, `resolveClaimContexts`, `claimNextJob`, `validateReportTarget`, `buildReportUpdatePayload`, `applyJobReportSync`, `reportJobOutcome`, `approveExternalIssueJob`, `runScheduledLeaseReaper` | `ApproveExternalIssue`, `Claim`, `ReportRunning`, `ExpireLease`, `ReportQuotaLimit`, `ReportChangesRequested`, `ReportNeedsReview`, `ReportTerminal` |
| `packages/nestor/src/sweep.ts` | `enqueueTriagedIssues` (external-author `needs_review` gate), `enqueueTemplateSyncJobs` (`canRetrySkillsJob`), `retireStaleQueuedRenovateBatchesSync` | `Init`, `RetrySkills`, `RetireQueuedRenovateBatch` |
| `packages/nestor/src/sql/mark_job_claimed.sql` | Atomic `queued` → `claimed` lease acquisition and `attempts + 1` | `Claim` |
| `packages/nestor/src/sql/update_ledger_job_report.sql` | Token-guarded report write (`WHERE id = :id AND claim_token = :expected_claim_token`) | `ReportRunning`, `ReportQuotaLimit`, `ReportChangesRequested`, `ReportNeedsReview`, `ReportTerminal` |
| `packages/nestor/src/sql/requeue_expired_leases.sql` & `fail_expired_leases.sql` | Atomic expired-lease recovery split by `attempts < max_attempts` | `ExpireLease` |
| `packages/nestor/src/sql/approve_external_issue_job.sql` | Atomic `needs_review` → `queued` owner approval for external issues | `ApproveExternalIssue` |

### Verified lease digests

Checked automatically by `moon run nestor:check-model-sync` (`tools/check-model-sync.nu`) in `app:verify` and `lefthook` `pre-push`. Update these SHA-256 hashes (computed via `open --raw <file> | hash sha256` in Nushell) only after confirming `NestorQueue.tla` matches the updated code:

- `packages/nestor/src/job-lease.machine.ts`: `b8bf3a0a684eebe24b648f787f003bf74f80fed71206de5e2bbe938fe8f993bf`
- `packages/nestor/src/queue.ts`: `6b039ab402871f30b2ba08fb383c4311f9cfa9e61adf71e820cc13521413e92c`
- `packages/nestor/src/sql/mark_job_claimed.sql`: `1bd2147df842853e4456fb98bd6c97a41d407756219dce01e6f1a649d67346d3`
- `packages/nestor/src/sql/update_ledger_job_report.sql`: `05c36c4b79796cba81059efb4675c4f6bf9b8af4874bc8ddc29dc6277b3a7e4c`
- `packages/nestor/src/sql/requeue_expired_leases.sql`: `bce12c2c5e7a7e56656e8642cbdec7546509e3b366f5a39549b1968e71551202`
- `packages/nestor/src/sql/fail_expired_leases.sql`: `8c3ad5f2d2a55f0e77e107c60da549fd77c2eea4ebc1fa17fe4b30378a520083`
- `packages/nestor/src/sql/approve_external_issue_job.sql`: `818893cbca849e0cfd331ced8a8bc0941706960111ae796a95538034dbdd6da6`

## Properties and harms

| Invariant | Promise | Harm if broken |
| --- | --- | --- |
| `ExclusiveClaim` | A job holds a non-null worker and claim token if and only if its status is `claimed` or `running`. | Leaked leases block recovery or two workers execute the same job concurrently. |
| `HolderOwnsActiveToken` | While a job is active, its current holder owns `claimToken` and no other worker holds that token. | A competing worker passes token validation and hijacks an active lease. |
| `NoStaleWorkerMutation` | Every accepted report comes from the worker currently holding the lease. | An expired worker overwrites or closes a job after another worker reclaimed it. |
| `NoUnapprovedExternalClaim` | An unapproved external-author issue stays in `needs_review` with `attempts = 0` and no lease. | Untrusted external issue content executes locally before owner approval. |
| `QueuedJobClaimable` | Every `queued` job has `attempts < MaxAttempts` and owner approval if external. | An exhausted or unapproved job sits stuck in `queued`, causing repeated claim rejections. |
| `BoundedAttempts` | `attempts` never exceeds `MaxAttempts`. | Retry loops run without bound and burn model quota. |
| `BoundedRound` | `round` never exceeds `MaxRounds`. | Review-fix cycles loop indefinitely instead of entering `blocked`. |
| `CrossModelDistinct` | Whenever both `implFam` and `revFam` are set, they belong to different model families (including optional `reviewFamily` overrides on every report outcome). | A model family reviews its own code, violating Nestor's hard cross-model invariant. |
| `TypeOK` | Every modeled field stays within its domain of valid statuses, kinds, families, and non-negative counters. | Invalid persisted values corrupt downstream ledger transitions. |

## Bounds and scope

- **Checked bounds (`NestorQueue.cfg`):** `Jobs = {"j1"}`, `Workers = {"w1", "w2"}`, `MaxAttempts = 3` (`DEFAULT_MAX_ATTEMPTS`), `MaxRounds = 2` (`DEFAULT_MAX_ROUNDS`), `Families = {"anthropic", "openai", "google"}`, `JobKinds = {"standard", "external_issue", "skills", "renovate"}`. `Init` explores every immutable `jobKind` independently (`external_issue` starts in `needs_review` with `ownerApproved = FALSE`; all other kinds start in `queued`).
- **Assumptions:** Each Durable Object SQLite transaction (`store.withSyncTx`) executes atomically; `ClaimTokenGenerator` issues a fresh token per claim (modeled as monotonic `attempts + 1`); jobs have independent lease rows; sweep eligibility preconditions (`skillsOnly` + `!activeSameKind` in `enqueueTemplateSyncJobs`, and `!hasInFlightRenovateBatchJob` in `enqueueRenovateBatchJob`) are abstracted to single-job kind/status guards.
- **Not covered by this model:** SQL query syntax or index coverage (`nestor:db-lint`), real SQLite/DO storage wiring and follow-up review job enqueueing (`nestor:test`), alarm scheduling timing (`schedule.ts`), `resolveSkillsReport` cross-job PR reuse, `confirmAutoMergeOnGitHub` PR observations, and non-queue protocols (`pull-daemon`, project inbox).

## Workflow

1. **Check whether the change alters modeled behavior.**
   Compare your diff against the covered files table above (or run `git diff fdd6a2c..HEAD -- packages/nestor/src/job-lease.machine.ts packages/nestor/src/queue.ts packages/nestor/src/sweep.ts packages/nestor/src/sql/`). If you added, removed, or reordered a guard, status, or SQL `WHERE` clause in a covered transition, update the corresponding action in `packages/nestor/specs/NestorQueue.tla` **from the code** before running the checker so each atomic SQLite transaction maps to one TLA+ action.
2. **Run the model checker.**
   ```sh
   moon run nestor:model-check
   ```
   If `everystate` is missing, install the pinned binary once with `moon run app:install-everystate`.
3. **Read the result with `/statechart`.**
   Use the `/statechart` skill to interpret every run: render the reachable statechart when it passes, or extract the shortest counterexample path in plain words when an invariant or deadlock check fails.
4. **Separate bugs from modeling errors on failure.**
   Replay every step of the counterexample against the real TypeScript and SQL files listed in the table above:
   - If a step in the trace is blocked by a guard in the real code, the failure is a modeling error — fix `NestorQueue.tla` to reflect that guard, document why, and rerun.
   - If every step in the trace can execute in the real code, it is a real bug — report the step-by-step trace in the code's words and the invariant harm, and wait for user authorization before changing product code; never weaken an invariant to make the check pass.
5. **Confirm intended behavior changes and update the sync record.**
   When an intentional change updates `NestorQueue.tla` (or adds a new invariant), prove the updated check can still fail by temporarily breaking the corresponding guard in the real code and model, confirming `moon run nestor:model-check` fails, and then reverting the scratch break. Once `moon run nestor:model-check` passes cleanly on the real code, update the verified SHA-256 digests and `Last synced commit` above, then confirm `moon run nestor:check-model-sync` passes.

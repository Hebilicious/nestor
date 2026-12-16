import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { Clock, Effect, Layer, Result, Schema } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import {
  NestorInvariantErrorSchema,
  NestorValidationErrorSchema,
} from "./contracts.ts";
import {
  DEFAULT_CLAIM_HANDSHAKE_MS,
  DEFAULT_LEASE_DURATION_MS,
  DEFAULT_MODELS_CONFIG,
  NestorAlarmScheduler,
  claimNextJob,
  computeNextAlarmMillis,
  deterministicTokenGeneratorLayer,
  evaluateJobClaimTransition,
  queueControlPlaneLayer,
  reapExpiredLeasesSync,
  reportJobOutcome,
  runScheduledLeaseReaper,
  selectModelsForJob,
  setRuntimeConfig,
} from "./queue.ts";
import type { SchedulesConfig } from "./queue.ts";
import { NestorControlPlane } from "./service.ts";
import { NestorStore, nodeSqliteStoreLayer } from "./store.ts";

function recordingAlarmSchedulerLayer() {
  const scheduled: number[] = [];
  const layer = Layer.succeed(
    NestorAlarmScheduler,
    NestorAlarmScheduler.of({
      getAlarm: () => Effect.succeed(scheduled.at(-1) ?? null),
      scheduleAlarm: (atMillis) =>
        Effect.sync(() => {
          scheduled.push(atMillis);
        }),
    })
  );
  return { layer, scheduled };
}

testEffect(
  "concurrent claimNextJob calls execute atomically and never hand the same job to two callers",
  () =>
    Effect.gen(function* () {
      // node:sqlite + BEGIN IMMEDIATE serializes concurrent fibers in-process; the real atomic guarantee is SQL WHERE status = 'queued' inside transactionSync.
      const db = new DatabaseSync(":memory:");
      const storeLayer = nodeSqliteStoreLayer(db);
      const tokenLayer = deterministicTokenGeneratorLayer("claim");
      const baseLayer = Layer.mergeAll(storeLayer, tokenLayer);

      yield* Effect.gen(function* () {
        const store = yield* NestorStore;
        yield* store.withSyncTx((tx) => {
          tx.enqueueLedgerJob({
            attempts: 0,
            claimToken: null,
            claimedUntil: null,
            classifierJson: null,
            createdAt: "2026-12-08T00:00:00Z",
            digestSeenAt: null,
            headSha: "sha-single",
            id: "job-single",
            idempotencyKey: "Hebilicious/gommage:issue:4:sha-single",
            implFamily: null,
            implModel: null,
            kind: "issue",
            orchestrator: null,
            orchestratorRef: null,
            refNumber: 4,
            repo: "Hebilicious/gommage",
            reviewFamily: null,
            reviewModel: null,
            round: 1,
            shadowDecision: null,
            status: "queued",
            summary: null,
            updatedAt: "2026-12-08T00:00:00Z",
          });
        });

        assert.equal(
          (yield* claimNextJob({ orchestrator: "t3", jobId: "missing" })).job,
          null
        );
        assert.equal(
          (yield* claimNextJob({
            orchestrator: "t3",
            jobId: "job-single",
            repo: "Hebilicious/other",
          })).job,
          null
        );
        const [first, second] = yield* Effect.all(
          [
            claimNextJob({
              orchestrator: "t3",
              jobId: "job-single",
              repo: "Hebilicious/gommage",
            }),
            claimNextJob({ orchestrator: "t3" }),
          ],
          { concurrency: "unbounded" }
        );

        const claimedJobs = [first.job, second.job].filter(
          (job) => job !== null
        );
        assert.equal(claimedJobs.length, 1);
        const [winner] = claimedJobs;
        assert.ok(winner !== undefined);
        assert.equal(winner.id, "job-single");
        assert.equal(winner.attempts, 1);
        assert.notEqual(winner.implFamily, winner.reviewFamily);
        assert.equal(winner.implFamily, "anthropic");
        assert.equal(winner.reviewFamily, "openai");
      }).pipe(Effect.provide(baseLayer));
    })
);

testEffect(
  "enforces round > maxRounds -> blocked, claim_token match, and review_family !== impl_family follow-up queuing",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const storeLayer = nodeSqliteStoreLayer(db);
      const tokenLayer = deterministicTokenGeneratorLayer("round");
      const baseLayer = Layer.mergeAll(storeLayer, tokenLayer);

      yield* Effect.gen(function* () {
        const store = yield* NestorStore;
        yield* store.withSyncTx((tx) => {
          tx.enqueueLedgerJob({
            attempts: 0,
            claimToken: null,
            claimedUntil: null,
            classifierJson: null,
            createdAt: "2026-12-08T00:00:00Z",
            digestSeenAt: null,
            headSha: "sha-round-1",
            id: "job-round",
            idempotencyKey: "Hebilicious/gommage:issue:12:sha-round-1",
            implFamily: null,
            implModel: null,
            kind: "issue",
            orchestrator: null,
            orchestratorRef: null,
            refNumber: 12,
            repo: "Hebilicious/gommage",
            reviewFamily: null,
            reviewModel: null,
            round: 1,
            shadowDecision: null,
            status: "queued",
            summary: null,
            updatedAt: "2026-12-08T00:00:00Z",
          });
        });

        const claim1 = yield* claimNextJob({ orchestrator: "t3" });
        assert.ok(claim1.job !== null);

        const wrongTokenErr = yield* Effect.flip(
          reportJobOutcome({
            claimToken: "wrong-token",
            id: "job-round",
            outcome: "changes_requested",
          })
        );
        assert.equal(
          Schema.is(NestorValidationErrorSchema)(wrongTokenErr),
          true
        );

        const sameFamilyErr = yield* Effect.flip(
          reportJobOutcome({
            claimToken: claim1.job.claimToken,
            id: "job-round",
            outcome: "needs_review",
            reviewFamily: claim1.job.implFamily ?? "anthropic",
          })
        );
        assert.equal(
          Schema.is(NestorInvariantErrorSchema)(sameFamilyErr),
          true
        );

        const report1 = yield* reportJobOutcome({
          claimToken: claim1.job.claimToken,
          id: "job-round",
          outcome: "changes_requested",
          summary: "Round 1 needs revision",
        });
        assert.equal(report1.status, "queued");
        assert.equal(report1.round, 2);

        const claim2 = yield* claimNextJob({ orchestrator: "t3" });
        assert.ok(claim2.job !== null);

        const report2 = yield* reportJobOutcome({
          claimToken: claim2.job.claimToken,
          id: "job-round",
          outcome: "changes_requested",
          summary: "Round 2 still failing",
        });
        assert.equal(report2.status, "blocked");
        assert.equal(report2.round, 2);

        yield* store.withSyncTx((tx) => {
          tx.enqueueLedgerJob({
            attempts: 0,
            claimToken: null,
            claimedUntil: null,
            classifierJson: null,
            createdAt: "2026-12-08T00:10:00Z",
            digestSeenAt: null,
            headSha: "sha-pr-ready",
            id: "job-pr-ready",
            idempotencyKey: "Hebilicious/gommage:issue:20:sha-pr-ready",
            implFamily: null,
            implModel: null,
            kind: "issue",
            orchestrator: null,
            orchestratorRef: null,
            refNumber: 20,
            repo: "Hebilicious/gommage",
            reviewFamily: null,
            reviewModel: null,
            round: 1,
            shadowDecision: null,
            status: "queued",
            summary: null,
            updatedAt: "2026-12-08T00:10:00Z",
          });
        });

        const prClaim = yield* claimNextJob({ orchestrator: "t3" });
        assert.ok(prClaim.job !== null);
        const prReported = yield* reportJobOutcome({
          claimToken: prClaim.job.claimToken,
          headSha: "head-pr-44",
          id: "job-pr-ready",
          outcome: "pr_opened",
          refNumber: 44,
        });
        assert.equal(prReported.status, "needs_review");
        assert.ok(prReported.nextJobId !== null);

        const reviewClaim = yield* claimNextJob({ orchestrator: "t3" });
        assert.ok(reviewClaim.job !== null);
        assert.equal(reviewClaim.job.kind, "review");
        assert.notEqual(
          reviewClaim.job.reviewFamily,
          reviewClaim.job.implFamily
        );
      }).pipe(Effect.provide(baseLayer));
    })
);

testEffect(
  "refuses review assignment when only same-family models remain across exhaustive provider combinations",
  () =>
    Effect.sync(() => {
      const providers = ["claudeAgent", "antigravity", "codex"];
      for (const exhaustedSubset of [
        [],
        ["claudeAgent"],
        ["antigravity"],
        ["codex"],
        ["claudeAgent", "codex"],
        ["antigravity", "codex"],
        ["claudeAgent", "antigravity"],
        ["claudeAgent", "antigravity", "codex"],
      ]) {
        const result = selectModelsForJob({
          config: DEFAULT_MODELS_CONFIG,
          exhaustedProviders: exhaustedSubset,
          existingImplFamily: null,
          existingImplModel: null,
          kind: "issue",
        });
        if (exhaustedSubset.length === providers.length) {
          assert.equal(Result.isFailure(result), true);
        } else if (Result.isSuccess(result)) {
          assert.notEqual(
            result.success.reviewFamily,
            result.success.implFamily
          );
        }
      }

      assert.ok(providers.length === 3);
      const forcedSameFamily = selectModelsForJob({
        config: {
          impl: [
            {
              family: "anthropic",
              model: "claude-opus-5-5",
              options: { effort: "medium" },
              provider: "claudeAgent",
            },
          ],
          review: [
            {
              family: "anthropic",
              model: "claude-sonnet-5-5",
              options: { effort: "low" },
              provider: "claudeAgent",
            },
          ],
        },
        exhaustedProviders: [],
        existingImplFamily: "anthropic",
        existingImplModel: "claude-opus-5-5",
        kind: "review",
      });
      assert.equal(Result.isFailure(forcedSameFamily), true);
    })
);

testEffect(
  "reschedules alarm immediately on config.set(schedules) and recovers expired leases on alarm()",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const storeLayer = nodeSqliteStoreLayer(db);
      const scheduler = recordingAlarmSchedulerLayer();
      const baseLayer = Layer.mergeAll(storeLayer, scheduler.layer);

      yield* Effect.gen(function* () {
        const updatedSchedules: SchedulesConfig = {
          laptopPollIntervalSeconds: 30,
          leaseReaperMinutes: 2,
          metricsCollectHourUtc: 4,
          sweepIntervalMinutes: 5,
        };
        const saved = yield* setRuntimeConfig({
          key: "schedules",
          value: {
            laptopPollIntervalSeconds:
              updatedSchedules.laptopPollIntervalSeconds ?? 30,
            leaseReaperMinutes: updatedSchedules.leaseReaperMinutes,
            metricsCollectHourUtc: updatedSchedules.metricsCollectHourUtc,
            sweepIntervalMinutes: updatedSchedules.sweepIntervalMinutes,
          },
        });
        assert.equal(saved.key, "schedules");
        assert.equal(saved.value.laptopPollIntervalSeconds, 30);
        assert.equal(scheduler.scheduled.length, 1);

        const invalidPollErr = yield* Effect.flip(
          setRuntimeConfig({
            key: "schedules",
            value: {
              laptopPollIntervalSeconds: 4,
              leaseReaperMinutes: 5,
              metricsCollectHourUtc: 3,
              sweepIntervalMinutes: 15,
            },
          })
        );
        assert.equal(
          Schema.is(NestorValidationErrorSchema)(invalidPollErr),
          true
        );

        const invalidIntervalErr = yield* Effect.flip(
          setRuntimeConfig({
            key: "schedules",
            value: {
              leaseReaperMinutes: 5,
              metricsCollectHourUtc: 3,
              sweepIntervalMinutes: 0,
            },
          })
        );
        assert.equal(
          Schema.is(NestorValidationErrorSchema)(invalidIntervalErr),
          true
        );

        const invalidHourErr = yield* Effect.flip(
          setRuntimeConfig({
            key: "schedules",
            value: {
              leaseReaperMinutes: 5,
              metricsCollectHourUtc: 24,
              sweepIntervalMinutes: 15,
            },
          })
        );
        assert.equal(
          Schema.is(NestorValidationErrorSchema)(invalidHourErr),
          true
        );

        const store = yield* NestorStore;
        yield* store.withSyncTx((tx) => {
          tx.enqueueLedgerJob({
            attempts: 1,
            claimToken: "expired-tok-1",
            claimedUntil: "1970-01-01T00:00:00.000Z",
            classifierJson: null,
            createdAt: "2026-12-08T00:00:00Z",
            digestSeenAt: null,
            headSha: "sha-alarm-1",
            id: "job-alarm-requeue",
            idempotencyKey: "k-alarm-requeue",
            implFamily: "anthropic",
            implModel: "claude-opus-5-5",
            kind: "issue",
            orchestrator: "t3",
            orchestratorRef: null,
            refNumber: 90,
            repo: "Hebilicious/gommage",
            reviewFamily: "openai",
            reviewModel: "gpt-6.3-astra",
            round: 1,
            shadowDecision: null,
            status: "running",
            summary: null,
            updatedAt: "2026-12-08T00:00:00Z",
          });
          tx.enqueueLedgerJob({
            attempts: 3,
            claimToken: "expired-tok-2",
            claimedUntil: "1970-01-01T00:00:00.000Z",
            classifierJson: null,
            createdAt: "2026-12-08T00:00:00Z",
            digestSeenAt: null,
            headSha: "sha-alarm-2",
            id: "job-alarm-fail",
            idempotencyKey: "k-alarm-fail",
            implFamily: "anthropic",
            implModel: "claude-opus-5-5",
            kind: "issue",
            orchestrator: "t3",
            orchestratorRef: null,
            refNumber: 91,
            repo: "Hebilicious/gommage",
            reviewFamily: "openai",
            reviewModel: "gpt-6.3-astra",
            round: 1,
            shadowDecision: null,
            status: "claimed",
            summary: null,
            updatedAt: "2026-12-08T00:00:00Z",
          });
        });

        const alarmRun = yield* runScheduledLeaseReaper();
        assert.deepEqual(alarmRun.recovery.requeuedIds, ["job-alarm-requeue"]);
        assert.deepEqual(alarmRun.recovery.failedIds, ["job-alarm-fail"]);
        assert.equal(scheduler.scheduled.length, 2);

        const nextAt = computeNextAlarmMillis(1_000_000, updatedSchedules);
        assert.equal(nextAt, 1_000_000 + 2 * 60_000);
      }).pipe(Effect.provide(baseLayer));
    })
);

testEffect(
  "queueControlPlaneLayer wires jobsClaim, jobsReport, configSet alarm rescheduling, and maxAttempts guards",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const storeLayer = nodeSqliteStoreLayer(db);
      const tokenLayer = deterministicTokenGeneratorLayer("cp");
      const scheduler = recordingAlarmSchedulerLayer();
      const depsLayer = Layer.mergeAll(storeLayer, tokenLayer, scheduler.layer);
      const controlLayer = queueControlPlaneLayer.pipe(
        Layer.provide(depsLayer)
      );

      yield* Effect.gen(function* () {
        const store = yield* NestorStore;
        const cp = yield* NestorControlPlane;

        const exhausted = evaluateJobClaimTransition({
          attempts: 3,
          claimToken: "tok",
          currentStatus: "queued",
          implFamily: "anthropic",
          maxAttempts: 3,
          maxRounds: 2,
          reviewFamily: "openai",
          round: 1,
        });
        assert.equal(exhausted.accepted, false);

        yield* store.withSyncTx((tx) => {
          tx.enqueueLedgerJob({
            attempts: 0,
            claimToken: null,
            claimedUntil: null,
            classifierJson: null,
            createdAt: "2026-12-08T00:00:00Z",
            digestSeenAt: null,
            headSha: "sha-cp-1",
            id: "job-cp-1",
            idempotencyKey: "Hebilicious/gommage:issue:99:sha-cp-1",
            implFamily: null,
            implModel: null,
            kind: "issue",
            orchestrator: null,
            orchestratorRef: null,
            refNumber: 99,
            repo: "Hebilicious/gommage",
            reviewFamily: null,
            reviewModel: null,
            round: 1,
            shadowDecision: null,
            status: "queued",
            summary: null,
            updatedAt: "2026-12-08T00:00:00Z",
          });
        });

        yield* cp.configSet({
          key: "schedules",
          value: {
            leaseDurationSeconds: 15,
            leaseReaperMinutes: 4,
            metricsCollectHourUtc: 3,
            sweepIntervalMinutes: 10,
          },
        });
        assert.equal(scheduler.scheduled.length, 1);

        const claimed = yield* cp.jobsClaim({ orchestrator: "t3" });
        assert.ok(claimed.job !== null);
        assert.equal(claimed.job.id, "job-cp-1");
        assert.equal(claimed.job.clientRequestId, "job-cp-1:r1");

        const reported = yield* cp.jobsReport({
          claimToken: claimed.job.claimToken,
          id: "job-cp-1",
          outcome: "quota_limit",
          summary: "Quota exhausted",
        });
        assert.equal(reported.status, "queued");
        assert.equal(reported.nextJobId, "job-cp-1");

        const reclaimed = yield* cp.jobsClaim({ orchestrator: "t3" });
        assert.ok(reclaimed.job !== null);
        assert.equal(reclaimed.job.clientRequestId, "job-cp-1:r1");
        assert.notEqual(reclaimed.job.claimToken, claimed.job.claimToken);
      }).pipe(Effect.provide(Layer.mergeAll(depsLayer, controlLayer)));
    })
);

testEffect(
  "claimNextJob uses 2-minute handshake lease that extends on running, while explicit leaseDurationMs is honored on reap",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const storeLayer = nodeSqliteStoreLayer(db);
      const tokenLayer = deterministicTokenGeneratorLayer("handshake");
      const baseLayer = Layer.mergeAll(storeLayer, tokenLayer);

      yield* Effect.gen(function* () {
        const store = yield* NestorStore;
        yield* store.withSyncTx((tx) => {
          tx.enqueueLedgerJob({
            attempts: 0,
            claimToken: null,
            claimedUntil: null,
            classifierJson: null,
            createdAt: "2026-12-08T00:00:00.000Z",
            digestSeenAt: null,
            headSha: "main",
            id: "job-handshake-default",
            idempotencyKey: "Hebilicious/gommage:issue:50:main",
            implFamily: null,
            implModel: null,
            kind: "issue",
            orchestrator: null,
            orchestratorRef: null,
            refNumber: 50,
            repo: "Hebilicious/gommage",
            reviewFamily: null,
            reviewModel: null,
            round: 1,
            shadowDecision: null,
            status: "queued",
            summary: "Default handshake lease job",
            updatedAt: "2026-12-08T00:00:00.000Z",
          });
          tx.enqueueLedgerJob({
            attempts: 0,
            claimToken: null,
            claimedUntil: null,
            classifierJson: null,
            createdAt: "2026-12-08T00:01:00.000Z",
            digestSeenAt: null,
            headSha: "main",
            id: "job-explicit-lease",
            idempotencyKey: "Hebilicious/gommage:issue:51:main",
            implFamily: null,
            implModel: null,
            kind: "issue",
            orchestrator: null,
            orchestratorRef: null,
            refNumber: 51,
            repo: "Hebilicious/gommage",
            reviewFamily: null,
            reviewModel: null,
            round: 1,
            shadowDecision: null,
            status: "queued",
            summary: "Explicit 10-minute lease job",
            updatedAt: "2026-12-08T00:01:00.000Z",
          });
        });

        const claimedAtMs = yield* Clock.currentTimeMillis;
        const defaultClaim = yield* claimNextJob({ orchestrator: "t3" });
        assert.ok(defaultClaim.job !== null);
        const defaultJob = defaultClaim.job;
        const defaultUntilMs = Date.parse(defaultJob.claimedUntil);
        assert.ok(
          defaultUntilMs - claimedAtMs <= DEFAULT_CLAIM_HANDSHAKE_MS + 5000
        );
        assert.ok(
          defaultUntilMs - claimedAtMs >= DEFAULT_CLAIM_HANDSHAKE_MS - 5000
        );

        const explicitClaim = yield* claimNextJob(
          { orchestrator: "t3" },
          { leaseDurationMs: 10 * 60 * 1000 }
        );
        assert.ok(explicitClaim.job !== null);
        assert.equal(explicitClaim.job.id, "job-explicit-lease");

        const afterThreeMinutes = yield* store.withSyncTx((tx) =>
          reapExpiredLeasesSync(tx, claimedAtMs + 3 * 60 * 1000)
        );
        assert.deepEqual(afterThreeMinutes.requeuedIds, [
          "job-handshake-default",
        ]);
        assert.deepEqual(afterThreeMinutes.failedIds, []);

        const explicitRunning = yield* reportJobOutcome({
          claimToken: explicitClaim.job.claimToken,
          id: explicitClaim.job.id,
          orchestratorRef: "t3-thread://handshake-explicit",
          outcome: "running",
        });
        assert.equal(explicitRunning.status, "running");

        const runningRecord = yield* store.withSyncTx((tx) =>
          tx.getLedgerJob("job-explicit-lease")
        );
        assert.ok(
          runningRecord?.claimedUntil !== null &&
            runningRecord?.claimedUntil !== undefined
        );
        const runningUntilMs = Date.parse(runningRecord.claimedUntil);
        assert.ok(
          runningUntilMs - claimedAtMs >= DEFAULT_LEASE_DURATION_MS - 10_000
        );
      }).pipe(Effect.provide(baseLayer));
    })
);

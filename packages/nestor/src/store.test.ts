import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { Effect, Exit, Schema } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { INITIAL_SCHEMA_SQL } from "./schema-sql.ts";
import {
  NestorStore,
  durableObjectStoreLayer,
  nodeSqliteStoreLayer,
} from "./store.ts";
import type { DurableObjectSqlStorage } from "./store.ts";

const TableNameRowSchema = Schema.Struct({ name: Schema.String });
const PageSizeRowSchema = Schema.Struct({ size: Schema.Number });

// BOUNDARY: Decode SQLite metadata rows for assertions in tests.
const decodeTableName = Schema.decodeUnknownSync(TableNameRowSchema);
// BOUNDARY: Decode SQLite page-size pragma row.
const decodePageSize = Schema.decodeUnknownSync(PageSizeRowSchema);

function createDurableObjectStorageAdapter(
  db: DatabaseSync
): DurableObjectSqlStorage {
  return {
    sql: {
      get databaseSize(): number {
        const [row] = db
          .prepare(
            "SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()"
          )
          .all();
        return row === undefined ? 0 : decodePageSize(row).size;
      },
      exec(query: string, ...bindings: readonly (string | number | null)[]) {
        if (bindings.length === 0) {
          const upper = query.trimStart().toUpperCase();
          if (upper.startsWith("SELECT") || upper.includes("RETURNING")) {
            const rows = db.prepare(query).all();
            return { toArray: () => rows };
          }
          db.exec(query);
          return { toArray: () => [] };
        }
        const rows = db.prepare(query).all(...bindings);
        return { toArray: () => rows };
      },
    },
    transactionSync<T>(closure: () => T): T {
      db.exec("BEGIN IMMEDIATE");
      let committed = false;
      try {
        const value = closure();
        db.exec("COMMIT");
        committed = true;
        return value;
      } finally {
        if (!committed) {
          db.exec("ROLLBACK");
        }
      }
    },
  };
}

testEffect(
  "creates all 5 schema tables matching schema.sql verbatim on Node and DO",
  () =>
    Effect.gen(function* () {
      const schemaFileSql = readFileSync(
        new URL("../reylo/schema.sql", import.meta.url),
        "utf-8"
      );
      assert.equal(INITIAL_SCHEMA_SQL.trim(), schemaFileSql.trim());

      const nodeDb = new DatabaseSync(":memory:");
      const doDb = new DatabaseSync(":memory:");
      const doStorage = createDurableObjectStorageAdapter(doDb);

      yield* Effect.gen(function* () {
        const store = yield* NestorStore;
        const policies = yield* store.withSyncTx((tx) => tx.listRepoPolicies());
        assert.deepEqual(policies, []);
      }).pipe(Effect.provide(nodeSqliteStoreLayer(nodeDb)));

      yield* Effect.gen(function* () {
        const store = yield* NestorStore;
        const configs = yield* store.withSyncTx((tx) => tx.listRuntimeConfig());
        assert.deepEqual(configs, []);
      }).pipe(
        Effect.provide(
          durableObjectStoreLayer(doStorage, { useBundledMigrations: true })
        )
      );

      const nodeTables = nodeDb
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        .all()
        .map((row) => decodeTableName(row).name);
      const doTables = doDb
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__reylo_migrations' ORDER BY name"
        )
        .all()
        .map((row) => decodeTableName(row).name);

      const expected = [
        "agent_ledger",
        "metric_snapshots",
        "repo_policies",
        "repo_snapshots",
        "runtime_config",
      ];
      assert.deepEqual(nodeTables, expected);
      assert.deepEqual(doTables, expected);
    })
);

testEffect(
  "enforces CHECK, composite UNIQUE, idempotency_key UNIQUE, and foreign key constraints",
  () =>
    Effect.gen(function* () {
      const nodeDb = new DatabaseSync(":memory:");
      const nodeLayer = nodeSqliteStoreLayer(nodeDb);
      const doDb = new DatabaseSync(":memory:");
      const doLayer = durableObjectStoreLayer(
        createDurableObjectStorageAdapter(doDb)
      );

      const invalidTierResult = yield* Effect.exit(
        Effect.gen(function* () {
          const store = yield* NestorStore;
          yield* store.withSyncTx(() => {
            nodeDb.exec(
              "INSERT INTO repo_policies (repo, tier, enabled, overrides_json, updated_at) VALUES ('Hebilicious/bad', 'archived', 0, '{}', '2026-12-08T00:00:00Z')"
            );
          });
        }).pipe(Effect.provide(nodeLayer))
      );
      assert.ok(Exit.isFailure(invalidTierResult));

      const invalidStatusResult = yield* Effect.exit(
        Effect.gen(function* () {
          const store = yield* NestorStore;
          yield* store.withSyncTx(() => {
            nodeDb.exec(
              "INSERT INTO agent_ledger (id, idempotency_key, repo, kind, status, created_at, updated_at) VALUES ('job-bad', 'k-bad', 'Hebilicious/gommage', 'pr', 'unknown_status', '2026-12-08T00:00:00Z', '2026-12-08T00:00:00Z')"
            );
          });
        }).pipe(Effect.provide(nodeLayer))
      );
      assert.ok(Exit.isFailure(invalidStatusResult));

      const fkSnapshotInput = {
        compliance: {
          blueprintDrift: false,
          coderabbit: true,
          hebRelease: true,
          readme: true,
          renovate: true,
          skills: true,
        },
        defaultBranch: "main",
        isArchived: false,
        isMoonrepo: false,
        latestRelease: null,
        openIssues: 0,
        openPrs: 0,
        packages: [],
        repo: "Hebilicious/orphan",
        stars: 0,
        syncedAt: "2026-12-08T00:00:00Z",
      };

      const nodeFkResult = yield* Effect.exit(
        Effect.gen(function* () {
          const store = yield* NestorStore;
          yield* store.withSyncTx((tx) =>
            tx.upsertRepoSnapshot(fkSnapshotInput)
          );
        }).pipe(Effect.provide(nodeLayer))
      );
      assert.ok(Exit.isFailure(nodeFkResult));

      const doFkResult = yield* Effect.exit(
        Effect.gen(function* () {
          const store = yield* NestorStore;
          yield* store.withSyncTx((tx) =>
            tx.upsertRepoSnapshot(fkSnapshotInput)
          );
        }).pipe(Effect.provide(doLayer))
      );
      assert.ok(Exit.isFailure(doFkResult));

      const duplicateKeyResult = yield* Effect.exit(
        Effect.gen(function* () {
          const store = yield* NestorStore;
          yield* store.withSyncTx((tx) => {
            tx.enqueueLedgerJob({
              attempts: 0,
              claimToken: null,
              claimedUntil: null,
              classifierJson: null,
              createdAt: "2026-12-08T00:00:00Z",
              digestSeenAt: null,
              headSha: "sha-1",
              id: "job-1",
              idempotencyKey: "Hebilicious/gommage:pr:1:sha-1",
              implFamily: null,
              implModel: null,
              kind: "pr",
              orchestrator: null,
              orchestratorRef: null,
              refNumber: 1,
              repo: "Hebilicious/gommage",
              reviewFamily: null,
              reviewModel: null,
              round: 1,
              shadowDecision: null,
              status: "queued",
              summary: null,
              updatedAt: "2026-12-08T00:00:00Z",
            });
            tx.enqueueLedgerJob({
              attempts: 0,
              claimToken: null,
              claimedUntil: null,
              classifierJson: null,
              createdAt: "2026-12-08T00:00:01Z",
              digestSeenAt: null,
              headSha: "sha-1",
              id: "job-2",
              idempotencyKey: "Hebilicious/gommage:pr:1:sha-1",
              implFamily: null,
              implModel: null,
              kind: "pr",
              orchestrator: null,
              orchestratorRef: null,
              refNumber: 1,
              repo: "Hebilicious/gommage",
              reviewFamily: null,
              reviewModel: null,
              round: 1,
              shadowDecision: null,
              status: "queued",
              summary: null,
              updatedAt: "2026-12-08T00:00:01Z",
            });
          });
        }).pipe(Effect.provide(nodeLayer))
      );
      assert.ok(Exit.isFailure(duplicateKeyResult));

      const duplicateTupleResult = yield* Effect.exit(
        Effect.gen(function* () {
          const store = yield* NestorStore;
          yield* store.withSyncTx((tx) => {
            tx.enqueueLedgerJob({
              attempts: 0,
              claimToken: null,
              claimedUntil: null,
              classifierJson: null,
              createdAt: "2026-12-08T00:00:00Z",
              digestSeenAt: null,
              headSha: "sha-tuple",
              id: "job-tuple-1",
              idempotencyKey: "custom-key-1",
              implFamily: null,
              implModel: null,
              kind: "pr",
              orchestrator: null,
              orchestratorRef: null,
              refNumber: 9,
              repo: "Hebilicious/gommage",
              reviewFamily: null,
              reviewModel: null,
              round: 1,
              shadowDecision: null,
              status: "queued",
              summary: null,
              updatedAt: "2026-12-08T00:00:00Z",
            });
            tx.enqueueLedgerJob({
              attempts: 0,
              claimToken: null,
              claimedUntil: null,
              classifierJson: null,
              createdAt: "2026-12-08T00:00:01Z",
              digestSeenAt: null,
              headSha: "sha-tuple",
              id: "job-tuple-2",
              idempotencyKey: "custom-key-2",
              implFamily: null,
              implModel: null,
              kind: "pr",
              orchestrator: null,
              orchestratorRef: null,
              refNumber: 9,
              repo: "Hebilicious/gommage",
              reviewFamily: null,
              reviewModel: null,
              round: 1,
              shadowDecision: null,
              status: "queued",
              summary: null,
              updatedAt: "2026-12-08T00:00:01Z",
            });
          });
        }).pipe(Effect.provide(nodeLayer))
      );
      assert.ok(Exit.isFailure(duplicateTupleResult));
    })
);

testEffect(
  "performs idempotent upserts and preserves JSON and nullable columns",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const doStorage = createDurableObjectStorageAdapter(db);
      const layer = durableObjectStoreLayer(doStorage);

      yield* Effect.gen(function* () {
        const store = yield* NestorStore;
        const result = yield* store.withSyncTx((tx) => {
          tx.upsertRepoPolicy({
            blueprint: "ts-lib",
            docsRepo: null,
            enabled: false,
            overrides: { autoMergeMinor: true },
            readmeTemplate: null,
            repo: "Hebilicious/gommage",
            tier: "maintenance",
            updatedAt: "2026-12-08T00:00:00Z",
          });

          const updatedPolicy = tx.upsertRepoPolicy({
            blueprint: "ts-lib",
            docsRepo: "Hebilicious/docs",
            enabled: true,
            overrides: { autoMergeMinor: false, note: "pilot" },
            readmeTemplate: "standard",
            repo: "Hebilicious/gommage",
            tier: "active",
            updatedAt: "2026-12-08T01:00:00Z",
          });

          const snapshot = tx.upsertRepoSnapshot({
            compliance: {
              blueprintDrift: false,
              coderabbit: true,
              hebRelease: true,
              readme: true,
              renovate: true,
              skills: true,
            },
            defaultBranch: "main",
            isArchived: false,
            isMoonrepo: true,
            latestRelease: "v0.1.0",
            openIssues: 2,
            openPrs: 1,
            packages: [
              {
                dl30d: 420,
                name: "@gommage/cli",
                path: ".",
                registry: "npm",
                version: "0.1.0",
              },
            ],
            repo: "Hebilicious/gommage",
            stars: 12,
            syncedAt: "2026-12-08T01:00:00Z",
          });

          const metric = tx.upsertMetricSnapshot({
            breakdown: { "@gommage/cli": 420 },
            clones1d: 3,
            downloads1d: 21,
            downloads30d: 420,
            openIssues: 2,
            openPrs: 1,
            repo: "Hebilicious/gommage",
            snapshotDate: "2026-12-08",
            stars: 12,
            views1d: 18,
          });

          const cfg = tx.upsertRuntimeConfig({
            key: "automerge",
            updatedAt: "2026-12-08T01:00:00Z",
            value: { max_rounds: 2, mode: "shadow" },
          });

          return { cfg, metric, snapshot, updatedPolicy };
        });

        assert.equal(result.updatedPolicy.enabled, true);
        assert.deepEqual(result.updatedPolicy.overrides, {
          autoMergeMinor: false,
          note: "pilot",
        });
        assert.equal(result.snapshot.packages.length, 1);
        assert.deepEqual(result.metric.breakdown, { "@gommage/cli": 420 });
        assert.deepEqual(result.cfg.value, { max_rounds: 2, mode: "shadow" });
      }).pipe(Effect.provide(layer));
    })
);

testEffect(
  "executes claim, claim_token report verification, observation upsert, and digest ack lifecycle",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const layer = durableObjectStoreLayer(
        createDurableObjectStorageAdapter(db)
      );

      yield* Effect.gen(function* () {
        const store = yield* NestorStore;
        const lifecycle = yield* store.withSyncTx((tx) => {
          const initial = tx.upsertLedgerObservation({
            attempts: 0,
            claimToken: null,
            claimedUntil: null,
            classifierJson: { risk: "low" },
            createdAt: "2026-12-08T00:00:00Z",
            digestSeenAt: null,
            headSha: "sha-obs-1",
            id: "obs-canonical",
            idempotencyKey: "Hebilicious/gommage:pr:7:sha-obs-1",
            implFamily: null,
            implModel: null,
            kind: "pr",
            orchestrator: null,
            orchestratorRef: null,
            refNumber: 7,
            repo: "Hebilicious/gommage",
            reviewFamily: null,
            reviewModel: null,
            round: 1,
            shadowDecision: "merge",
            status: "queued",
            summary: "initial shadow",
            updatedAt: "2026-12-08T00:00:00Z",
          });

          const updatedObs = tx.upsertLedgerObservation({
            attempts: 0,
            claimToken: null,
            claimedUntil: null,
            classifierJson: { risk: "high" },
            createdAt: "2026-12-08T00:05:00Z",
            digestSeenAt: null,
            headSha: "sha-obs-2",
            id: "obs-ignored-new-id",
            idempotencyKey: "Hebilicious/gommage:pr:7:sha-obs-1",
            implFamily: null,
            implModel: null,
            kind: "pr",
            orchestrator: null,
            orchestratorRef: "t3://thread-1",
            refNumber: 7,
            repo: "Hebilicious/gommage",
            reviewFamily: null,
            reviewModel: null,
            round: 2,
            shadowDecision: "review",
            status: "needs_review",
            summary: "shadow updated",
            updatedAt: "2026-12-08T00:05:00Z",
          });

          const workJob = tx.enqueueLedgerJob({
            attempts: 0,
            claimToken: null,
            claimedUntil: null,
            classifierJson: null,
            createdAt: "2026-12-08T00:06:00Z",
            digestSeenAt: null,
            headSha: "sha-issue-10",
            id: "job-work-1",
            idempotencyKey: "Hebilicious/gommage:issue:10:sha-issue-10",
            implFamily: null,
            implModel: null,
            kind: "issue",
            orchestrator: null,
            orchestratorRef: null,
            refNumber: 10,
            repo: "Hebilicious/gommage",
            reviewFamily: null,
            reviewModel: null,
            round: 1,
            shadowDecision: null,
            status: "queued",
            summary: null,
            updatedAt: "2026-12-08T00:06:00Z",
          });

          const nextJob = tx.findNextQueuedJob("Hebilicious/gommage");
          assert.equal(nextJob?.id, workJob.id);

          const claimed = tx.markJobClaimed({
            claimToken: "claim-tok-1",
            claimedUntil: "2026-12-08T00:26:00Z",
            id: workJob.id,
            implFamily: "gemini",
            implModel: "gemini-4-neon",
            orchestrator: "t3",
            reviewFamily: "codex",
            reviewModel: "gpt-6.2-sol",
            updatedAt: "2026-12-08T00:06:01Z",
          });
          assert.equal(claimed?.status, "claimed");
          assert.equal(claimed?.attempts, 1);

          const staleReport = tx.updateLedgerJobReport({
            claimToken: null,
            claimedUntil: null,
            classifierJson: null,
            expectedClaimToken: "wrong-token",
            headSha: "sha-issue-10-pr",
            id: workJob.id,
            orchestratorRef: "t3://thread-work",
            refNumber: 11,
            reviewFamily: "codex",
            reviewModel: "gpt-6.2-sol",
            round: 1,
            shadowDecision: null,
            status: "done",
            summary: "should fail",
            updatedAt: "2026-12-08T00:07:00Z",
          });

          const validReport = tx.updateLedgerJobReport({
            claimToken: null,
            claimedUntil: null,
            classifierJson: null,
            expectedClaimToken: "claim-tok-1",
            headSha: "sha-issue-10-pr",
            id: workJob.id,
            orchestratorRef: "t3://thread-work",
            refNumber: 11,
            reviewFamily: "codex",
            reviewModel: "gpt-6.2-sol",
            round: 1,
            shadowDecision: null,
            status: "done",
            summary: "PR opened and merged",
            updatedAt: "2026-12-08T00:08:00Z",
          });

          const unseenBefore = tx.listUnseenDigestJobs();
          const ackedOne = tx.ackDigestJob(
            workJob.id,
            "2026-12-08T00:09:00Z",
            "2026-12-08T00:09:00Z"
          );
          const ackedRemaining = tx.ackDigestJobsByRepo(
            "Hebilicious/gommage",
            "2026-12-08T00:10:00Z",
            "2026-12-08T00:10:00Z"
          );
          const unseenAfter = tx.listUnseenDigestJobs();

          return {
            ackedOne,
            ackedRemaining,
            initial,
            staleReport,
            unseenAfter,
            unseenBefore,
            updatedObs,
            validReport,
          };
        });

        assert.equal(lifecycle.updatedObs.id, lifecycle.initial.id);
        assert.equal(lifecycle.updatedObs.headSha, "sha-obs-2");
        assert.equal(lifecycle.updatedObs.round, 2);
        assert.equal(lifecycle.updatedObs.status, "needs_review");
        assert.equal(lifecycle.staleReport, null);
        assert.equal(lifecycle.validReport?.status, "done");
        assert.equal(lifecycle.validReport?.refNumber, 11);
        assert.equal(lifecycle.unseenBefore.length, 2);
        assert.deepEqual(lifecycle.ackedOne, ["job-work-1"]);
        assert.deepEqual(lifecycle.ackedRemaining, ["obs-canonical"]);
        assert.deepEqual(lifecycle.unseenAfter, []);
      }).pipe(Effect.provide(layer));
    })
);

testEffect(
  "recovers expired claimed and running leases by attempts while leaving active or null leases untouched",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const layer = nodeSqliteStoreLayer(db);

      yield* Effect.gen(function* () {
        const store = yield* NestorStore;
        const recovery = yield* store.withSyncTx((tx) => {
          tx.enqueueLedgerJob({
            attempts: 1,
            claimToken: "tok-requeue-claimed",
            claimedUntil: "2026-12-08T00:10:00Z",
            classifierJson: null,
            createdAt: "2026-12-08T00:00:00Z",
            digestSeenAt: null,
            headSha: "sha-r1",
            id: "job-requeue-claimed",
            idempotencyKey: "k-requeue-claimed",
            implFamily: "gemini",
            implModel: "gemini-4-neon",
            kind: "issue",
            orchestrator: "t3",
            orchestratorRef: null,
            refNumber: 1,
            repo: "Hebilicious/gommage",
            reviewFamily: "codex",
            reviewModel: "gpt-6.2-sol",
            round: 1,
            shadowDecision: null,
            status: "claimed",
            summary: null,
            updatedAt: "2026-12-08T00:00:00Z",
          });

          tx.enqueueLedgerJob({
            attempts: 2,
            claimToken: "tok-requeue-running",
            claimedUntil: "2026-12-08T00:11:00Z",
            classifierJson: null,
            createdAt: "2026-12-08T00:01:00Z",
            digestSeenAt: null,
            headSha: "sha-r2",
            id: "job-requeue-running",
            idempotencyKey: "k-requeue-running",
            implFamily: "gemini",
            implModel: "gemini-4-neon",
            kind: "issue",
            orchestrator: "t3",
            orchestratorRef: null,
            refNumber: 2,
            repo: "Hebilicious/gommage",
            reviewFamily: "codex",
            reviewModel: "gpt-6.2-sol",
            round: 1,
            shadowDecision: null,
            status: "running",
            summary: null,
            updatedAt: "2026-12-08T00:01:00Z",
          });

          tx.enqueueLedgerJob({
            attempts: 3,
            claimToken: "tok-fail-running",
            claimedUntil: "2026-12-08T00:12:00Z",
            classifierJson: null,
            createdAt: "2026-12-08T00:02:00Z",
            digestSeenAt: null,
            headSha: "sha-f1",
            id: "job-fail-running",
            idempotencyKey: "k-fail-running",
            implFamily: "gemini",
            implModel: "gemini-4-neon",
            kind: "issue",
            orchestrator: "t3",
            orchestratorRef: null,
            refNumber: 3,
            repo: "Hebilicious/gommage",
            reviewFamily: "codex",
            reviewModel: "gpt-6.2-sol",
            round: 1,
            shadowDecision: null,
            status: "running",
            summary: null,
            updatedAt: "2026-12-08T00:02:00Z",
          });

          tx.enqueueLedgerJob({
            attempts: 1,
            claimToken: "tok-active",
            claimedUntil: "2026-12-08T00:30:00Z",
            classifierJson: null,
            createdAt: "2026-12-08T00:03:00Z",
            digestSeenAt: null,
            headSha: "sha-a1",
            id: "job-active",
            idempotencyKey: "k-active",
            implFamily: "gemini",
            implModel: "gemini-4-neon",
            kind: "issue",
            orchestrator: "t3",
            orchestratorRef: null,
            refNumber: 4,
            repo: "Hebilicious/gommage",
            reviewFamily: "codex",
            reviewModel: "gpt-6.2-sol",
            round: 1,
            shadowDecision: null,
            status: "claimed",
            summary: null,
            updatedAt: "2026-12-08T00:03:00Z",
          });

          tx.enqueueLedgerJob({
            attempts: 1,
            claimToken: "tok-null-lease",
            claimedUntil: null,
            classifierJson: null,
            createdAt: "2026-12-08T00:04:00Z",
            digestSeenAt: null,
            headSha: "sha-n1",
            id: "job-null-lease",
            idempotencyKey: "k-null-lease",
            implFamily: null,
            implModel: null,
            kind: "issue",
            orchestrator: null,
            orchestratorRef: null,
            refNumber: 5,
            repo: "Hebilicious/gommage",
            reviewFamily: null,
            reviewModel: null,
            round: 1,
            shadowDecision: null,
            status: "running",
            summary: null,
            updatedAt: "2026-12-08T00:04:00Z",
          });

          const requeued = tx.requeueExpiredLeases(
            "2026-12-08T00:20:00Z",
            3,
            "2026-12-08T00:20:00Z"
          );
          const failed = tx.failExpiredLeases(
            "2026-12-08T00:20:00Z",
            3,
            "2026-12-08T00:20:00Z"
          );

          const jobs = tx.listLedgerJobs();
          const ackedAll = tx.ackAllDigestJobs(
            "2026-12-08T00:21:00Z",
            "2026-12-08T00:21:00Z"
          );

          return { ackedAll, failed, jobs, requeued };
        });

        assert.deepEqual(
          recovery.requeued.toSorted(),
          ["job-requeue-claimed", "job-requeue-running"].toSorted()
        );
        assert.deepEqual(recovery.failed, ["job-fail-running"]);
        assert.equal(
          recovery.jobs.find((j) => j.id === "job-active")?.status,
          "claimed"
        );
        assert.equal(
          recovery.jobs.find((j) => j.id === "job-null-lease")?.status,
          "running"
        );
        assert.equal(recovery.ackedAll.length, 5);
      }).pipe(Effect.provide(layer));
    })
);

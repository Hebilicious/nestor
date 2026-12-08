import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { Effect, Exit, Schema } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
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
  db.exec("PRAGMA foreign_keys = ON;");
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
  "creates all 5 schema tables via bundled DO migrations and node:sqlite",
  () =>
    Effect.gen(function* () {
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

testEffect("enforces CHECK and UNIQUE constraints across tables", () =>
  Effect.gen(function* () {
    const db = new DatabaseSync(":memory:");
    const layer = nodeSqliteStoreLayer(db);

    const invalidTierResult = yield* Effect.exit(
      Effect.gen(function* () {
        const store = yield* NestorStore;
        yield* store.withSyncTx(() => {
          db.exec(
            "INSERT INTO repo_policies (repo, tier, enabled, overrides_json, updated_at) VALUES ('Hebilicious/bad', 'archived', 0, '{}', '2026-12-08T00:00:00Z')"
          );
        });
      }).pipe(Effect.provide(layer))
    );
    assert.ok(Exit.isFailure(invalidTierResult));

    const invalidStatusResult = yield* Effect.exit(
      Effect.gen(function* () {
        const store = yield* NestorStore;
        yield* store.withSyncTx(() => {
          db.exec(
            "INSERT INTO agent_ledger (id, idempotency_key, repo, kind, status, created_at, updated_at) VALUES ('job-bad', 'k-bad', 'Hebilicious/gommage', 'pr', 'unknown_status', '2026-12-08T00:00:00Z', '2026-12-08T00:00:00Z')"
          );
        });
      }).pipe(Effect.provide(layer))
    );
    assert.ok(Exit.isFailure(invalidStatusResult));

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
      }).pipe(Effect.provide(layer))
    );
    assert.ok(Exit.isFailure(duplicateKeyResult));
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

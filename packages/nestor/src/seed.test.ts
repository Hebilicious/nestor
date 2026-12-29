import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { Effect, Layer } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import type { PolicySetInput } from "./contracts.ts";
import {
  nestorControlPlaneLayer,
  unconfiguredDecisionClassifierLayer,
  unconfiguredGitHubClientLayer,
} from "./control-plane.ts";
import { unconfiguredRegistryMetricsLayer } from "./metrics.ts";
import {
  deterministicTokenGeneratorLayer,
  noopAlarmSchedulerLayer,
} from "./queue.ts";
import { unconfiguredPackageVersionCheckerLayer } from "./release-verify.ts";
import {
  DEFAULT_RUNTIME_CONFIG,
  parsePortfolioSeedJson,
  seedInitialPortfolio,
  seedInitialPortfolioSync,
} from "./seed.ts";
import { NestorControlPlane } from "./service.ts";
import { NestorStore, nodeSqliteStoreLayer } from "./store.ts";
import { emptyWorkspaceFileFetcherLayer } from "./workspace-discovery.ts";

const SAMPLE_REPOS: readonly PolicySetInput[] = [
  {
    blueprint: "heb-stack",
    enabled: true,
    repo: "acme/core",
    tier: "active",
  },
  {
    blueprint: "ts-lib",
    enabled: true,
    overrides: { summarizeExternalPrs: true },
    repo: "acme/sdk",
    tier: "maintenance",
  },
  {
    blueprint: null,
    enabled: false,
    repo: "acme/legacy",
    tier: "unmaintained",
  },
];

function makeInMemoryControlPlaneLayer(): Layer.Layer<NestorControlPlane> {
  const db = new DatabaseSync(":memory:");
  const deps = Layer.mergeAll(
    nodeSqliteStoreLayer(db),
    noopAlarmSchedulerLayer,
    deterministicTokenGeneratorLayer("seed"),
    unconfiguredGitHubClientLayer,
    unconfiguredDecisionClassifierLayer,
    unconfiguredPackageVersionCheckerLayer,
    emptyWorkspaceFileFetcherLayer,
    unconfiguredRegistryMetricsLayer
  );
  return nestorControlPlaneLayer.pipe(Layer.provide(deps));
}

testEffect(
  "DEFAULT_RUNTIME_CONFIG defaults to shadow automerge and seeding portfolio.example.json applies supplied config keys while preserving other operator settings",
  () =>
    Effect.gen(function* () {
      assert.equal(DEFAULT_RUNTIME_CONFIG.automerge.mode, "shadow");
      const raw = readFileSync(
        new URL("../../../portfolio.example.json", import.meta.url),
        "utf-8"
      );
      const parsed = parsePortfolioSeedJson(raw);

      yield* seedInitialPortfolio();

      const controlPlane = yield* NestorControlPlane;
      yield* controlPlane.configSet({
        key: "schedules",
        value: {
          laptopPollIntervalSeconds: 45,
          leaseReaperMinutes: 10,
          metricsCollectHourUtc: 6,
          sweepIntervalMinutes: 30,
        },
      });
      yield* controlPlane.configSet({
        key: "automerge",
        value: { minConfidence: 0.95, mode: "live" },
      });

      assert.ok(parsed.config !== undefined);
      const applied = yield* seedInitialPortfolio({
        configOverrides: parsed.config,
        overwriteConfig: false,
        overwriteExisting: false,
        repos: parsed.repos,
      });

      assert.equal(applied.seededRepos, parsed.repos.length);
      assert.deepEqual(
        [...applied.configKeys].toSorted(),
        Object.keys(parsed.config).toSorted()
      );

      const automergeAfter = yield* controlPlane.configGet({
        key: "automerge",
      });
      assert.equal(
        automergeAfter.entries[0]?.value.mode,
        parsed.config.automerge?.mode
      );

      const schedulesAfter = yield* controlPlane.configGet({
        key: "schedules",
      });
      assert.equal(schedulesAfter.entries[0]?.value.sweepIntervalMinutes, 30);

      const fleetApply = yield* seedInitialPortfolio({
        configOverrides: parsed.config,
        overwriteConfig: false,
        overwriteExisting: true,
        repos: parsed.repos,
      });
      assert.equal(fleetApply.seededRepos, parsed.repos.length);
      const schedulesAfterFleet = yield* controlPlane.configGet({
        key: "schedules",
      });
      assert.equal(
        schedulesAfterFleet.entries[0]?.value.sweepIntervalMinutes,
        30
      );
    }).pipe(Effect.provide(makeInMemoryControlPlaneLayer()))
);

testEffect(
  "seedInitialPortfolio seeds default runtime config and optional repos idempotently, preserving operator edits until overwriteExisting",
  () =>
    Effect.gen(function* () {
      const firstPass = yield* seedInitialPortfolio({ repos: SAMPLE_REPOS });
      assert.equal(firstPass.seededRepos, 3);
      assert.equal(firstPass.skippedRepos, 0);
      assert.deepEqual([...firstPass.enabledRepos].toSorted(), [
        "acme/core",
        "acme/sdk",
      ]);
      assert.deepEqual(firstPass.configKeys, [
        "automerge",
        "classifier",
        "conventions",
        "models",
        "schedules",
      ]);

      const controlPlane = yield* NestorControlPlane;
      const inventory = yield* controlPlane.inventoryList({});
      assert.equal(inventory.items.length, 3);

      yield* controlPlane.configSet({
        key: "automerge",
        value: { minConfidence: 0.9, mode: "live" },
      });
      yield* controlPlane.policySet({
        blueprint: "ts-lib",
        enabled: true,
        repo: "acme/extra",
        tier: "active",
      });

      const idempotentPass = yield* seedInitialPortfolio({
        repos: SAMPLE_REPOS,
      });
      assert.equal(idempotentPass.seededRepos, 0);
      assert.equal(idempotentPass.skippedRepos, 3);
      assert.deepEqual(idempotentPass.configKeys, []);
      assert.deepEqual([...idempotentPass.enabledRepos].toSorted(), [
        "acme/core",
        "acme/extra",
        "acme/sdk",
      ]);

      const afterIdempotentConfig = yield* controlPlane.configGet({
        key: "automerge",
      });
      assert.equal(afterIdempotentConfig.entries[0]?.value.mode, "live");

      const overwritePass = yield* seedInitialPortfolio({
        overwriteExisting: true,
        repos: SAMPLE_REPOS,
      });
      assert.equal(overwritePass.seededRepos, 3);
      assert.equal(overwritePass.skippedRepos, 0);

      const resetConfig = yield* controlPlane.configGet({ key: "automerge" });
      assert.equal(resetConfig.entries[0]?.value.mode, "shadow");
    }).pipe(Effect.provide(makeInMemoryControlPlaneLayer()))
);

testEffect(
  "seedInitialPortfolioSync seeds only default runtime config on cold start when repos are omitted and preserves operator edits",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      try {
        const storeLayer = nodeSqliteStoreLayer(db);
        const store = yield* Effect.provide(storeLayer)(
          Effect.gen(function* () {
            const s = yield* NestorStore;
            const first = yield* s.withSyncTx((tx) =>
              seedInitialPortfolioSync(tx, "2026-12-09T00:00:00Z")
            );
            assert.equal(first.seededRepos, 0);
            assert.equal(first.configKeys.length, 5);

            yield* s.withSyncTx((tx) => {
              tx.upsertRepoPolicy({
                blueprint: "heb-stack",
                docsRepo: null,
                enabled: true,
                overrides: {},
                readmeTemplate: null,
                repo: "acme/core",
                tier: "active",
                updatedAt: "2026-12-09T00:01:00Z",
              });
              tx.upsertRuntimeConfig({
                key: "automerge",
                updatedAt: "2026-12-09T00:01:00Z",
                value: { minConfidence: 0.9, mode: "live" },
              });
            });

            const second = yield* s.withSyncTx((tx) =>
              seedInitialPortfolioSync(tx, "2026-12-09T00:02:00Z")
            );
            assert.equal(second.seededRepos, 0);
            assert.equal(second.skippedRepos, 0);
            assert.deepEqual(second.configKeys, []);
            assert.deepEqual(second.enabledRepos, ["acme/core"]);

            const modeAfter = yield* s.withSyncTx(
              (tx) => tx.getRuntimeConfig("automerge")?.value.mode
            );
            assert.equal(modeAfter, "live");
            return s;
          })
        );
        assert.ok(store !== undefined);
      } finally {
        db.close();
      }
    })
);

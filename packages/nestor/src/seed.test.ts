import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { Effect, Layer } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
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
  FLEET_PORTFOLIO_SEEDS,
  INITIAL_ARCHIVED_REPOS,
  INITIAL_PORTFOLIO_SEEDS,
  PILOT_RUNTIME_CONFIG,
  seedInitialPortfolio,
  seedInitialPortfolioSync,
} from "./seed.ts";
import { NestorControlPlane } from "./service.ts";
import { NestorStore, nodeSqliteStoreLayer } from "./store.ts";
import { emptyWorkspaceFileFetcherLayer } from "./workspace-discovery.ts";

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
  "INITIAL_PORTFOLIO_SEEDS matches all 29 managed repos with Pilot Phase 1+2 repos enabled and shadow automerge",
  () =>
    Effect.sync(() => {
      assert.equal(INITIAL_PORTFOLIO_SEEDS.length, 29);
      const uniqueSlugs = new Set(
        INITIAL_PORTFOLIO_SEEDS.map((entry) => entry.repo)
      );
      assert.equal(uniqueSlugs.size, 29);

      for (const archived of INITIAL_ARCHIVED_REPOS) {
        assert.equal(uniqueSlugs.has(archived), false);
      }

      const enabled = INITIAL_PORTFOLIO_SEEDS.filter(
        (entry) => entry.enabled === true
      );
      assert.deepEqual(enabled.map((entry) => entry.repo).toSorted(), [
        "Hebilicious/gommage",
        "Hebilicious/vue-query-nuxt",
      ]);
      const pilotP2 = enabled.find(
        (entry) => entry.repo === "Hebilicious/vue-query-nuxt"
      );
      assert.equal(pilotP2?.blueprint, "nuxt-module");
      assert.deepEqual(pilotP2?.overrides, { summarizeExternalPrs: true });
      assert.equal(PILOT_RUNTIME_CONFIG.automerge.mode, "shadow");
      assert.equal(PILOT_RUNTIME_CONFIG.automerge.maxLoc, 400);
    })
);

testEffect(
  "seedInitialPortfolio seeds all 29 repos idempotently, preserves operator edits by default, and resets on overwriteExisting",
  () =>
    Effect.gen(function* () {
      const firstPass = yield* seedInitialPortfolio();
      assert.equal(firstPass.seededRepos, 29);
      assert.equal(firstPass.skippedRepos, 0);
      assert.deepEqual([...firstPass.enabledRepos].toSorted(), [
        "Hebilicious/gommage",
        "Hebilicious/vue-query-nuxt",
      ]);
      assert.deepEqual(firstPass.configKeys, [
        "automerge",
        "classifier",
        "models",
        "schedules",
      ]);

      const controlPlane = yield* NestorControlPlane;
      const inventory = yield* controlPlane.inventoryList({});
      assert.equal(inventory.items.length, 29);

      const automergeEntry = yield* controlPlane.configGet({
        key: "automerge",
      });
      assert.equal(automergeEntry.entries.length, 1);
      assert.equal(automergeEntry.entries[0]?.value.mode, "shadow");

      // Simulate operator calibrating automerge mode and enabling a second repo.
      yield* controlPlane.configSet({
        key: "automerge",
        value: { maxLoc: 400, minConfidence: 0.9, mode: "live" },
      });
      yield* controlPlane.policySet({
        blueprint: "heb-stack",
        enabled: true,
        repo: "Hebilicious/acidcat",
        tier: "active",
      });

      const idempotentPass = yield* seedInitialPortfolio();
      assert.equal(idempotentPass.seededRepos, 0);
      assert.equal(idempotentPass.skippedRepos, 29);
      assert.deepEqual(idempotentPass.configKeys, []);
      assert.deepEqual([...idempotentPass.enabledRepos].toSorted(), [
        "Hebilicious/acidcat",
        "Hebilicious/gommage",
        "Hebilicious/vue-query-nuxt",
      ]);

      const afterIdempotentConfig = yield* controlPlane.configGet({
        key: "automerge",
      });
      assert.equal(afterIdempotentConfig.entries[0]?.value.mode, "live");

      const overwritePass = yield* seedInitialPortfolio({
        overwriteExisting: true,
      });
      assert.equal(overwritePass.seededRepos, 29);
      assert.equal(overwritePass.skippedRepos, 0);
      assert.deepEqual([...overwritePass.enabledRepos].toSorted(), [
        "Hebilicious/gommage",
        "Hebilicious/vue-query-nuxt",
      ]);

      const resetConfig = yield* controlPlane.configGet({ key: "automerge" });
      assert.equal(resetConfig.entries[0]?.value.mode, "shadow");
    }).pipe(Effect.provide(makeInMemoryControlPlaneLayer()))
);

testEffect(
  "seedInitialPortfolioSync seeds synchronously inside a transaction and preserves operator edits on re-run",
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
            assert.equal(first.seededRepos, 29);
            assert.equal(first.configKeys.length, 4);

            yield* s.withSyncTx((tx) => {
              tx.upsertRepoPolicy({
                blueprint: "heb-stack",
                docsRepo: null,
                enabled: true,
                overrides: {},
                readmeTemplate: null,
                repo: "Hebilicious/acidcat",
                tier: "active",
                updatedAt: "2026-12-09T00:01:00Z",
              });
              tx.upsertRuntimeConfig({
                key: "automerge",
                updatedAt: "2026-12-09T00:01:00Z",
                value: { maxLoc: 400, minConfidence: 0.9, mode: "live" },
              });
            });

            const second = yield* s.withSyncTx((tx) =>
              seedInitialPortfolioSync(tx, "2026-12-09T00:02:00Z")
            );
            assert.equal(second.seededRepos, 0);
            assert.equal(second.skippedRepos, 29);
            assert.deepEqual(second.configKeys, []);
            assert.deepEqual(
              [...second.enabledRepos].toSorted((a, b) => a.localeCompare(b)),
              [
                "Hebilicious/acidcat",
                "Hebilicious/gommage",
                "Hebilicious/vue-query-nuxt",
              ]
            );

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

testEffect(
  "FLEET_PORTFOLIO_SEEDS covers all 31 audited repos and profile=fleet enables 25 active/wip/maintenance repos while preserving operator runtime config",
  () =>
    Effect.gen(function* () {
      assert.equal(FLEET_PORTFOLIO_SEEDS.length, 31);
      const uniqueRepos = new Set(
        FLEET_PORTFOLIO_SEEDS.map((entry) => entry.repo)
      );
      assert.equal(uniqueRepos.size, 31);

      const enabledFleet = FLEET_PORTFOLIO_SEEDS.filter(
        (entry) => entry.enabled === true
      );
      const passiveFleet = FLEET_PORTFOLIO_SEEDS.filter(
        (entry) => entry.enabled === false
      );
      assert.equal(enabledFleet.length, 25);
      assert.equal(passiveFleet.length, 6);
      assert.equal(
        passiveFleet.every((entry) => entry.tier === "unmaintained"),
        true
      );
      for (const archivedRepo of INITIAL_ARCHIVED_REPOS) {
        assert.equal(
          passiveFleet.some((entry) => entry.repo === archivedRepo),
          true
        );
      }

      const controlPlane = yield* NestorControlPlane;
      yield* seedInitialPortfolio();
      yield* controlPlane.configSet({
        key: "automerge",
        value: { maxLoc: 400, minConfidence: 0.9, mode: "live" },
      });

      const fleetResult = yield* seedInitialPortfolio({
        overwriteExisting: true,
        preserveRuntimeConfig: true,
        profile: "fleet",
      });
      assert.equal(fleetResult.seededRepos, 31);
      assert.equal(fleetResult.enabledRepos.length, 25);
      assert.deepEqual(fleetResult.configKeys, []);

      const automergeAfter = yield* controlPlane.configGet({
        key: "automerge",
      });
      assert.equal(automergeAfter.entries[0]?.value.mode, "live");

      const inventory = yield* controlPlane.inventoryList({});
      assert.equal(inventory.items.length, 31);
      assert.equal(
        inventory.items.filter((item) => item.tier === "active" && item.enabled)
          .length,
        8
      );
      assert.equal(
        inventory.items.filter((item) => item.tier === "wip" && item.enabled)
          .length,
        1
      );
      assert.equal(
        inventory.items.filter(
          (item) => item.tier === "maintenance" && item.enabled
        ).length,
        16
      );
    }).pipe(Effect.provide(makeInMemoryControlPlaneLayer()))
);

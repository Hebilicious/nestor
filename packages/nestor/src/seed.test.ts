import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { Effect, Layer } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import {
  nestorControlPlaneLayer,
  unconfiguredDecisionClassifierLayer,
  unconfiguredGitHubClientLayer,
} from "./control-plane.ts";
import { unconfiguredNpmDownloadsLayer } from "./metrics.ts";
import {
  deterministicTokenGeneratorLayer,
  noopAlarmSchedulerLayer,
} from "./queue.ts";
import { unconfiguredPackageVersionCheckerLayer } from "./release-verify.ts";
import {
  INITIAL_ARCHIVED_REPOS,
  INITIAL_PORTFOLIO_SEEDS,
  PILOT_RUNTIME_CONFIG,
  seedInitialPortfolio,
} from "./seed.ts";
import { NestorControlPlane } from "./service.ts";
import { nodeSqliteStoreLayer } from "./store.ts";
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
    unconfiguredNpmDownloadsLayer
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

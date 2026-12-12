import assert from "node:assert/strict";

import { Effect } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { NestorStorageErrorSchema } from "./contracts.ts";
import { DEFAULT_SCHEDULES_CONFIG, runDueMaintenance } from "./schedule.ts";
import {
  NestorControlPlane,
  unconfiguredControlPlaneLayer,
} from "./service.ts";

testEffect(
  "alarms isolate failures and reuse completed work across restarts",
  () =>
    Effect.gen(function* () {
      const plane = yield* NestorControlPlane;
      const saved = new Map<string, number>();
      const calls: string[] = [];
      const tick = (hour: number) =>
        runDueMaintenance({
          nowMs: hour * 3_600_000,
          schedules: DEFAULT_SCHEDULES_CONFIG,
          cursors: {
            get: (key) => saved.get(key),
            put: (key, value) => {
              saved.set(key, value);
            },
          },
        }).pipe(
          Effect.provideService(NestorControlPlane, {
            ...plane,
            inventoryList: ({ enabledOnly }) => {
              assert.equal(enabledOnly, true);
              return Effect.succeed({
                items: ["first", "second", "disabled"].map((repo) => ({
                  blueprint: null,
                  docsRepo: null,
                  effectiveTier: "active" as const,
                  enabled: repo !== "disabled",
                  readmeTemplate: null,
                  repo,
                  snapshot: null,
                  tier: "active" as const,
                })),
              });
            },
            sweepRun: ({ repo }) => {
              calls.push(`sweep/${repo}`);
              if (hour === 2 && repo === "first") {
                return Effect.fail(
                  NestorStorageErrorSchema.make({ reason: "unavailable" })
                );
              }
              return Effect.succeed({
                automerged: 0,
                expiredFailed: 0,
                expiredRequeued: 0,
                jobsEnqueued: 0,
                needsReview: 0,
                releasesVerified: 0,
                shadowLogged: 0,
                sweptRepos: 1,
              });
            },
            metricsCollect: ({ repo }) => {
              calls.push(`metrics/${repo}`);
              return Effect.succeed({
                collectedRepos: 1,
                snapshotDate: "2026-12-12",
              });
            },
          })
        );
      yield* tick(2);
      assert.deepEqual(calls, ["sweep/first", "sweep/second"]);
      yield* tick(3);
      assert.deepEqual(calls.splice(2), [
        "sweep/first",
        "metrics/first",
        "metrics/second",
      ]);
      calls.length = 0;
      yield* tick(3);
      yield* tick(7);
      assert.deepEqual(calls, []);
      yield* tick(8);
      assert.deepEqual(calls, ["sweep/second"]);
      yield* tick(9);
      assert.deepEqual(calls, ["sweep/second", "sweep/first"]);
      yield* tick(27);
      assert.deepEqual(calls.slice(2), [
        "sweep/first",
        "metrics/first",
        "sweep/second",
        "metrics/second",
      ]);
    }).pipe(Effect.provide(unconfiguredControlPlaneLayer))
);

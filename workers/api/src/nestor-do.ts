import * as Cloudflare from "@alchemy.run/cloudflare";
import type { AcidCatServices } from "@nestor/acidcat";
import {
  NestorStorageErrorSchema,
  seedInitialPortfolioSync,
} from "@nestor/acidcat/nestor";
import type {
  NestorStorageError,
  SeedPortfolioResult,
} from "@nestor/acidcat/nestor";
import { clefClassifierLayer } from "@nestor/acidcat/nestor-classifier";
import {
  emptyWorkspaceFileFetcherLayer,
  nestorControlPlaneLayer,
  npmPackageVersionCheckerLayer,
  registryMetricsHttpLayer,
  unconfiguredDecisionClassifierLayer,
  unconfiguredGitHubClientLayer,
} from "@nestor/acidcat/nestor-control-plane";
import {
  githubClientLayer,
  githubWorkspaceFileFetcherLayer,
} from "@nestor/acidcat/nestor-github";
import {
  ClaimTokenGenerator,
  NestorAlarmScheduler,
  runScheduledLeaseReaper,
} from "@nestor/acidcat/nestor-queue";
import {
  createSyncStoreTx,
  durableObjectStoreLayer,
} from "@nestor/acidcat/nestor-store";
import type { DurableObjectSqlStorage } from "@nestor/acidcat/nestor-store";
import {
  createJwksCache,
  webCryptoGitHubJwtSignerLayer,
  workersAiRunnerLayer,
} from "@nestor/edge-runtime";
import type * as Alchemy from "alchemy";
import { Clock, DateTime, Effect, Layer, Predicate } from "effect";
import { FetchHttpClient } from "effect/http";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import {
  extractGitHubAppConfig,
  extractWorkersAiBinding,
} from "./env-bindings.ts";
import { serveRequest, workerAuthConfigFromEnv } from "./routes.ts";

export {
  extractGitHubAppConfig,
  extractWorkersAiBinding,
} from "./env-bindings.ts";

export type RawDurableObjectStorage =
  Cloudflare.DurableObjectState["Service"]["raw"]["storage"];

export interface NestorDOEndpoints {
  readonly alarm: (
    alarmInfo?: Cloudflare.AlarmInvocationInfo
  ) => Effect.Effect<void, never, Alchemy.RuntimeContext>;
}

function toDoStorageError(cause: unknown): NestorStorageError {
  return NestorStorageErrorSchema.make({
    reason: cause instanceof Error ? cause.message : String(cause),
  });
}

function wrapDurableObjectSqlStorage(
  rawStorage: RawDurableObjectStorage
): DurableObjectSqlStorage {
  return {
    sql: {
      get databaseSize(): number {
        return rawStorage.sql.databaseSize;
      },
      exec: (query, ...bindings) => rawStorage.sql.exec(query, ...bindings),
    },
    transactionSync: <T>(closure: () => T): T =>
      rawStorage.transactionSync(closure),
  };
}

const randomUuidTokenLayer: Layer.Layer<ClaimTokenGenerator> = Layer.succeed(
  ClaimTokenGenerator,
  ClaimTokenGenerator.of({
    nextToken: () => Effect.sync(() => crypto.randomUUID()),
  })
);

/** Adapt Durable Object native alarm APIs to NestorAlarmScheduler with R = never. */
export function createDurableObjectAlarmSchedulerLayer(
  rawStorage: RawDurableObjectStorage
): Layer.Layer<NestorAlarmScheduler> {
  return Layer.succeed(
    NestorAlarmScheduler,
    NestorAlarmScheduler.of({
      getAlarm: () =>
        Effect.tryPromise({
          catch: toDoStorageError,
          try: async () => await rawStorage.getAlarm(),
        }),
      scheduleAlarm: (atMillis) =>
        Effect.tryPromise({
          catch: toDoStorageError,
          try: async () => {
            await rawStorage.setAlarm(atMillis);
          },
        }),
    })
  );
}

export class NestorDO extends Cloudflare.DurableObject<
  NestorDO,
  NestorDOEndpoints
>()("NestorDO") {}

async function notFoundAssetResponse(): Promise<Response> {
  return await Promise.resolve(new Response("Not Found", { status: 404 }));
}

export interface NestorDoStorageInitResult {
  readonly seedResult: SeedPortfolioResult;
  readonly storeLayer: Layer.Layer<
    import("@nestor/acidcat/nestor-store").NestorStore
  >;
}

/**
 * Initialize Durable Object SQLite schema via `durableObjectStoreLayer` and then
 * idempotently seed portfolio policies and pilot runtime config inside a synchronous
 * `transactionSync` block on DO cold start.
 */
export function initializeNestorDoStorage(
  sqlStorage: DurableObjectSqlStorage,
  nowMs: number
): NestorDoStorageInitResult {
  const storeLayer = durableObjectStoreLayer(sqlStorage);
  const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
  const seedResult = sqlStorage.transactionSync(() =>
    seedInitialPortfolioSync(createSyncStoreTx(sqlStorage.sql), nowIso)
  );
  return { seedResult, storeLayer };
}

/**
 * Live Durable Object hosting Nestor's single-writer SQLite state, dynamic alarm loop,
 * Workers AI Clef classifier, heb-release GitHub client, and registry collectors.
 */
export const NestorDOLive = NestorDO.make(
  Effect.gen(function* () {
    const doState = yield* Cloudflare.DurableObjectState;
    const env = yield* Cloudflare.Workers.WorkerEnvironment;
    const nowMs = yield* Clock.currentTimeMillis;

    return Effect.sync(() => {
      const sqlStorage = wrapDurableObjectSqlStorage(doState.raw.storage);
      const { storeLayer } = initializeNestorDoStorage(sqlStorage, nowMs);
      const alarmLayer = createDurableObjectAlarmSchedulerLayer(
        doState.raw.storage
      );

      const aiBinding = extractWorkersAiBinding(env);
      const jevKey =
        Predicate.hasProperty(env, "TYPESAFE_API_KEY") &&
        Predicate.isString(env.TYPESAFE_API_KEY)
          ? env.TYPESAFE_API_KEY.trim()
          : "";
      const classifierLayer =
        aiBinding === null
          ? unconfiguredDecisionClassifierLayer
          : clefClassifierLayer().pipe(
              Layer.provide(
                workersAiRunnerLayer(
                  aiBinding,
                  jevKey.length > 0 ? { apiKey: jevKey } : undefined
                )
              )
            );

      const githubConfig = extractGitHubAppConfig(env);
      const githubDepsLayer = Layer.mergeAll(
        FetchHttpClient.layer,
        webCryptoGitHubJwtSignerLayer
      );
      const githubClient =
        githubConfig === null
          ? unconfiguredGitHubClientLayer
          : githubClientLayer(githubConfig).pipe(
              Layer.provide(githubDepsLayer)
            );
      const workspaceFetcher =
        githubConfig === null
          ? emptyWorkspaceFileFetcherLayer
          : githubWorkspaceFileFetcherLayer(githubConfig).pipe(
              Layer.provide(githubDepsLayer)
            );

      const packageVersionChecker = npmPackageVersionCheckerLayer.pipe(
        Layer.provide(FetchHttpClient.layer)
      );
      const registryMetrics = registryMetricsHttpLayer.pipe(
        Layer.provide(FetchHttpClient.layer)
      );

      const runtimeLayer = Layer.mergeAll(
        storeLayer,
        alarmLayer,
        randomUuidTokenLayer,
        githubClient,
        classifierLayer,
        packageVersionChecker,
        workspaceFetcher,
        registryMetrics
      );
      const services: AcidCatServices = nestorControlPlaneLayer.pipe(
        Layer.provide(runtimeLayer)
      );
      const jwksCache = createJwksCache();
      const auth = workerAuthConfigFromEnv(env);

      const endpoints = {
        alarm: () =>
          runScheduledLeaseReaper().pipe(
            Effect.provide(runtimeLayer),
            Effect.catchCause((cause) =>
              Effect.logError("NestorDO alarm failed", cause)
            )
          ),
        fetch: Effect.gen(function* () {
          const request = yield* Cloudflare.Request;
          const response = yield* Effect.promise(
            async () =>
              await serveRequest(
                request,
                { fetch: notFoundAssetResponse },
                { auth, authOptions: { jwksCache }, services }
              )
          );
          return HttpServerResponse.fromWeb(response);
        }),
      };

      return endpoints;
    });
  })
);

import * as Cloudflare from "@alchemy.run/cloudflare";
import type { AcidCatServices } from "@nestor/acidcat";
import { NestorStorageErrorSchema } from "@nestor/acidcat/nestor";
import type { NestorStorageError } from "@nestor/acidcat/nestor";
import {
  emptyWorkspaceFileFetcherLayer,
  nestorControlPlaneLayer,
  unconfiguredDecisionClassifierLayer,
  unconfiguredGitHubClientLayer,
  unconfiguredNpmDownloadsLayer,
  unconfiguredPackageVersionCheckerLayer,
} from "@nestor/acidcat/nestor-control-plane";
import {
  ClaimTokenGenerator,
  NestorAlarmScheduler,
  runScheduledLeaseReaper,
} from "@nestor/acidcat/nestor-queue";
import { durableObjectStoreLayer } from "@nestor/acidcat/nestor-store";
import type { DurableObjectSqlStorage } from "@nestor/acidcat/nestor-store";
import type * as Alchemy from "alchemy";
import { Effect, Layer } from "effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { serveRequest, workerAuthConfigFromEnv } from "./routes.ts";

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

/** Singleton Nestor Durable Object holding SQLite storage and alarm scheduling. */
export class NestorDO extends Cloudflare.DurableObject<
  NestorDO,
  NestorDOEndpoints
>()("NestorDO") {}

async function notFoundAssetResponse(): Promise<Response> {
  return await Promise.resolve(new Response("Not found", { status: 404 }));
}

export const NestorDOLive = NestorDO.make(
  Effect.gen(function* () {
    const doState = yield* Cloudflare.DurableObjectState;
    const env = yield* Cloudflare.Workers.WorkerEnvironment;

    return Effect.sync(() => {
      const sqlStorage = wrapDurableObjectSqlStorage(doState.raw.storage);
      const storeLayer = durableObjectStoreLayer(sqlStorage);
      const alarmLayer = createDurableObjectAlarmSchedulerLayer(
        doState.raw.storage
      );
      // Fail-closed 503 external ports here until NEST-14 binds live env.AI, heb-release, and FetchHttpClient.
      const runtimeLayer = Layer.mergeAll(
        storeLayer,
        alarmLayer,
        randomUuidTokenLayer,
        unconfiguredGitHubClientLayer,
        unconfiguredDecisionClassifierLayer,
        unconfiguredPackageVersionCheckerLayer,
        emptyWorkspaceFileFetcherLayer,
        unconfiguredNpmDownloadsLayer
      );
      const services: AcidCatServices = nestorControlPlaneLayer.pipe(
        Layer.provide(runtimeLayer)
      );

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
                { auth: workerAuthConfigFromEnv(env), services }
              )
          );
          return HttpServerResponse.fromWeb(response);
        }),
      };

      return endpoints;
    });
  })
);

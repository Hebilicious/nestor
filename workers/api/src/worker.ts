import * as Cloudflare from "@alchemy.run/cloudflare";
import { createJwksCache } from "@nestor/edge-runtime";
import { Stack } from "alchemy/Stack";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";

import { Api } from "./contract.ts";
import { NestorDO, NestorDOLive } from "./nestor-do.ts";
import { resolveWorkerRoute, workerAuthConfigFromEnv } from "./routes.ts";
import type { HttpBinding } from "./routes.ts";

const PAGE_DIRECTORY = decodeURIComponent(
  new URL("../../../apps/web/dist", import.meta.url).pathname
);

function optionalSecretConfig(name: string): Config.Config<string> {
  return Config.String(name).pipe(Config.withDefault(""));
}

// BOUNDARY: Worker env arrives untyped; verify ASSETS binding has fetch before calling.
function assetsBinding(env: unknown): HttpBinding {
  const binding: unknown = Predicate.hasProperty(env, "ASSETS")
    ? env.ASSETS
    : undefined;
  if (
    !Predicate.hasProperty(binding, "fetch") ||
    !Predicate.isFunction(binding.fetch)
  ) {
    throw new TypeError("The Worker has no ASSETS binding.");
  }
  const { fetch } = binding;
  return {
    fetch: async (request) => {
      const response: unknown = await fetch.call(binding, request);
      if (!(response instanceof Response)) {
        throw new TypeError(
          "The ASSETS binding answered something other than a Response."
        );
      }
      return response;
    },
  };
}

export default Api.make(
  Stack.useSync(({ stage }) => ({
    assets: {
      directory: PAGE_DIRECTORY,
      notFoundHandling: "single-page-application",
      runWorkerFirst: true,
    },
    compatibility: { date: "2026-09-25" },
    dev: { port: Number(process.env.NESTOR_PORT ?? "1337") },
    env: {
      AI: Cloudflare.Workers.AI(),
      TYPESAFE_API_KEY: Config.Redacted("TYPESAFE_API_KEY").pipe(
        Config.withDefault(Redacted.make(""))
      ),
      GITHUB_APP_ID: optionalSecretConfig("GITHUB_APP_ID"),
      GITHUB_APP_INSTALLATION_ID: optionalSecretConfig(
        "GITHUB_APP_INSTALLATION_ID"
      ),
      GITHUB_APP_PRIVATE_KEY: optionalSecretConfig("GITHUB_APP_PRIVATE_KEY"),
      NESTOR_ACCESS_AUD: optionalSecretConfig("NESTOR_ACCESS_AUD"),
      NESTOR_ACCESS_TEAM_DOMAIN: optionalSecretConfig(
        "NESTOR_ACCESS_TEAM_DOMAIN"
      ),
      NESTOR_BEARER_TOKEN: optionalSecretConfig("NESTOR_BEARER_TOKEN"),
    },
    main: import.meta.url,
    name: `nestor-${stage}`,
    workersDev: { enabled: true, previewsEnabled: false },
  })),
  Effect.gen(function* () {
    const nestorDo = yield* NestorDO;
    const jwksCache = createJwksCache();

    return {
      fetch: Effect.gen(function* () {
        const request = yield* Cloudflare.Request;
        const env = yield* Cloudflare.Workers.WorkerEnvironment;
        const decision = yield* Effect.promise(
          async () =>
            await resolveWorkerRoute(request, workerAuthConfigFromEnv(env), {
              jwksCache,
            })
        );
        if (
          decision.action === "unauthorized" ||
          decision.action === "response"
        ) {
          return HttpServerResponse.fromWeb(decision.response);
        }
        if (decision.action === "do") {
          const singleton = nestorDo.getByName("singleton");
          return yield* singleton
            .fetch(HttpServerRequest.fromWeb(request))
            .pipe(
              Effect.catch(() =>
                Effect.succeed(
                  HttpServerResponse.text(
                    "Durable Object upstream request failed.",
                    { status: 502 }
                  )
                )
              )
            );
        }
        const assetResponse = yield* Effect.promise(
          async () => await assetsBinding(env).fetch(request)
        );
        return HttpServerResponse.fromWeb(assetResponse);
      }),
    };
  }).pipe(Effect.provide(NestorDOLive))
);

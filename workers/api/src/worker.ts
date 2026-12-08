import * as Cloudflare from "@alchemy.run/cloudflare";
import { Stack } from "alchemy/Stack";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Predicate from "effect/Predicate";

import { Api } from "./contract.ts";
import type { HttpBinding } from "./routes.ts";

const PAGE_DIRECTORY = decodeURIComponent(
  new URL("../../../apps/web/dist", import.meta.url).pathname
);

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
    main: import.meta.url,
    name: `nestor-${stage}`,
    workersDev: { enabled: true, previewsEnabled: false },
  })),
  Effect.gen(function* () {
    const routes = yield* Effect.cached(
      Effect.promise(async () => await import("./routes.ts"))
    );
    const edgeRuntime = yield* Effect.cached(
      Effect.promise(async () => await import("@nestor/edge-runtime"))
    );
    const { createJwksCache } = yield* edgeRuntime;
    const jwksCache = createJwksCache();
    return {
      fetch: Effect.gen(function* () {
        const request = yield* Cloudflare.Request;
        const env = yield* Cloudflare.Workers.WorkerEnvironment;
        const { serveRequest, workerAuthConfigFromEnv } = yield* routes;
        const response = yield* Effect.promise(
          async () =>
            await serveRequest(request, assetsBinding(env), {
              auth: workerAuthConfigFromEnv(env),
              authOptions: { jwksCache },
            })
        );
        return HttpServerResponse.fromWeb(response);
      }),
    };
  })
);

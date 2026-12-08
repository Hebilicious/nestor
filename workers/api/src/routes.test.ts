import assert from "node:assert/strict";

import { Effect } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { serveRequest } from "./routes.ts";
import type { HttpBinding } from "./routes.ts";

testEffect(
  "serveRequest enforces auth before routing /mcp, /rpc, and / while allowing /mcp OPTIONS preflight",
  () =>
    Effect.gen(function* () {
      let assetFetches = 0;
      const assets: HttpBinding = {
        fetch: async (request) => {
          assetFetches += 1;
          return await Promise.resolve(
            new Response(`asset:${new URL(request.url).pathname}`, {
              status: 200,
            })
          );
        },
      };

      const auth = { bearerToken: "top-secret-token" };
      for (const entry of [
        { method: "GET", path: "/" },
        { method: "POST", path: "/rpc" },
        { method: "POST", path: "/mcp" },
      ]) {
        const response = yield* Effect.promise(
          async () =>
            await serveRequest(
              new Request(`https://nestor.example.com${entry.path}`, {
                method: entry.method,
              }),
              assets,
              { auth }
            )
        );
        assert.equal(response.status, 401);
        assert.equal(
          response.headers.get("WWW-Authenticate"),
          'Bearer realm="nestor"'
        );
      }
      assert.equal(assetFetches, 0);

      const preflight = yield* Effect.promise(
        async () =>
          await serveRequest(
            new Request("https://nestor.example.com/mcp", {
              headers: {
                "Access-Control-Request-Method": "POST",
                Origin: "https://nestor.example.com",
              },
              method: "OPTIONS",
            }),
            assets,
            { auth }
          )
      );
      assert.notEqual(preflight.status, 401);

      const authorizedUi = yield* Effect.promise(
        async () =>
          await serveRequest(
            new Request("https://nestor.example.com/", {
              headers: { Authorization: "Bearer top-secret-token" },
              method: "GET",
            }),
            assets,
            { auth }
          )
      );
      assert.equal(authorizedUi.status, 200);
      assert.equal(assetFetches, 1);
      assert.equal(
        yield* Effect.promise(async () => await authorizedUi.text()),
        "asset:/"
      );
    })
);

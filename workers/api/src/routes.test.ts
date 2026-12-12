import assert from "node:assert/strict";
import nodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createSyncStoreTx } from "@nestor/acidcat/nestor-store";
import type { DurableObjectSqlStorage } from "@nestor/acidcat/nestor-store";
import { Effect } from "effect";
import type { Schema } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { planWorkersBuildSteps } from "../scripts/workers-build.ts";
import {
  extractGitHubAppConfig,
  extractWorkersAiBinding,
} from "./env-bindings.ts";
import { initializeNestorDoStorage } from "./nestor-do.ts";
import { routeWorkerRequest, serveRequest } from "./routes.ts";
import type { HttpBinding } from "./routes.ts";

async function echoForwardToDo(request: Request): Promise<Response> {
  return await Promise.resolve(
    new Response(`do:${new URL(request.url).pathname}`, { status: 200 })
  );
}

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

testEffect(
  "routeWorkerRequest rejects unauthenticated edge requests before calling NestorDO or assets and forwards authenticated /mcp and /rpc to DO",
  () =>
    Effect.gen(function* () {
      let doForwards = 0;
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
      const forwardToDo = async (request: Request) => {
        doForwards += 1;
        return await Promise.resolve(
          new Response(
            `do:${request.method}:${new URL(request.url).pathname}`,
            {
              status: 200,
            }
          )
        );
      };

      const auth = { bearerToken: "edge-secret" };

      for (const path of ["/", "/repos", "/rpc", "/mcp"]) {
        const denied = yield* Effect.promise(
          async () =>
            await routeWorkerRequest(
              new Request(`https://nestor.example.com${path}`, {
                method: path === "/rpc" || path === "/mcp" ? "POST" : "GET",
              }),
              { assets, auth, forwardToDo }
            )
        );
        assert.equal(denied.status, 401);
      }
      assert.equal(doForwards, 0);
      assert.equal(assetFetches, 0);

      const preflight = yield* Effect.promise(
        async () =>
          await routeWorkerRequest(
            new Request("https://nestor.example.com/mcp", {
              method: "OPTIONS",
            }),
            { assets, auth, forwardToDo }
          )
      );
      assert.equal(preflight.status, 200);
      assert.equal(doForwards, 1);
      assert.equal(
        yield* Effect.promise(async () => await preflight.text()),
        "do:OPTIONS:/mcp"
      );

      for (const path of ["/rpc", "/mcp"]) {
        const allowed = yield* Effect.promise(
          async () =>
            await routeWorkerRequest(
              new Request(`https://nestor.example.com${path}`, {
                headers: { Authorization: "Bearer edge-secret" },
                method: "POST",
              }),
              { assets, auth, forwardToDo }
            )
        );
        assert.equal(allowed.status, 200);
        assert.equal(
          yield* Effect.promise(async () => await allowed.text()),
          `do:POST:${path}`
        );
      }
      assert.equal(doForwards, 3);
      assert.equal(assetFetches, 0);

      const page = yield* Effect.promise(
        async () =>
          await routeWorkerRequest(
            new Request("https://nestor.example.com/repos", {
              headers: { Authorization: "Bearer edge-secret" },
              method: "GET",
            }),
            { assets, auth, forwardToDo }
          )
      );
      assert.equal(page.status, 200);
      assert.equal(assetFetches, 1);
      assert.equal(
        yield* Effect.promise(async () => await page.text()),
        "asset:/repos"
      );
    })
);

testEffect(
  "routeWorkerRequest serves a 401 HTML login form for browser navigation, exchanges /auth/login for a session cookie, and allows unconfigured localhost dev",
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
      const auth = { bearerToken: "browser-secret" };

      const browserUnauth = yield* Effect.promise(
        async () =>
          await routeWorkerRequest(
            new Request("https://nestor.example.com/", {
              headers: { Accept: "text/html,application/xhtml+xml" },
              method: "GET",
            }),
            { assets, auth, forwardToDo: echoForwardToDo }
          )
      );
      assert.equal(browserUnauth.status, 401);
      assert.equal(
        browserUnauth.headers.get("WWW-Authenticate"),
        'Bearer realm="nestor"'
      );
      assert.equal(
        (browserUnauth.headers.get("Content-Type") ?? "").includes("text/html"),
        true
      );
      assert.equal(
        (yield* Effect.promise(
          async () => await browserUnauth.text()
        )).includes('action="/auth/login"'),
        true
      );
      assert.equal(assetFetches, 0);

      const login = yield* Effect.promise(
        async () =>
          await routeWorkerRequest(
            new Request("https://nestor.example.com/auth/login", {
              body: "token=browser-secret",
              headers: {
                Accept: "text/html",
                "Content-Type": "application/x-www-form-urlencoded",
              },
              method: "POST",
            }),
            { assets, auth, forwardToDo: echoForwardToDo }
          )
      );
      assert.equal(login.status, 303);
      const cookiePair =
        (login.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";

      const authedBrowser = yield* Effect.promise(
        async () =>
          await routeWorkerRequest(
            new Request("https://nestor.example.com/", {
              headers: { Accept: "text/html", Cookie: cookiePair },
              method: "GET",
            }),
            { assets, auth, forwardToDo: echoForwardToDo }
          )
      );
      assert.equal(authedBrowser.status, 200);
      assert.equal(assetFetches, 1);

      const localDev = yield* Effect.promise(
        async () =>
          await routeWorkerRequest(
            new Request("http://localhost:1337/", {
              headers: { Accept: "text/html" },
              method: "GET",
            }),
            { assets, auth: {}, forwardToDo: echoForwardToDo }
          )
      );
      assert.equal(localDev.status, 200);
      assert.equal(assetFetches, 2);

      const getLoginForm = yield* Effect.promise(
        async () =>
          await routeWorkerRequest(
            new Request("https://nestor.example.com/auth/login", {
              headers: { Accept: "text/html" },
              method: "GET",
            }),
            { assets, auth, forwardToDo: echoForwardToDo }
          )
      );
      assert.equal(getLoginForm.status, 401);
      assert.equal(getLoginForm.headers.get("X-Frame-Options"), "DENY");
      assert.equal(
        (getLoginForm.headers.get("Content-Type") ?? "").includes("text/html"),
        true
      );

      for (const apiPath of ["/rpc", "/rpc/", "/mcp", "/mcp/sse"]) {
        const apiHtmlUnauth = yield* Effect.promise(
          async () =>
            await routeWorkerRequest(
              new Request(`https://nestor.example.com${apiPath}`, {
                headers: { Accept: "text/html" },
                method: "GET",
              }),
              { assets, auth, forwardToDo: echoForwardToDo }
            )
        );
        assert.equal(apiHtmlUnauth.status, 401);
        assert.equal(
          (apiHtmlUnauth.headers.get("Content-Type") ?? "").includes(
            "text/html"
          ),
          false
        );
      }
    })
);

testEffect(
  "extractWorkersAiBinding and extractGitHubAppConfig normalize credentials and fail closed on missing env",
  () =>
    Effect.gen(function* () {
      assert.equal(extractWorkersAiBinding({}), null);
      assert.equal(extractWorkersAiBinding({ AI: { run: "not-a-fn" } }), null);

      const wrappedAi = extractWorkersAiBinding({
        AI: {
          prefix: "clef",
          async run(
            this: { readonly prefix: string },
            model: string,
            inputs: Schema.JsonObject,
            options: Schema.JsonObject
          ) {
            return await Promise.resolve({
              inputs,
              model,
              options,
              prefix: this.prefix,
            });
          },
        },
      });
      assert.notEqual(wrappedAi, null);
      if (wrappedAi !== null) {
        const payload = {
          questions: {},
          state: { title: "Test" },
        };
        const options = {
          extraHeaders: { "TypeSafe-Danger-Zone-Long-Context": "true" },
        };
        const result = yield* Effect.promise(
          async () =>
            await wrappedAi.run("typesafe/jev-1.14.0", payload, options)
        );
        assert.deepEqual(result, {
          inputs: payload,
          model: "typesafe/jev-1.14.0",
          options,
          prefix: "clef",
        });
      }

      assert.equal(extractGitHubAppConfig({}), null);
      assert.equal(
        extractGitHubAppConfig({
          GITHUB_APP_ID: "123",
          GITHUB_APP_INSTALLATION_ID: "456",
          GITHUB_APP_PRIVATE_KEY: "",
        }),
        null
      );

      const primary = extractGitHubAppConfig({
        GITHUB_API_BASE_URL: "https://ghe.example.com/api/v3",
        GITHUB_APP_ID: "Iv23lierXRciGQXCgOuJ",
        GITHUB_APP_INSTALLATION_ID: "98765",
        GITHUB_APP_PRIVATE_KEY:
          "-----BEGIN PRIVATE KEY-----\\nLINE2\\n-----END PRIVATE KEY-----",
      });
      assert.deepEqual(primary, {
        apiBaseUrl: "https://ghe.example.com/api/v3",
        appId: "Iv23lierXRciGQXCgOuJ",
        installationId: "98765",
        privateKeyPem:
          "-----BEGIN PRIVATE KEY-----\nLINE2\n-----END PRIVATE KEY-----",
      });

      const fallback = extractGitHubAppConfig({
        AI: {},
        ASSETS: {},
        GITHUB_API_BASE_URL: undefined,
        GITHUB_APP_INSTALLATION_ID: "98765",
        RELEASE_APP_CLIENT_ID: "Iv23lierXRciGQXCgOuJ",
        RELEASE_APP_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nABC\n",
      });
      assert.deepEqual(fallback, {
        appId: "Iv23lierXRciGQXCgOuJ",
        installationId: "98765",
        privateKeyPem: "-----BEGIN PRIVATE KEY-----\nABC",
      });
    })
);

function makeTestDoSqlStorage(db: DatabaseSync): DurableObjectSqlStorage {
  return {
    sql: {
      databaseSize: 0,
      exec: (query, ...bindings) => {
        if (bindings.length === 0 && !/^\s*(?:SELECT|WITH)\b/iu.test(query)) {
          db.exec(query);
          return { toArray: () => [] };
        }
        const rows = db.prepare(query).all(...bindings);
        return { toArray: () => rows };
      },
    },
    transactionSync: <T>(closure: () => T): T => {
      db.exec("BEGIN IMMEDIATE");
      let committed = false;
      try {
        const result = closure();
        db.exec("COMMIT");
        committed = true;
        return result;
      } finally {
        if (!committed) {
          db.exec("ROLLBACK");
        }
      }
    },
  };
}

testEffect(
  "initializeNestorDoStorage seeds portfolio idempotently on cold start and preserves operator edits",
  () =>
    Effect.sync(() => {
      const db = new DatabaseSync(":memory:");
      try {
        const sqlStorage = makeTestDoSqlStorage(db);
        const firstInit = initializeNestorDoStorage(
          sqlStorage,
          Date.parse("2026-12-09T00:00:00Z")
        );
        assert.equal(firstInit.seedResult.seededRepos, 29);
        assert.equal(firstInit.seedResult.configKeys.length, 4);

        sqlStorage.transactionSync(() => {
          const tx = createSyncStoreTx(sqlStorage.sql);
          tx.upsertRepoPolicy({
            blueprint: "heb-stack",
            docsRepo: null,
            enabled: true,
            overrides: {},
            readmeTemplate: null,
            repo: "Hebilicious/vaporpress",
            tier: "active",
            updatedAt: "2026-12-09T00:01:00Z",
          });
          tx.upsertRuntimeConfig({
            key: "automerge",
            updatedAt: "2026-12-09T00:01:00Z",
            value: { minConfidence: 0.92, mode: "live" },
          });
        });

        const secondInit = initializeNestorDoStorage(
          sqlStorage,
          Date.parse("2026-12-09T00:02:00Z")
        );
        assert.equal(secondInit.seedResult.seededRepos, 0);
        assert.equal(secondInit.seedResult.skippedRepos, 29);
        assert.deepEqual(secondInit.seedResult.configKeys, []);
        assert.deepEqual(
          [...secondInit.seedResult.enabledRepos].toSorted((a, b) =>
            a.localeCompare(b)
          ),
          [
            "Hebilicious/gommage",
            "Hebilicious/vaporpress",
            "Hebilicious/vue-query-nuxt",
          ]
        );
      } finally {
        db.close();
      }
    })
);

testEffect(
  "planWorkersBuildSteps produces build-only, deploy-only, and custom stage Alchemy commands",
  () =>
    Effect.sync(() => {
      const repoRoot = "/repo/nestor";
      const buildOnly = planWorkersBuildSteps(
        ["--build-only"],
        {},
        { nodeExecutable: "/usr/bin/node", repoRoot }
      );
      assert.equal(buildOnly.mode, "build");
      assert.deepEqual(
        buildOnly.steps.map((step) => step.id),
        ["nestor-db-prepare", "nestor-db-generate", "web-build"]
      );

      const deployOnly = planWorkersBuildSteps(
        ["--deploy-only"],
        { NESTOR_STAGE: "staging" },
        { nodeExecutable: "/usr/bin/node", repoRoot }
      );
      assert.equal(deployOnly.mode, "deploy");
      assert.equal(deployOnly.stage, "staging");
      assert.equal(deployOnly.steps.length, 1);
      assert.equal(
        deployOnly.steps[0]?.command,
        nodePath.join(repoRoot, "workers/api/node_modules/.bin/alchemy")
      );
      assert.deepEqual(deployOnly.steps[0]?.args, [
        "deploy",
        "--stage",
        "staging",
        "--yes",
        "--no-input",
      ]);
      assert.deepEqual(deployOnly.steps[0]?.envOverrides, {
        NESTOR_STATE: "cloudflare",
      });

      const fullDefault = planWorkersBuildSteps(
        ["--dry-run"],
        {},
        { nodeExecutable: "/usr/bin/node", repoRoot }
      );
      assert.equal(fullDefault.dryRun, true);
      assert.equal(fullDefault.mode, "full");
      assert.equal(fullDefault.stage, "live_heb");
      assert.equal(fullDefault.steps.length, 4);
    })
);

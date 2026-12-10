import assert from "node:assert/strict";

import { Effect, Schema } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import {
  SESSION_COOKIE_NAME,
  authorizeWorkerRequest,
  createJwksCache,
  handleAuthLoginRequest,
  handleAuthLogoutRequest,
  workerAuthConfigFromEnv,
} from "./auth.ts";
import type { JwkKeyEntry, WorkerAuthConfig } from "./auth.ts";

interface TestAccessClaims {
  readonly aud: string | readonly string[];
  readonly email?: string;
  readonly exp: number;
  readonly iss: string;
  readonly nbf?: number;
}

interface TestAccessHeader {
  readonly alg: string;
  readonly kid: string;
}

const RsaPublicJwkSchema = Schema.Struct({
  e: Schema.String,
  kty: Schema.String,
  n: Schema.String,
});

// BOUNDARY: Extract public JWK parameters from crypto.subtle.exportKey output.
const decodePublicJwk = Schema.decodeUnknownSync(RsaPublicJwkSchema);

const encoder = new TextEncoder();

function fixedTestEpochSeconds(): number {
  return 1_700_000_000;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

async function signTestAccessJwt(
  privateKey: CryptoKey,
  header: TestAccessHeader,
  payload: TestAccessClaims
): Promise<string> {
  const headerB64 = encodeBase64Url(encoder.encode(JSON.stringify(header)));
  const payloadB64 = encodeBase64Url(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    encoder.encode(signingInput)
  );
  return `${signingInput}.${encodeBase64Url(new Uint8Array(signature))}`;
}

testEffect(
  "fails closed when auth config is missing or request has invalid Bearer token",
  () =>
    Effect.gen(function* () {
      const unconfigured = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/mcp", { method: "POST" }),
            {}
          )
      );
      assert.equal(unconfigured.authenticated, false);
      if (!unconfigured.authenticated) {
        assert.equal(unconfigured.response.status, 401);
        assert.equal(
          unconfigured.response.headers.get("WWW-Authenticate"),
          'Bearer realm="nestor"'
        );
      }

      const config: WorkerAuthConfig = { bearerToken: "secret-token-123" };
      for (const path of ["/mcp", "/rpc", "/"]) {
        const missing = yield* Effect.promise(
          async () =>
            await authorizeWorkerRequest(
              new Request(`https://nestor.example.com${path}`),
              config
            )
        );
        assert.equal(missing.authenticated, false);
      }

      const wrongBearer = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/rpc", {
              headers: { Authorization: "Bearer wrong-token" },
              method: "POST",
            }),
            config
          )
      );
      assert.equal(wrongBearer.authenticated, false);

      const validBearer = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/mcp", {
              headers: { Authorization: "Bearer secret-token-123" },
              method: "POST",
            }),
            config
          )
      );
      assert.equal(validBearer.authenticated, true);
      if (validBearer.authenticated) {
        assert.equal(validBearer.method, "bearer");
      }

      const envConfig = workerAuthConfigFromEnv({
        NESTOR_ACCESS_AUD: "aud-tag",
        NESTOR_ACCESS_TEAM_DOMAIN: "hebilicious.cloudflareaccess.com",
        NESTOR_BEARER_TOKEN: "secret-token-123",
      });
      assert.equal(envConfig.bearerToken, "secret-token-123");
      assert.equal(envConfig.accessAudience, "aud-tag");
    })
);

testEffect(
  "verifies RS256 Cloudflare Access JWTs, enforces negative signature checks, and caches JWKS with key rotation",
  () =>
    Effect.gen(function* () {
      const keyPair = yield* Effect.promise(
        async () =>
          await crypto.subtle.generateKey(
            {
              hash: "SHA-256",
              modulusLength: 2048,
              name: "RSASSA-PKCS1-v1_5",
              publicExponent: new Uint8Array([1, 0, 1]),
            },
            true,
            ["sign", "verify"]
          )
      );
      const wrongKeyPair = yield* Effect.promise(
        async () =>
          await crypto.subtle.generateKey(
            {
              hash: "SHA-256",
              modulusLength: 2048,
              name: "RSASSA-PKCS1-v1_5",
              publicExponent: new Uint8Array([1, 0, 1]),
            },
            true,
            ["sign", "verify"]
          )
      );
      const rawJwk = yield* Effect.promise(
        async () => await crypto.subtle.exportKey("jwk", keyPair.publicKey)
      );
      const rotatedJwk = yield* Effect.promise(
        async () => await crypto.subtle.exportKey("jwk", wrongKeyPair.publicKey)
      );
      const publicJwk = decodePublicJwk(rawJwk);
      const publicRotatedJwk = decodePublicJwk(rotatedJwk);
      const jwkEntry: JwkKeyEntry = {
        e: publicJwk.e,
        kid: "key-1",
        kty: publicJwk.kty,
        n: publicJwk.n,
      };
      const rotatedEntry: JwkKeyEntry = {
        e: publicRotatedJwk.e,
        kid: "key-2",
        kty: publicRotatedJwk.kty,
        n: publicRotatedJwk.n,
      };
      const config: WorkerAuthConfig = {
        accessAudience: "aud-nestor-1",
        accessTeamDomain: "heb.cloudflareaccess.com",
      };
      let jwksFetchCount = 0;
      const availableKeys: JwkKeyEntry[] = [jwkEntry];
      const fetchJwks = () => {
        jwksFetchCount += 1;
        return Response.json({ keys: [...availableKeys] }, { status: 200 });
      };
      const jwksCache = createJwksCache(300);

      const validJwt = yield* Effect.promise(
        async () =>
          await signTestAccessJwt(
            keyPair.privateKey,
            { alg: "RS256", kid: "key-1" },
            {
              aud: ["aud-nestor-1"],
              email: "heb@example.com",
              exp: 1_700_003_600,
              iss: "https://heb.cloudflareaccess.com",
              nbf: 1_699_999_900,
            }
          )
      );

      const headerOutcome = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/rpc", {
              headers: { "Cf-Access-Jwt-Assertion": validJwt },
              method: "POST",
            }),
            config,
            { fetchJwks, jwksCache, nowEpochSeconds: fixedTestEpochSeconds }
          )
      );
      assert.equal(headerOutcome.authenticated, true);
      if (headerOutcome.authenticated) {
        assert.equal(headerOutcome.method, "cloudflare-access");
        assert.equal(headerOutcome.subject, "heb@example.com");
      }

      const cookieOutcome = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/", {
              headers: { Cookie: `other=1; CF_Authorization=${validJwt}` },
            }),
            config,
            { fetchJwks, jwksCache, nowEpochSeconds: fixedTestEpochSeconds }
          )
      );
      assert.equal(cookieOutcome.authenticated, true);
      assert.equal(jwksFetchCount, 1);

      const rotatedJwt = yield* Effect.promise(
        async () =>
          await signTestAccessJwt(
            wrongKeyPair.privateKey,
            { alg: "RS256", kid: "key-2" },
            {
              aud: "aud-nestor-1",
              exp: 1_700_003_600,
              iss: "https://heb.cloudflareaccess.com",
            }
          )
      );
      availableKeys.push(rotatedEntry);
      const rotatedOutcome = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/mcp", {
              headers: { "Cf-Access-Jwt-Assertion": rotatedJwt },
              method: "POST",
            }),
            config,
            { fetchJwks, jwksCache, nowEpochSeconds: fixedTestEpochSeconds }
          )
      );
      assert.equal(rotatedOutcome.authenticated, true);
      assert.equal(jwksFetchCount, 2);

      const wrongSignerJwt = yield* Effect.promise(
        async () =>
          await signTestAccessJwt(
            wrongKeyPair.privateKey,
            { alg: "RS256", kid: "key-1" },
            {
              aud: "aud-nestor-1",
              exp: 1_700_003_600,
              iss: "https://heb.cloudflareaccess.com",
            }
          )
      );
      const wrongSignerOutcome = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/mcp", {
              headers: { "Cf-Access-Jwt-Assertion": wrongSignerJwt },
              method: "POST",
            }),
            config,
            { fetchJwks, jwksCache, nowEpochSeconds: fixedTestEpochSeconds }
          )
      );
      assert.equal(wrongSignerOutcome.authenticated, false);

      const sigStart = validJwt.lastIndexOf(".") + 1;
      const sigFirstChar = validJwt.at(sigStart) ?? "A";
      const mutatedSigFirstChar = sigFirstChar === "A" ? "B" : "A";
      const tamperedJwt = `${validJwt.slice(0, sigStart)}${mutatedSigFirstChar}${validJwt.slice(sigStart + 1)}`;
      const tamperedOutcome = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/mcp", {
              headers: { "Cf-Access-Jwt-Assertion": tamperedJwt },
              method: "POST",
            }),
            config,
            { fetchJwks, jwksCache, nowEpochSeconds: fixedTestEpochSeconds }
          )
      );
      assert.equal(tamperedOutcome.authenticated, false);

      const algNoneJwt = `${encodeBase64Url(encoder.encode(JSON.stringify({ alg: "none", kid: "key-1" })))}.${encodeBase64Url(
        encoder.encode(
          JSON.stringify({
            aud: "aud-nestor-1",
            exp: 1_700_003_600,
            iss: "https://heb.cloudflareaccess.com",
          })
        )
      )}.signature`;
      const algNoneOutcome = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/mcp", {
              headers: { "Cf-Access-Jwt-Assertion": algNoneJwt },
              method: "POST",
            }),
            config,
            { fetchJwks, jwksCache, nowEpochSeconds: fixedTestEpochSeconds }
          )
      );
      assert.equal(algNoneOutcome.authenticated, false);

      const expiredJwt = yield* Effect.promise(
        async () =>
          await signTestAccessJwt(
            keyPair.privateKey,
            { alg: "RS256", kid: "key-1" },
            {
              aud: "aud-nestor-1",
              exp: 1_699_999_999,
              iss: "https://heb.cloudflareaccess.com",
            }
          )
      );
      const expiredOutcome = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/mcp", {
              headers: { "Cf-Access-Jwt-Assertion": expiredJwt },
              method: "POST",
            }),
            config,
            { fetchJwks, jwksCache, nowEpochSeconds: fixedTestEpochSeconds }
          )
      );
      assert.equal(expiredOutcome.authenticated, false);
    })
);

testEffect(
  "authenticates valid derived session cookies from /auth/login and clears on /auth/logout",
  () =>
    Effect.gen(function* () {
      const config: WorkerAuthConfig = { bearerToken: "secret-browser-token" };

      const badLogin = yield* Effect.promise(
        async () =>
          await handleAuthLoginRequest(
            new Request("https://nestor.example.com/auth/login", {
              body: "token=wrong-token",
              headers: {
                Accept: "text/html",
                "Content-Type": "application/x-www-form-urlencoded",
              },
              method: "POST",
            }),
            config
          )
      );
      assert.equal(badLogin.status, 401);
      assert.equal(badLogin.headers.get("Set-Cookie"), null);
      assert.equal(
        (yield* Effect.promise(async () => await badLogin.text())).includes(
          "Invalid token."
        ),
        true
      );

      const goodLogin = yield* Effect.promise(
        async () =>
          await handleAuthLoginRequest(
            new Request("https://nestor.example.com/auth/login", {
              body: "token=secret-browser-token",
              headers: {
                Accept: "text/html",
                "Content-Type": "application/x-www-form-urlencoded",
              },
              method: "POST",
            }),
            config
          )
      );
      assert.equal(goodLogin.status, 303);
      assert.equal(goodLogin.headers.get("Location"), "/");
      const setCookie = goodLogin.headers.get("Set-Cookie") ?? "";
      assert.equal(setCookie.startsWith(`${SESSION_COOKIE_NAME}=`), true);
      assert.equal(setCookie.includes("HttpOnly"), true);
      assert.equal(setCookie.includes("SameSite=Lax"), true);
      assert.equal(setCookie.includes("Secure"), true);
      assert.equal(setCookie.includes("secret-browser-token"), false);

      const cookiePair = setCookie.split(";")[0] ?? "";
      const cookieAuth = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/rpc", {
              headers: { Cookie: cookiePair },
              method: "POST",
            }),
            config
          )
      );
      assert.deepEqual(cookieAuth, {
        authenticated: true,
        method: "session-cookie",
        subject: "bearer-session",
      });

      const forgedCookie = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/rpc", {
              headers: { Cookie: `${SESSION_COOKIE_NAME}=deadbeef` },
              method: "POST",
            }),
            config
          )
      );
      assert.equal(forgedCookie.authenticated, false);

      const jsonLogin = yield* Effect.promise(
        async () =>
          await handleAuthLoginRequest(
            new Request("http://localhost:1337/auth/login", {
              body: JSON.stringify({ token: "secret-browser-token" }),
              headers: { "Content-Type": "application/json" },
              method: "POST",
            }),
            config
          )
      );
      assert.equal(jsonLogin.status, 200);
      assert.equal(
        (jsonLogin.headers.get("Set-Cookie") ?? "").includes("Secure"),
        false
      );

      const logout = handleAuthLogoutRequest(
        new Request("https://nestor.example.com/auth/logout", {
          headers: { Accept: "text/html" },
          method: "POST",
        })
      );
      assert.equal(logout.status, 303);
      assert.equal(
        (logout.headers.get("Set-Cookie") ?? "").includes("Max-Age=0"),
        true
      );

      const oversizedLogin = yield* Effect.promise(
        async () =>
          await handleAuthLoginRequest(
            new Request("https://nestor.example.com/auth/login", {
              body: `token=${"a".repeat(5000)}`,
              headers: {
                "Content-Type": "application/x-www-form-urlencoded",
              },
              method: "POST",
            }),
            config
          )
      );
      assert.equal(oversizedLogin.status, 413);

      const crossOriginLogin = yield* Effect.promise(
        async () =>
          await handleAuthLoginRequest(
            new Request("https://nestor.example.com/auth/login", {
              body: "token=secret-browser-token",
              headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                Origin: "https://evil.example.com",
              },
              method: "POST",
            }),
            config
          )
      );
      assert.equal(crossOriginLogin.status, 403);

      const crossOriginLogout = handleAuthLogoutRequest(
        new Request("https://nestor.example.com/auth/logout", {
          headers: { Origin: "https://evil.example.com" },
          method: "POST",
        })
      );
      assert.equal(crossOriginLogout.status, 403);

      const invalidJsonLogin = yield* Effect.promise(
        async () =>
          await handleAuthLoginRequest(
            new Request("https://nestor.example.com/auth/login", {
              body: "{not-json",
              headers: { "Content-Type": "application/json" },
              method: "POST",
            }),
            config
          )
      );
      assert.equal(invalidJsonLogin.status, 401);

      const differentTokenCookie = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/rpc", {
              headers: { Cookie: cookiePair },
              method: "POST",
            }),
            { bearerToken: "rotated-different-token" }
          )
      );
      assert.equal(differentTokenCookie.authenticated, false);

      const unconfiguredCookie = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/rpc", {
              headers: { Cookie: cookiePair },
              method: "POST",
            }),
            {}
          )
      );
      assert.equal(unconfiguredCookie.authenticated, false);

      const getLogout = handleAuthLogoutRequest(
        new Request("https://nestor.example.com/auth/logout", {
          method: "GET",
        })
      );
      assert.equal(getLogout.status, 405);
    })
);

testEffect(
  "allows local loopback dev passthrough only when no auth secrets are configured",
  () =>
    Effect.gen(function* () {
      for (const localUrl of [
        "http://localhost:1337/",
        "http://127.0.0.1:1337/",
        "http://[::1]:1337/",
      ]) {
        const localUnconfigured = yield* Effect.promise(
          async () =>
            await authorizeWorkerRequest(
              new Request(localUrl, { method: "GET" }),
              {}
            )
        );
        assert.deepEqual(localUnconfigured, {
          authenticated: true,
          method: "local-dev",
          subject: "local-dev",
        });
      }

      const remoteHttpUnconfigured = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("http://nestor.example.com/", { method: "GET" }),
            {}
          )
      );
      assert.equal(remoteHttpUnconfigured.authenticated, false);

      for (const localIp of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
        const localProxied = yield* Effect.promise(
          async () =>
            await authorizeWorkerRequest(
              new Request("http://localhost:1337/", {
                headers: { "CF-Connecting-IP": localIp },
                method: "GET",
              }),
              {}
            )
        );
        assert.deepEqual(localProxied, {
          authenticated: true,
          method: "local-dev",
          subject: "local-dev",
        });
      }

      const remoteProxied = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("http://localhost:1337/", {
              headers: { "CF-Connecting-IP": "203.0.113.7" },
              method: "GET",
            }),
            {}
          )
      );
      assert.equal(remoteProxied.authenticated, false);

      const cfEdgeWithLoopbackIp = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("http://localhost:1337/", {
              headers: {
                "CF-Connecting-IP": "127.0.0.1",
                "CF-Ray": "edge-ray-123",
              },
              method: "GET",
            }),
            {}
          )
      );
      assert.equal(cfEdgeWithLoopbackIp.authenticated, false);

      const cfEdgeLoopback = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("http://localhost:1337/", {
              headers: { "CF-Ray": "edge-ray-123" },
              method: "GET",
            }),
            {}
          )
      );
      assert.equal(cfEdgeLoopback.authenticated, false);

      const localConfigured = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("http://localhost:1337/", { method: "GET" }),
            { bearerToken: "local-secret" }
          )
      );
      assert.equal(localConfigured.authenticated, false);

      const httpsLocalUnconfigured = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://localhost:1337/", { method: "GET" }),
            {}
          )
      );
      assert.equal(httpsLocalUnconfigured.authenticated, false);
    })
);

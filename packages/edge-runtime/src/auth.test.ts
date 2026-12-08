import assert from "node:assert/strict";

import { Effect, Schema } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { authorizeWorkerRequest, workerAuthConfigFromEnv } from "./auth.ts";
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
  "verifies RS256 Cloudflare Access JWT headers and cookies and rejects expired or mismatched claims",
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
      const rawJwk = yield* Effect.promise(
        async () => await crypto.subtle.exportKey("jwk", keyPair.publicKey)
      );
      const publicJwk = decodePublicJwk(rawJwk);
      const jwkEntry: JwkKeyEntry = {
        e: publicJwk.e,
        kid: "key-1",
        kty: publicJwk.kty,
        n: publicJwk.n,
      };
      const config: WorkerAuthConfig = {
        accessAudience: "aud-nestor-1",
        accessTeamDomain: "heb.cloudflareaccess.com",
      };
      const fetchJwks = () =>
        Response.json({ keys: [jwkEntry] }, { status: 200 });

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
            { fetchJwks, nowEpochSeconds: fixedTestEpochSeconds }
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
            { fetchJwks, nowEpochSeconds: fixedTestEpochSeconds }
          )
      );
      assert.equal(cookieOutcome.authenticated, true);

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
            { fetchJwks, nowEpochSeconds: fixedTestEpochSeconds }
          )
      );
      assert.equal(expiredOutcome.authenticated, false);

      const wrongAudJwt = yield* Effect.promise(
        async () =>
          await signTestAccessJwt(
            keyPair.privateKey,
            { alg: "RS256", kid: "key-1" },
            {
              aud: "other-app",
              exp: 1_700_003_600,
              iss: "https://heb.cloudflareaccess.com",
            }
          )
      );
      const wrongAudOutcome = yield* Effect.promise(
        async () =>
          await authorizeWorkerRequest(
            new Request("https://nestor.example.com/mcp", {
              headers: { "Cf-Access-Jwt-Assertion": wrongAudJwt },
              method: "POST",
            }),
            config,
            { fetchJwks, nowEpochSeconds: fixedTestEpochSeconds }
          )
      );
      assert.equal(wrongAudOutcome.authenticated, false);
    })
);

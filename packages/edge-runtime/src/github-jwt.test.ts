import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";

import { mintGitHubAppJwt } from "@nestor/acidcat/nestor-github";
import { Effect } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { webCryptoGitHubJwtSignerLayer } from "./github-jwt.ts";

function decodeBase64UrlToBuffer(segment: string): Buffer {
  const normalized = segment.replaceAll("-", "+").replaceAll("_", "/");
  const paddingLength = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(`${normalized}${"=".repeat(paddingLength)}`, "base64");
}

testEffect(
  "webCryptoGitHubJwtSignerLayer signs verifiable RS256 JWTs for PKCS#8 and PKCS#1 PEMs",
  () =>
    Effect.gen(function* () {
      const pkcs8Pair = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { format: "pem", type: "pkcs8" },
        publicKeyEncoding: { format: "pem", type: "spki" },
      });
      const pkcs1Pair = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { format: "pem", type: "pkcs1" },
        publicKeyEncoding: { format: "pem", type: "spki" },
      });

      for (const entry of [
        { appId: "12345", pair: pkcs8Pair },
        { appId: "67890", pair: pkcs1Pair },
      ]) {
        const jwt = yield* mintGitHubAppJwt({
          appId: entry.appId,
          nowMillis: 1_700_000_000_000,
          privateKeyPem: entry.pair.privateKey,
        }).pipe(Effect.provide(webCryptoGitHubJwtSignerLayer));

        const parts = jwt.split(".");
        assert.equal(parts.length, 3);
        const [headerPart, payloadPart, signaturePart] = parts;
        assert.ok(
          headerPart !== undefined &&
            payloadPart !== undefined &&
            signaturePart !== undefined
        );
        const verifier = createVerify("RSA-SHA256");
        verifier.update(`${headerPart}.${payloadPart}`);
        verifier.end();
        assert.equal(
          verifier.verify(
            entry.pair.publicKey,
            decodeBase64UrlToBuffer(signaturePart)
          ),
          true
        );
      }
    })
);

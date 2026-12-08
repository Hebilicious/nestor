import { NestorUpstreamErrorSchema } from "@nestor/acidcat/nestor";
import type { NestorUpstreamError } from "@nestor/acidcat/nestor";
import { GitHubAppJwtSigner } from "@nestor/acidcat/nestor-github";
import { Effect, Layer } from "effect";

const encoder = new TextEncoder();

function toSigningError(cause: unknown): NestorUpstreamError {
  return NestorUpstreamErrorSchema.make({
    message: cause instanceof Error ? cause.message : String(cause),
    service: "github",
    status: 500,
  });
}

async function signPkcs8Rs256(
  pkcs8Der: Uint8Array<ArrayBuffer>,
  signingInput: string
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pkcs8Der,
    { hash: "SHA-256", name: "RSASSA-PKCS1-v1_5" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    encoder.encode(signingInput)
  );
  return new Uint8Array(signature);
}

/** Web Crypto RS256 signer layer compatible with Cloudflare Workers and Node 24+. */
export const webCryptoGitHubJwtSignerLayer: Layer.Layer<GitHubAppJwtSigner> =
  Layer.succeed(
    GitHubAppJwtSigner,
    GitHubAppJwtSigner.of({
      signRs256: (pkcs8Der, signingInput) =>
        Effect.tryPromise({
          catch: toSigningError,
          try: async () => await signPkcs8Rs256(pkcs8Der, signingInput),
        }),
    })
  );

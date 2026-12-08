import { Context, Effect } from "effect";

import type { NestorUpstreamError } from "./contracts.ts";
import { NestorUpstreamErrorSchema } from "./contracts.ts";

const encoder = new TextEncoder();

const PKCS8_HEADER = "BEGIN PRIVATE KEY";
const PKCS8_FOOTER = "END PRIVATE KEY";
const PKCS1_HEADER = "BEGIN RSA PRIVATE KEY";
const PKCS1_FOOTER = "END RSA PRIVATE KEY";

// OID 1.2.840.113549.1.1.1 (rsaEncryption) + NULL
const RSA_ALGORITHM_IDENTIFIER = new Uint8Array([
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
  0x05, 0x00,
]);
const PKCS8_VERSION_ZERO = new Uint8Array([0x02, 0x01, 0x00]);

export interface MintJwtOptions {
  readonly appId: string;
  readonly nowMillis: number;
  readonly privateKeyPem: string;
  readonly ttlSeconds?: number;
}

/** Platform service that signs RS256 payloads from a PKCS#8 RSA private key. */
export class GitHubAppJwtSigner extends Context.Service<
  GitHubAppJwtSigner,
  {
    readonly signRs256: (
      pkcs8Der: Uint8Array<ArrayBuffer>,
      signingInput: string
    ) => Effect.Effect<Uint8Array, NestorUpstreamError>;
  }
>()("nestor/GitHubAppJwtSigner") {}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.codePointAt(i) ?? 0;
  }
  return bytes;
}

function encodeDerLength(length: number): Uint8Array {
  if (length < 0x80) {
    return new Uint8Array([length]);
  }
  if (length < 0x1_00) {
    return new Uint8Array([0x81, length]);
  }
  if (length < 0x1_00_00) {
    return new Uint8Array([
      0x82,
      Math.floor(length / 0x1_00) % 0x1_00,
      length % 0x1_00,
    ]);
  }
  return new Uint8Array([
    0x83,
    Math.floor(length / 0x1_00_00) % 0x1_00,
    Math.floor(length / 0x1_00) % 0x1_00,
    length % 0x1_00,
  ]);
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const part of parts) {
    total += part.byteLength;
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

function wrapPkcs1InPkcs8(pkcs1Der: Uint8Array): Uint8Array<ArrayBuffer> {
  const octetLength = encodeDerLength(pkcs1Der.byteLength);
  const octetString = concatBytes([
    new Uint8Array([0x04]),
    octetLength,
    pkcs1Der,
  ]);
  const innerLength =
    PKCS8_VERSION_ZERO.byteLength +
    RSA_ALGORITHM_IDENTIFIER.byteLength +
    octetString.byteLength;
  return concatBytes([
    new Uint8Array([0x30]),
    encodeDerLength(innerLength),
    PKCS8_VERSION_ZERO,
    RSA_ALGORITHM_IDENTIFIER,
    octetString,
  ]);
}

function extractPemBody(
  pem: string,
  headerLabel: string,
  footerLabel: string
): string | null {
  const startMarker = `-----${headerLabel}-----`;
  const endMarker = `-----${footerLabel}-----`;
  const start = pem.indexOf(startMarker);
  const end = pem.indexOf(endMarker);
  if (start === -1 || end === -1 || end <= start) {
    return null;
  }
  return pem.slice(start + startMarker.length, end).replaceAll(/\s+/gu, "");
}

function toJwtSigningError(cause: unknown): NestorUpstreamError {
  return NestorUpstreamErrorSchema.make({
    message: cause instanceof Error ? cause.message : String(cause),
    service: "github",
    status: 500,
  });
}

/** Parse a PKCS#8 or PKCS#1 RSA private key PEM into PKCS#8 DER bytes for Web Crypto. */
export function pemToPkcs8Der(pem: string): Uint8Array<ArrayBuffer> {
  const pkcs8Body = extractPemBody(pem, PKCS8_HEADER, PKCS8_FOOTER);
  if (pkcs8Body !== null) {
    return decodeBase64(pkcs8Body);
  }
  const pkcs1Body = extractPemBody(pem, PKCS1_HEADER, PKCS1_FOOTER);
  if (pkcs1Body !== null) {
    return wrapPkcs1InPkcs8(decodeBase64(pkcs1Body));
  }
  throw new Error(
    "GitHub App private key must be PEM-encoded PKCS#8 (BEGIN PRIVATE KEY) or PKCS#1 (BEGIN RSA PRIVATE KEY)."
  );
}

/** Mint a GitHub App RS256 JWT valid for up to 10 minutes via GitHubAppJwtSigner. */
export function mintGitHubAppJwt(
  options: MintJwtOptions
): Effect.Effect<string, NestorUpstreamError, GitHubAppJwtSigner> {
  const ttl = Math.min(Math.max(options.ttlSeconds ?? 540, 60), 600);
  const nowSeconds = Math.floor(options.nowMillis / 1000);
  const iat = nowSeconds - 60;
  const exp = nowSeconds + ttl - 60;
  const headerB64 = encodeBase64Url(
    encoder.encode(JSON.stringify({ alg: "RS256", typ: "JWT" }))
  );
  const payloadB64 = encodeBase64Url(
    encoder.encode(
      JSON.stringify({
        exp,
        iat,
        iss: options.appId,
      })
    )
  );
  const signingInput = `${headerB64}.${payloadB64}`;
  return Effect.gen(function* () {
    const signer = yield* GitHubAppJwtSigner;
    const pkcs8Der = yield* Effect.try({
      catch: toJwtSigningError,
      try: () => pemToPkcs8Der(options.privateKeyPem),
    });
    const signature = yield* signer.signRs256(pkcs8Der, signingInput);
    return `${signingInput}.${encodeBase64Url(signature)}`;
  });
}

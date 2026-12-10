import { Predicate, Schema } from "effect";

export interface JwkKeyEntry {
  readonly alg?: string;
  readonly crv?: string;
  readonly e?: string;
  readonly kid?: string;
  readonly kty: string;
  readonly n?: string;
  readonly use?: string;
  readonly x?: string;
  readonly y?: string;
}

export interface WorkerAuthConfig {
  readonly accessAudience?: string;
  readonly accessTeamDomain?: string;
  readonly bearerToken?: string;
}

export interface JwksCache {
  readonly get: (
    issuer: string,
    nowEpochSeconds: number
  ) => readonly JwkKeyEntry[] | null;
  readonly set: (
    issuer: string,
    keys: readonly JwkKeyEntry[],
    nowEpochSeconds: number
  ) => void;
}

export interface AuthOptions {
  readonly fetchJwks?: (url: string) => Response | Promise<Response>;
  readonly jwksCache?: JwksCache;
  readonly nowEpochSeconds?: () => number;
}

export interface AuthSuccess {
  readonly authenticated: true;
  readonly method:
    | "bearer"
    | "cloudflare-access"
    | "local-dev"
    | "session-cookie";
  readonly subject: string;
}

export interface AuthFailure {
  readonly authenticated: false;
  readonly response: Response;
}

export type AuthOutcome = AuthSuccess | AuthFailure;

interface CachedJwksEntry {
  readonly expiresAtSeconds: number;
  readonly keys: readonly JwkKeyEntry[];
}

export function createJwksCache(ttlSeconds = 300): JwksCache {
  const entries = new Map<string, CachedJwksEntry>();
  return {
    get: (issuer, nowEpochSeconds) => {
      const hit = entries.get(issuer);
      if (hit === undefined || hit.expiresAtSeconds <= nowEpochSeconds) {
        entries.delete(issuer);
        return null;
      }
      return hit.keys;
    },
    set: (issuer, keys, nowEpochSeconds) => {
      entries.set(issuer, {
        expiresAtSeconds: nowEpochSeconds + ttlSeconds,
        keys,
      });
    },
  };
}

const JwtHeaderSchema = Schema.Struct({
  alg: Schema.String,
  kid: Schema.String,
});

const JwtPayloadSchema = Schema.Struct({
  aud: Schema.Union([Schema.String, Schema.Array(Schema.String)]),
  email: Schema.optionalKey(Schema.String),
  exp: Schema.Number,
  iss: Schema.String,
  nbf: Schema.optionalKey(Schema.Number),
  sub: Schema.optionalKey(Schema.String),
});

const JwkKeyEntrySchema = Schema.Struct({
  alg: Schema.optionalKey(Schema.String),
  crv: Schema.optionalKey(Schema.String),
  e: Schema.optionalKey(Schema.String),
  kid: Schema.optionalKey(Schema.String),
  kty: Schema.String,
  n: Schema.optionalKey(Schema.String),
  use: Schema.optionalKey(Schema.String),
  x: Schema.optionalKey(Schema.String),
  y: Schema.optionalKey(Schema.String),
});

const JwksResponseSchema = Schema.Struct({
  keys: Schema.Array(JwkKeyEntrySchema),
});

const JsonJwtHeaderSchema = Schema.fromJsonString(JwtHeaderSchema);
const JsonJwtPayloadSchema = Schema.fromJsonString(JwtPayloadSchema);

// BOUNDARY: Decode JWT header JSON string into typed RSA header fields.
const decodeJwtHeader = Schema.decodeUnknownSync(JsonJwtHeaderSchema);
// BOUNDARY: Decode JWT payload JSON string into typed Access claims.
const decodeJwtPayload = Schema.decodeUnknownSync(JsonJwtPayloadSchema);
// BOUNDARY: Decode Cloudflare Access JWKS JSON response.
const decodeJwksResponse = Schema.decodeUnknownSync(JwksResponseSchema);

const BEARER_SCHEME = "bearer";
const ACCESS_HEADER = "Cf-Access-Jwt-Assertion";
const ACCESS_COOKIE = "CF_Authorization";
export const SESSION_COOKIE_NAME = "nestor_session";
export const AUTH_LOGIN_PATH = "/auth/login";
export const AUTH_LOGOUT_PATH = "/auth/logout";
const SESSION_COOKIE_PREFIX = "nestor-session-v1:";
const SESSION_COOKIE_MAX_AGE_SECONDS = 2_592_000;
const LOGIN_BODY_MAX_BYTES = 4096;

export type LoginErrorCode = "invalid-token";

const JsonLoginPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    token: Schema.String,
  })
);

// BOUNDARY: Decode JSON login payload from untrusted HTTP request body.
const decodeJsonLoginPayload = Schema.decodeUnknownSync(JsonLoginPayloadSchema);

const encoder = new TextEncoder();

export function unauthorizedResponse(): Response {
  return new Response("Unauthorized", {
    headers: {
      "Cache-Control": "no-store",
      "WWW-Authenticate": 'Bearer realm="nestor"',
    },
    status: 401,
  });
}

function acceptsHtml(request: Request): boolean {
  const accept = (request.headers.get("Accept") ?? "").toLowerCase();
  return accept.includes("text/html");
}

function isSameOriginPost(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (origin === null) {
    return true;
  }
  try {
    return origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function buildLoginHtml(errorCode: LoginErrorCode | null): string {
  const errorBlock =
    errorCode === "invalid-token"
      ? '<p role="alert" style="color:#f87171;margin:0 0 12px;font-size:14px">Invalid token.</p>'
      : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Nestor Sign In</title></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#09090b;color:#f4f4f5;font-family:system-ui,sans-serif"><form method="POST" action="${AUTH_LOGIN_PATH}" style="width:min(360px,90vw);padding:24px;border:1px solid #27272a;border-radius:12px;background:#18181b"><h1 style="margin:0 0 8px;font-size:18px">Nestor</h1><p style="margin:0 0 16px;color:#a1a1aa;font-size:14px">Enter your bearer token to open the dashboard.</p>${errorBlock}<input type="password" name="token" required autofocus autocomplete="current-password" placeholder="NESTOR_BEARER_TOKEN" style="width:100%;box-sizing:border-box;padding:10px 12px;margin:0 0 12px;border:1px solid #3f3f46;border-radius:8px;background:#09090b;color:#f4f4f5;font-size:14px"><button type="submit" style="width:100%;padding:10px 12px;border:0;border-radius:8px;background:#fafafa;color:#09090b;font-weight:600;cursor:pointer">Sign in</button></form></body></html>`;
}

export function browserUnauthorizedResponse(
  request: Request,
  config: WorkerAuthConfig,
  errorCode: LoginErrorCode | null = null
): Response {
  const hasBearer =
    config.bearerToken !== undefined && config.bearerToken.length > 0;
  if (!hasBearer || !acceptsHtml(request)) {
    return unauthorizedResponse();
  }
  return new Response(buildLoginHtml(errorCode), {
    headers: {
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
      "Content-Type": "text/html; charset=utf-8",
      "Referrer-Policy": "no-referrer",
      "WWW-Authenticate": 'Bearer realm="nestor"',
      "X-Frame-Options": "DENY",
    },
    status: 401,
  });
}

async function deriveSessionCookieValue(bearerToken: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`${SESSION_COOKIE_PREFIX}${bearerToken}`)
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

function buildSessionSetCookieHeader(
  requestUrl: string,
  value: string,
  maxAgeSeconds: number
): string {
  const isHttps = new URL(requestUrl).protocol === "https:";
  const secureFlag = isHttps ? "; Secure" : "";
  return `${SESSION_COOKIE_NAME}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${String(maxAgeSeconds)}${secureFlag}`;
}

type BoundedBodyResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false };

async function readBoundedText(
  request: Request,
  maxBytes: number
): Promise<BoundedBodyResult> {
  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false };
    }
  }
  const stream = request.body;
  if (stream === null) {
    return { ok: true, text: "" };
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let exceeded = false;
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- stream chunks must be read sequentially.
      const next = await reader.read();
      if (next.done) {
        break;
      }
      totalBytes += next.value.byteLength;
      if (totalBytes > maxBytes) {
        exceeded = true;
        break;
      }
      chunks.push(next.value);
    }
    if (exceeded) {
      await reader.cancel();
      return { ok: false };
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return {
      ok: true,
      text: new TextDecoder("utf-8", { fatal: true }).decode(combined),
    };
  } catch {
    return { ok: false };
  }
}

function parseLoginToken(contentType: string, bodyText: string): string | null {
  if (contentType.includes("application/json")) {
    try {
      const parsed = decodeJsonLoginPayload(bodyText);
      const trimmed = parsed.token.trim();
      return trimmed.length > 0 ? trimmed : null;
    } catch {
      return null;
    }
  }
  const params = new URLSearchParams(bodyText);
  const token = params.get("token")?.trim() ?? "";
  return token.length > 0 ? token : null;
}

export async function handleAuthLoginRequest(
  request: Request,
  config: WorkerAuthConfig
): Promise<Response> {
  if (request.method === "GET") {
    return browserUnauthorizedResponse(request, config);
  }
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", {
      headers: { Allow: "GET, POST", "Cache-Control": "no-store" },
      status: 405,
    });
  }
  if (!isSameOriginPost(request)) {
    return new Response("Forbidden", {
      headers: { "Cache-Control": "no-store" },
      status: 403,
    });
  }
  const expectedToken = config.bearerToken;
  if (expectedToken === undefined || expectedToken.length === 0) {
    return unauthorizedResponse();
  }
  const body = await readBoundedText(request, LOGIN_BODY_MAX_BYTES);
  if (!body.ok) {
    return new Response("Payload Too Large", {
      headers: { "Cache-Control": "no-store" },
      status: 413,
    });
  }
  const contentType = (request.headers.get("Content-Type") ?? "").toLowerCase();
  const candidate = parseLoginToken(contentType, body.text);
  if (
    candidate === null ||
    !(await constantTimeEqual(candidate, expectedToken))
  ) {
    return browserUnauthorizedResponse(request, config, "invalid-token");
  }
  const sessionValue = await deriveSessionCookieValue(expectedToken);
  const setCookie = buildSessionSetCookieHeader(
    request.url,
    sessionValue,
    SESSION_COOKIE_MAX_AGE_SECONDS
  );
  if (acceptsHtml(request)) {
    return new Response(null, {
      headers: {
        "Cache-Control": "no-store",
        Location: "/",
        "Set-Cookie": setCookie,
      },
      status: 303,
    });
  }
  return Response.json(
    { ok: true },
    {
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": setCookie,
      },
      status: 200,
    }
  );
}

export function handleAuthLogoutRequest(request: Request): Response {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", {
      headers: { Allow: "POST", "Cache-Control": "no-store" },
      status: 405,
    });
  }
  if (!isSameOriginPost(request)) {
    return new Response("Forbidden", {
      headers: { "Cache-Control": "no-store" },
      status: 403,
    });
  }
  const clearCookie = buildSessionSetCookieHeader(request.url, "", 0);
  if (acceptsHtml(request)) {
    return new Response(null, {
      headers: {
        "Cache-Control": "no-store",
        Location: "/",
        "Set-Cookie": clearCookie,
      },
      status: 303,
    });
  }
  return Response.json(
    { ok: true },
    {
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": clearCookie,
      },
      status: 200,
    }
  );
}

interface MutableWorkerAuthConfig {
  accessAudience?: string;
  accessTeamDomain?: string;
  bearerToken?: string;
}

// BOUNDARY: Extract optional string secrets from untyped Worker env bindings.
export function workerAuthConfigFromEnv(env: unknown): WorkerAuthConfig {
  const result: MutableWorkerAuthConfig = {};
  if (
    Predicate.hasProperty(env, "NESTOR_BEARER_TOKEN") &&
    Predicate.isString(env.NESTOR_BEARER_TOKEN)
  ) {
    result.bearerToken = env.NESTOR_BEARER_TOKEN;
  }
  if (
    Predicate.hasProperty(env, "NESTOR_ACCESS_AUD") &&
    Predicate.isString(env.NESTOR_ACCESS_AUD)
  ) {
    result.accessAudience = env.NESTOR_ACCESS_AUD;
  }
  if (
    Predicate.hasProperty(env, "NESTOR_ACCESS_TEAM_DOMAIN") &&
    Predicate.isString(env.NESTOR_ACCESS_TEAM_DOMAIN)
  ) {
    result.accessTeamDomain = env.NESTOR_ACCESS_TEAM_DOMAIN;
  }
  return result;
}

function extractBearerToken(authorization: string | null): string | null {
  if (authorization === null) {
    return null;
  }
  const spaceIndex = authorization.indexOf(" ");
  if (spaceIndex <= 0) {
    return null;
  }
  const scheme = authorization.slice(0, spaceIndex).toLowerCase();
  if (scheme !== BEARER_SCHEME) {
    return null;
  }
  const token = authorization.slice(spaceIndex + 1).trim();
  return token.length > 0 ? token : null;
}

async function constantTimeEqual(
  candidate: string,
  expected: string
): Promise<boolean> {
  const [leftDigest, rightDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(candidate)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(leftDigest);
  const right = new Uint8Array(rightDigest);
  let mismatches = candidate.length === expected.length ? 0 : 1;
  for (const [index, leftByte] of left.entries()) {
    mismatches += leftByte === right[index] ? 0 : 1;
  }
  return mismatches === 0;
}

function decodeBase64UrlBytes(segment: string): Uint8Array<ArrayBuffer> {
  const normalized = segment.replaceAll("-", "+").replaceAll("_", "/");
  const paddingLength = (4 - (normalized.length % 4)) % 4;
  const padded = `${normalized}${"=".repeat(paddingLength)}`;
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    bytes[i] = raw.codePointAt(i) ?? 0;
  }
  return bytes;
}

function decodeBase64UrlText(segment: string): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(
    decodeBase64UrlBytes(segment)
  );
}

function extractCookieValue(
  request: Request,
  cookieName: string
): string | null {
  const cookieHeader = request.headers.get("Cookie");
  if (cookieHeader === null) {
    return null;
  }
  const prefix = `${cookieName}=`;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length).trim();
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

function extractAccessJwt(request: Request): string | null {
  const headerToken = request.headers.get(ACCESS_HEADER);
  if (headerToken !== null && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  return extractCookieValue(request, ACCESS_COOKIE);
}

const LOOPBACK_CLIENT_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function isLoopbackClientIp(raw: string): boolean {
  return LOOPBACK_CLIENT_IPS.has(raw.trim().toLowerCase());
}

function isLocalLoopbackHttpRequest(request: Request): boolean {
  if (request.headers.has("CF-Ray")) {
    return false;
  }
  const connectingIp = request.headers.get("CF-Connecting-IP");
  if (connectingIp !== null && !isLoopbackClientIp(connectingIp)) {
    return false;
  }
  try {
    const parsed = new URL(request.url);
    if (parsed.protocol !== "http:") {
      return false;
    }
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

function hasAnyConfiguredAuth(config: WorkerAuthConfig): boolean {
  return (
    (config.bearerToken !== undefined && config.bearerToken.length > 0) ||
    (config.accessAudience !== undefined && config.accessAudience.length > 0) ||
    (config.accessTeamDomain !== undefined &&
      config.accessTeamDomain.length > 0)
  );
}

function normalizeIssuerUrl(teamDomain: string): string {
  const trimmed = teamDomain.trim().replace(/\/+$/u, "");
  if (trimmed.startsWith("https://")) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

function audienceMatches(
  claim: string | readonly string[],
  expected: string
): boolean {
  if (Array.isArray(claim)) {
    return claim.includes(expected);
  }
  return claim === expected;
}

interface ParsedAccessToken {
  readonly kid: string;
  readonly signingInput: string;
  readonly signatureBytes: Uint8Array<ArrayBuffer>;
  readonly subject: string;
}

function parseAndValidateAccessClaims(
  token: string,
  expectedIssuer: string,
  expectedAudience: string,
  nowSeconds: number
): ParsedAccessToken | null {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }
  const [headerPart, payloadPart, signaturePart] = parts;
  if (
    headerPart === undefined ||
    payloadPart === undefined ||
    signaturePart === undefined
  ) {
    return null;
  }
  const header = decodeJwtHeader(decodeBase64UrlText(headerPart));
  if (header.alg !== "RS256") {
    return null;
  }
  const payload = decodeJwtPayload(decodeBase64UrlText(payloadPart));
  if (
    payload.iss !== expectedIssuer ||
    !audienceMatches(payload.aud, expectedAudience)
  ) {
    return null;
  }
  if (payload.exp <= nowSeconds) {
    return null;
  }
  if (payload.nbf !== undefined && payload.nbf > nowSeconds) {
    return null;
  }
  return {
    kid: header.kid,
    signatureBytes: decodeBase64UrlBytes(signaturePart),
    signingInput: `${headerPart}.${payloadPart}`,
    subject: payload.email ?? payload.sub ?? "cloudflare-access",
  };
}

function buildRsaPublicJwk(entry: JwkKeyEntry): JsonWebKey {
  const jwk: JsonWebKey = { kty: entry.kty };
  if (entry.e !== undefined) {
    jwk.e = entry.e;
  }
  if (entry.n !== undefined) {
    jwk.n = entry.n;
  }
  return jwk;
}

function findRsaKey(
  keys: readonly JwkKeyEntry[],
  kid: string
): JwkKeyEntry | undefined {
  return keys.find((entry) => entry.kid === kid && entry.kty === "RSA");
}

async function resolveSigningKey(
  kid: string,
  expectedIssuer: string,
  nowSeconds: number,
  options: AuthOptions
): Promise<JwkKeyEntry | null> {
  const cached = options.jwksCache?.get(expectedIssuer, nowSeconds) ?? null;
  if (cached !== null) {
    const hit = findRsaKey(cached, kid);
    if (hit !== undefined) {
      return hit;
    }
  }
  const fetcher = options.fetchJwks ?? fetch;
  const jwksResponse = await fetcher(`${expectedIssuer}/cdn-cgi/access/certs`);
  if (!jwksResponse.ok) {
    return null;
  }
  // BOUNDARY: Parse remote JWKS JSON via Schema before reading key entries.
  const jwksJson: unknown = await jwksResponse.json();
  const jwks = decodeJwksResponse(jwksJson);
  options.jwksCache?.set(expectedIssuer, jwks.keys, nowSeconds);
  return findRsaKey(jwks.keys, kid) ?? null;
}

async function verifyAccessSignature(
  parsed: ParsedAccessToken,
  expectedIssuer: string,
  nowSeconds: number,
  options: AuthOptions
): Promise<boolean> {
  const matchingKey = await resolveSigningKey(
    parsed.kid,
    expectedIssuer,
    nowSeconds,
    options
  );
  if (matchingKey === null) {
    return false;
  }
  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    buildRsaPublicJwk(matchingKey),
    { hash: "SHA-256", name: "RSASSA-PKCS1-v1_5" },
    false,
    ["verify"]
  );
  return await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    parsed.signatureBytes,
    encoder.encode(parsed.signingInput)
  );
}

async function verifyCloudflareAccessJwt(
  token: string,
  config: WorkerAuthConfig,
  options: AuthOptions
): Promise<AuthSuccess | null> {
  if (
    config.accessAudience === undefined ||
    config.accessAudience.length === 0 ||
    config.accessTeamDomain === undefined ||
    config.accessTeamDomain.length === 0
  ) {
    return null;
  }
  const expectedIssuer = normalizeIssuerUrl(config.accessTeamDomain);
  const nowSeconds =
    options.nowEpochSeconds?.() ?? Math.floor(Date.now() / 1000);
  try {
    const parsed = parseAndValidateAccessClaims(
      token,
      expectedIssuer,
      config.accessAudience,
      nowSeconds
    );
    if (parsed === null) {
      return null;
    }
    const verified = await verifyAccessSignature(
      parsed,
      expectedIssuer,
      nowSeconds,
      options
    );
    if (!verified) {
      return null;
    }
    return {
      authenticated: true,
      method: "cloudflare-access",
      subject: parsed.subject,
    };
  } catch {
    return null;
  }
}

export async function authorizeWorkerRequest(
  request: Request,
  config: WorkerAuthConfig,
  options: AuthOptions = {}
): Promise<AuthOutcome> {
  const expectedBearer = config.bearerToken;
  const bearerCandidate = extractBearerToken(
    request.headers.get("Authorization")
  );
  if (
    bearerCandidate !== null &&
    expectedBearer !== undefined &&
    expectedBearer.length > 0 &&
    (await constantTimeEqual(bearerCandidate, expectedBearer))
  ) {
    return {
      authenticated: true,
      method: "bearer",
      subject: "bearer-token",
    };
  }
  const sessionCookie = extractCookieValue(request, SESSION_COOKIE_NAME);
  if (
    sessionCookie !== null &&
    expectedBearer !== undefined &&
    expectedBearer.length > 0
  ) {
    const expectedSession = await deriveSessionCookieValue(expectedBearer);
    if (await constantTimeEqual(sessionCookie, expectedSession)) {
      return {
        authenticated: true,
        method: "session-cookie",
        subject: "bearer-session",
      };
    }
  }
  const accessJwt = extractAccessJwt(request);
  if (accessJwt !== null) {
    const verified = await verifyCloudflareAccessJwt(
      accessJwt,
      config,
      options
    );
    if (verified !== null) {
      return verified;
    }
  }
  if (!hasAnyConfiguredAuth(config) && isLocalLoopbackHttpRequest(request)) {
    return {
      authenticated: true,
      method: "local-dev",
      subject: "local-dev",
    };
  }
  return {
    authenticated: false,
    response: unauthorizedResponse(),
  };
}

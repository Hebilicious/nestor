import type { Handles } from "@acid-cat/core-effect";
import type { Result } from "@acid-cat/spec-ts";
import { RpcTarget, newHttpBatchRpcResponse } from "capnweb";

import { NESTOR_RPC_LIMITS } from "./api.ts";
import type { NestorApi } from "./api.ts";

export type RpcHandles = ReadonlyMap<string, Handles.Handle>;

class NestorRpcTarget extends RpcTarget implements NestorApi {
  readonly #handles: RpcHandles;

  constructor(handles: RpcHandles) {
    super();
    this.#handles = handles;
  }

  // BOUNDARY: Caller input is untyped until AcidCat decodes it with the capability's input schema.
  async inventoryList(input: unknown): Promise<Result<unknown, unknown>> {
    return await this.#invoke("nestor.inventory.list", input);
  }

  // BOUNDARY: Caller input is untyped until AcidCat decodes it with the capability's input schema.
  async metricsOverview(input: unknown): Promise<Result<unknown, unknown>> {
    return await this.#invoke("nestor.metrics.overview", input);
  }

  // BOUNDARY: Caller input is untyped until AcidCat decodes it with the capability's input schema.
  async complianceAudit(input: unknown): Promise<Result<unknown, unknown>> {
    return await this.#invoke("nestor.compliance.audit", input);
  }

  // BOUNDARY: Caller input is untyped until AcidCat decodes it with the capability's input schema.
  async digestGet(input: unknown): Promise<Result<unknown, unknown>> {
    return await this.#invoke("nestor.digest.get", input);
  }

  // BOUNDARY: Caller input is untyped until AcidCat decodes it with the capability's input schema.
  async configGet(input: unknown): Promise<Result<unknown, unknown>> {
    return await this.#invoke("nestor.config.get", input);
  }

  // BOUNDARY: Caller input is untyped until AcidCat decodes it with the capability's input schema.
  async digestAck(input: unknown): Promise<Result<unknown, unknown>> {
    return await this.#invoke("nestor.digest.ack", input);
  }

  capabilities(): readonly string[] {
    return [...this.#handles.values()]
      .filter((handle) => handle.availability.getSnapshot().available)
      .map((handle) => handle.id);
  }

  // BOUNDARY: Caller input is untyped until AcidCat decodes it with the capability's input schema.
  async #invoke(id: string, input: unknown): Promise<Result<unknown, unknown>> {
    const handle = this.#handles.get(id);
    if (handle === undefined) {
      throw new Error(`Unknown capability: ${id}`);
    }
    return await handle.invokeExternal(input);
  }
}

export async function nestorRpcResponse(
  request: Request,
  expectedOrigin: string,
  handles: RpcHandles
): Promise<Response> {
  const rejection = rpcRequestRejection(request, expectedOrigin);
  if (rejection !== null) {
    return rejection;
  }
  const bounded = await boundedRpcRequest(request);
  if (bounded instanceof Response) {
    return bounded;
  }
  return await newHttpBatchRpcResponse(bounded, new NestorRpcTarget(handles), {
    limits: NESTOR_RPC_LIMITS,
    onSendError: () => new Error("RPC request failed"),
  });
}

function supportsRpcContentType(value: string | null): boolean {
  if (value === null) {
    return false;
  }
  const [mediaType, ...parameters] = value
    .split(";")
    .map((part) => part.trim().toLowerCase());
  if (mediaType !== "text/plain" || parameters.length > 1) {
    return false;
  }
  return parameters.length === 0 || parameters[0] === "charset=utf-8";
}

export function rpcRequestRejection(
  request: Request,
  expectedOrigin: string
): Response | null {
  if (request.method !== "POST") {
    return new Response("Method not allowed", {
      headers: { Allow: "POST" },
      status: 405,
    });
  }
  if (request.headers.has("Upgrade")) {
    return new Response("Upgrade not supported", { status: 426 });
  }
  if (request.headers.get("Origin") !== expectedOrigin) {
    return new Response("Forbidden", { status: 403 });
  }
  if (!supportsRpcContentType(request.headers.get("Content-Type"))) {
    return new Response("Unsupported media type", { status: 415 });
  }
  return null;
}

type BoundedBody =
  | { readonly text: string }
  | { readonly rejection: "too-large" | "invalid-utf8" };

async function readBoundedText(
  request: Request,
  maxBytes: number
): Promise<BoundedBody> {
  if (request.body === null) {
    return { text: "" };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let exceeded = false;
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- stream chunks must be read sequentially.
      const next = await reader.read();
      if (next.done) {
        break;
      }
      total += next.value.byteLength;
      if (total > maxBytes) {
        exceeded = true;
        break;
      }
      chunks.push(next.value);
    }
    if (exceeded) {
      await reader.cancel();
      return { rejection: "too-large" };
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(merged) };
  } catch {
    return { rejection: "invalid-utf8" };
  }
}

// BOUNDARY: Request body bytes are untrusted until bounded and decoded as UTF-8.
async function boundedRpcRequest(
  request: Request
): Promise<Request | Response> {
  const declared = request.headers.get("Content-Length");
  if (
    declared !== null &&
    Number(declared) > NESTOR_RPC_LIMITS.maxMessageSize
  ) {
    return new Response("Request too large", { status: 413 });
  }
  const body = await readBoundedText(request, NESTOR_RPC_LIMITS.maxMessageSize);
  if ("rejection" in body) {
    return body.rejection === "too-large"
      ? new Response("Request too large", { status: 413 })
      : new Response("The request body is not UTF-8", { status: 400 });
  }
  return new Request(request.url, {
    body: body.text,
    headers: request.headers,
    method: "POST",
  });
}

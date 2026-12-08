import type { AcidCatServices } from "@nestor/acidcat";
import { WORKER_MCP_IDENTITY, edgeMcpResponse } from "@nestor/edge-runtime";
import { Schema } from "effect";

import { decode } from "./sessions.ts";

export const ORIGIN = "https://nestor.example.test";

export type McpEndpoint = (request: Request) => Promise<Response>;

const PROTOCOL_VERSION = "2026-07-28";
const REQUEST_METADATA = {
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
};

export const WireMessageSchema = Schema.Struct({
  error: Schema.optionalKey(
    Schema.Struct({ code: Schema.Number, message: Schema.String })
  ),
  id: Schema.optionalKey(
    Schema.Union([Schema.String, Schema.Number, Schema.Null])
  ),
  jsonrpc: Schema.Literal("2.0"),
  result: Schema.optionalKey(Schema.Json),
});
const ToolsResultSchema = Schema.Struct({
  tools: Schema.Array(Schema.Struct({ name: Schema.String })),
});
export const CallToolResultSchema = Schema.Struct({
  content: Schema.Array(
    Schema.Struct({ text: Schema.String, type: Schema.Literal("text") })
  ),
  isError: Schema.optionalKey(Schema.Boolean),
  structuredContent: Schema.optionalKey(Schema.Json),
});

export async function mcpRequest(
  endpoint: McpEndpoint,
  method: "server/discover" | "tools/list" | "tools/call",
  params: Readonly<Record<string, typeof Schema.Json.Type>>,
  name?: string
): Promise<typeof WireMessageSchema.Type> {
  const headers = new Headers({
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    "mcp-method": method,
    "mcp-protocol-version": PROTOCOL_VERSION,
  });
  if (name !== undefined) {
    headers.set("mcp-name", name);
  }
  const response = await endpoint(
    new Request(`${ORIGIN}/mcp`, {
      body: JSON.stringify({
        id: 1,
        jsonrpc: "2.0",
        method,
        params: { ...params, _meta: REQUEST_METADATA },
      }),
      headers,
      method: "POST",
    })
  );
  if (response.status !== 200) {
    throw new Error(`The endpoint answered ${String(response.status)}`);
  }
  const body: unknown = await response.json();
  return decode(WireMessageSchema, body);
}

export async function listedTools(
  endpoint: McpEndpoint
): Promise<readonly string[]> {
  const message = await mcpRequest(endpoint, "tools/list", {});
  if (message.error !== undefined) {
    throw new Error(message.error.message);
  }
  return decode(ToolsResultSchema, message.result)
    .tools.map((tool) => tool.name)
    .toSorted((left, right) => left.localeCompare(right));
}

export function workerMcpEndpoint(services?: AcidCatServices): McpEndpoint {
  const options =
    services === undefined
      ? { identity: WORKER_MCP_IDENTITY, origin: ORIGIN }
      : { identity: WORKER_MCP_IDENTITY, origin: ORIGIN, services };
  return async (request) => await edgeMcpResponse(request, options);
}

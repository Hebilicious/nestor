import type { AcidCatServices } from "@nestor/acidcat";
import {
  ComplianceAuditOutputSchema,
  ConfigGetOutputSchema,
  ConfigSetOutputSchema,
  DigestAckOutputSchema,
  DigestGetOutputSchema,
  InventoryListOutputSchema,
  InventorySyncOutputSchema,
  JobsApproveOutputSchema,
  JobsClaimOutputSchema,
  JobsReportOutputSchema,
  MetricsCollectOutputSchema,
  MetricsOverviewOutputSchema,
  NestorControlPlane,
  NestorInvariantErrorSchema,
  NestorNotFoundErrorSchema,
  NestorStorageErrorSchema,
  NestorUpstreamErrorSchema,
  NestorValidationErrorSchema,
  PolicySetOutputSchema,
  SweepRunOutputSchema,
} from "@nestor/acidcat/nestor";
import type {
  ComplianceAuditInput,
  ConfigGetInput,
  ConfigSetInput,
  DigestAckInput,
  DigestGetInput,
  InventoryListInput,
  InventorySyncInput,
  JobsApproveInput,
  JobsClaimInput,
  JobsReportInput,
  MetricsCollectInput,
  MetricsOverviewInput,
  NestorError,
  PolicySetInput,
  SweepRunInput,
} from "@nestor/acidcat/nestor";
import { Effect, Layer, Option, Predicate, Schema } from "effect";

type McpToolInput =
  | ComplianceAuditInput
  | ConfigGetInput
  | ConfigSetInput
  | DigestAckInput
  | DigestGetInput
  | InventoryListInput
  | InventorySyncInput
  | JobsApproveInput
  | JobsClaimInput
  | JobsReportInput
  | MetricsCollectInput
  | MetricsOverviewInput
  | PolicySetInput
  | SweepRunInput;

const MCP_PROTOCOL_VERSION = "2026-07-28";

export interface RemoteMcpConfig {
  readonly bearerToken: string;
  readonly endpoint: string;
}

export interface RemoteMcpClientOptions extends RemoteMcpConfig {
  readonly fetch?: typeof globalThis.fetch;
}

export function mcpEndpointUrl(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/u, "");
  return trimmed.endsWith("/mcp") ? trimmed : `${trimmed}/mcp`;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Enforce HTTPS for remote MCP endpoints; allow plaintext HTTP only for local loopback dev/test.
 */
export function isAllowedMcpEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol === "https:") {
      return parsed.hostname.length > 0;
    }
    if (parsed.protocol === "http:") {
      return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
    }
    return false;
  } catch {
    return false;
  }
}

/** Require an HTTP or HTTPS loopback host for local T3 daemon endpoints read from disk. */
export function isLoopbackMcpEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function remoteMcpConfigFromEnv(
  env: Record<string, string | undefined>
): RemoteMcpConfig | null {
  const endpoint = env.NESTOR_URL?.trim();
  const bearerToken = env.NESTOR_BEARER_TOKEN?.trim();
  if (
    endpoint === undefined ||
    endpoint.length === 0 ||
    bearerToken === undefined ||
    bearerToken.length === 0
  ) {
    return null;
  }
  const normalized = mcpEndpointUrl(endpoint);
  if (!isAllowedMcpEndpoint(normalized)) {
    return null;
  }
  return {
    bearerToken,
    endpoint: normalized,
  };
}

const McpTextContentSchema = Schema.Struct({
  text: Schema.optionalKey(Schema.String),
  type: Schema.String,
});

export const McpCallResultSchema = Schema.Struct({
  content: Schema.optionalKey(Schema.Array(McpTextContentSchema)),
  isError: Schema.optionalKey(Schema.Boolean),
  structuredContent: Schema.optionalKey(Schema.Json),
});

const JsonRpcEnvelopeSchema = Schema.Struct({
  error: Schema.optionalKey(
    Schema.Struct({
      code: Schema.Int,
      message: Schema.String,
    })
  ),
  result: Schema.optionalKey(McpCallResultSchema),
});

type JsonRpcEnvelope = typeof JsonRpcEnvelopeSchema.Type;
const JsonRpcEnvelopeFromStringSchema = Schema.fromJsonString(
  JsonRpcEnvelopeSchema
);

// BOUNDARY: Untrusted MCP HTTP JSON-RPC response text decoded via Effect Schema.
const decodeJsonRpcEnvelopeText = Schema.decodeUnknownEffect(
  JsonRpcEnvelopeFromStringSchema
);

const KnownNestorErrorSchema = Schema.Union([
  NestorStorageErrorSchema,
  NestorValidationErrorSchema,
  NestorNotFoundErrorSchema,
  NestorUpstreamErrorSchema,
  NestorInvariantErrorSchema,
]);

// BOUNDARY: Untrusted structured error payload decoded from MCP tool error content.
const decodeKnownNestorError = Schema.decodeUnknownOption(
  KnownNestorErrorSchema
);
const decodeKnownNestorErrorText = Schema.decodeUnknownOption(
  Schema.fromJsonString(KnownNestorErrorSchema)
);

// Note: assumes synchronous single-response SSE payloads produced by AcidCat MCP endpoints.
function extractSseDataLine(bodyText: string): string {
  const lines = bodyText.split(/\r?\n/u);
  let lastData = "";
  for (const line of lines) {
    if (line.startsWith("data:")) {
      const payload = line.slice(5).trim();
      if (payload.length > 0 && payload !== "[DONE]") {
        lastData = payload;
      }
    }
  }
  return lastData;
}

export async function readMcpResponseText(response: Response): Promise<string> {
  const contentType = (
    response.headers.get("Content-Type") ?? ""
  ).toLowerCase();
  const bodyText = await response.text();
  return contentType.includes("text/event-stream")
    ? extractSseDataLine(bodyText)
    : bodyText;
}

export function firstTextContent(
  content: readonly { readonly text?: string | undefined }[] | undefined
): string | null {
  const firstText = content?.[0]?.text;
  return firstText !== undefined && firstText.length > 0 ? firstText : null;
}

function resolveToolError(
  structured: Schema.Json | undefined,
  textPayload: string | null
): NestorError {
  if (structured !== undefined) {
    const fromStructured = decodeKnownNestorError(structured);
    if (Option.isSome(fromStructured)) {
      return fromStructured.value;
    }
  }
  if (textPayload !== null) {
    const fromText = decodeKnownNestorErrorText(textPayload);
    if (Option.isSome(fromText)) {
      return fromText.value;
    }
    return NestorStorageErrorSchema.make({ reason: textPayload });
  }
  return NestorStorageErrorSchema.make({
    reason: "MCP tool execution failed.",
  });
}

function decodeEnvelopeSuccess<Value>(
  envelope: JsonRpcEnvelope,
  toolName: string,
  outputSchema: Schema.Top & Schema.Codec<Value>
): Effect.Effect<Value, NestorError> {
  if (envelope.error !== undefined) {
    return Effect.fail(
      NestorStorageErrorSchema.make({
        reason: `MCP JSON-RPC error (${toolName}): ${envelope.error.message}`,
      })
    );
  }
  const { result } = envelope;
  if (result === undefined) {
    return Effect.fail(
      NestorStorageErrorSchema.make({
        reason: `MCP response missing result for ${toolName}.`,
      })
    );
  }
  const textPayload = firstTextContent(result.content);
  if (result.isError === true) {
    return Effect.fail(resolveToolError(result.structuredContent, textPayload));
  }
  if (result.structuredContent !== undefined) {
    // BOUNDARY: Untrusted MCP structuredContent decoded into domain schema.
    return Schema.decodeUnknownEffect(outputSchema)(
      result.structuredContent
    ).pipe(
      Effect.mapError((cause) =>
        NestorStorageErrorSchema.make({
          reason: `Invalid ${toolName} output: ${String(cause)}`,
        })
      )
    );
  }
  if (textPayload !== null) {
    // BOUNDARY: Untrusted MCP text JSON payload decoded into domain schema.
    return Schema.decodeUnknownEffect(Schema.fromJsonString(outputSchema))(
      textPayload
    ).pipe(
      Effect.mapError((cause) =>
        NestorStorageErrorSchema.make({
          reason: `Invalid ${toolName} text output: ${String(cause)}`,
        })
      )
    );
  }
  return Effect.fail(
    NestorStorageErrorSchema.make({
      reason: `MCP response carried no output for ${toolName}.`,
    })
  );
}

interface McpHttpRawResponse {
  readonly bodyText: string;
  readonly httpStatus: number;
}

function invokeMcpTool<Value>(
  options: RemoteMcpClientOptions,
  toolName: string,
  input: McpToolInput,
  outputSchema: Schema.Top & Schema.Codec<Value>
): Effect.Effect<Value, NestorError> {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const endpoint = mcpEndpointUrl(options.endpoint);
  if (!isAllowedMcpEndpoint(endpoint)) {
    return Effect.fail(
      NestorStorageErrorSchema.make({
        reason: `Refusing insecure non-HTTPS MCP endpoint for ${toolName}.`,
      })
    );
  }

  return Effect.tryPromise({
    catch: (cause) =>
      NestorStorageErrorSchema.make({
        reason: `MCP transport error (${toolName}): ${cause instanceof Error ? cause.message : String(cause)}`,
      }),
    try: async (): Promise<McpHttpRawResponse> => {
      const response = await fetchFn(endpoint, {
        body: JSON.stringify({
          id: 1,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            _meta: {
              "io.modelcontextprotocol/clientCapabilities": {},
              "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL_VERSION,
            },
            arguments: input,
            name: toolName,
          },
        }),
        headers: {
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${options.bearerToken}`,
          "Content-Type": "application/json",
          "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
          "Mcp-Method": "tools/call",
          "Mcp-Name": toolName,
        },
        method: "POST",
      });
      if (!response.ok) {
        return { bodyText: "", httpStatus: response.status };
      }
      const bodyText = await readMcpResponseText(response);
      return { bodyText, httpStatus: response.status };
    },
  }).pipe(
    Effect.flatMap(({ bodyText, httpStatus }) => {
      if (httpStatus < 200 || httpStatus >= 300) {
        return Effect.fail(
          NestorStorageErrorSchema.make({
            reason: `MCP endpoint returned HTTP ${String(httpStatus)} for ${toolName}.`,
          })
        );
      }
      return decodeJsonRpcEnvelopeText(bodyText).pipe(
        Effect.mapError((cause) =>
          NestorStorageErrorSchema.make({
            reason: `Invalid MCP response envelope (${toolName}): ${String(cause)}`,
          })
        )
      );
    }),
    Effect.flatMap((envelope) =>
      decodeEnvelopeSuccess(envelope, toolName, outputSchema)
    )
  );
}

function storageOnlyError(
  failure: NestorError
): typeof NestorStorageErrorSchema.Type {
  if (Predicate.isTagged(failure, "NestorStorageError")) {
    return failure;
  }
  if (Predicate.isTagged(failure, "NestorNotFoundError")) {
    return NestorStorageErrorSchema.make({
      reason: `${failure.resource} not found: ${failure.id}`,
    });
  }
  return NestorStorageErrorSchema.make({ reason: failure.message });
}

function mapPolicyOrConfigError(
  failure: NestorError
):
  | typeof NestorStorageErrorSchema.Type
  | typeof NestorValidationErrorSchema.Type {
  return Predicate.isTagged(failure, "NestorValidationError")
    ? failure
    : storageOnlyError(failure);
}

function mapUpstreamWriteError(
  failure: NestorError
):
  | typeof NestorStorageErrorSchema.Type
  | typeof NestorUpstreamErrorSchema.Type
  | typeof NestorValidationErrorSchema.Type {
  return Predicate.isTagged(failure, "NestorUpstreamError") ||
    Predicate.isTagged(failure, "NestorValidationError")
    ? failure
    : storageOnlyError(failure);
}

function mapSweepError(
  failure: NestorError
):
  | typeof NestorStorageErrorSchema.Type
  | typeof NestorUpstreamErrorSchema.Type
  | typeof NestorInvariantErrorSchema.Type {
  return Predicate.isTagged(failure, "NestorUpstreamError") ||
    Predicate.isTagged(failure, "NestorInvariantError")
    ? failure
    : storageOnlyError(failure);
}

function mapJobsClaimError(
  failure: NestorError
):
  | typeof NestorStorageErrorSchema.Type
  | typeof NestorInvariantErrorSchema.Type
  | typeof NestorValidationErrorSchema.Type {
  return Predicate.isTagged(failure, "NestorInvariantError") ||
    Predicate.isTagged(failure, "NestorValidationError")
    ? failure
    : storageOnlyError(failure);
}

function mapJobsReportError(
  failure: NestorError
):
  | typeof NestorStorageErrorSchema.Type
  | typeof NestorNotFoundErrorSchema.Type
  | typeof NestorValidationErrorSchema.Type
  | typeof NestorInvariantErrorSchema.Type {
  return Predicate.isTagged(failure, "NestorNotFoundError") ||
    Predicate.isTagged(failure, "NestorValidationError") ||
    Predicate.isTagged(failure, "NestorInvariantError")
    ? failure
    : storageOnlyError(failure);
}

/** Build a Node-side AcidCat services layer backed by authenticated remote HTTP `/mcp`. */
export function nestorControlPlaneMcpLayer(
  options: RemoteMcpClientOptions
): AcidCatServices {
  return Layer.succeed(
    NestorControlPlane,
    NestorControlPlane.of({
      complianceAudit: (input) =>
        invokeMcpTool(
          options,
          "nestor_compliance_audit",
          input,
          ComplianceAuditOutputSchema
        ).pipe(Effect.mapError(storageOnlyError)),
      configGet: (input) =>
        invokeMcpTool(
          options,
          "nestor_config_get",
          input,
          ConfigGetOutputSchema
        ).pipe(Effect.mapError(storageOnlyError)),
      configSet: (input) =>
        invokeMcpTool(
          options,
          "nestor_config_set",
          input,
          ConfigSetOutputSchema
        ).pipe(Effect.mapError(mapPolicyOrConfigError)),
      digestAck: (input) =>
        invokeMcpTool(
          options,
          "nestor_digest_ack",
          input,
          DigestAckOutputSchema
        ).pipe(Effect.mapError(storageOnlyError)),
      digestGet: (input) =>
        invokeMcpTool(
          options,
          "nestor_digest_get",
          input,
          DigestGetOutputSchema
        ).pipe(Effect.mapError(storageOnlyError)),
      inventoryList: (input) =>
        invokeMcpTool(
          options,
          "nestor_inventory_list",
          input,
          InventoryListOutputSchema
        ).pipe(Effect.mapError(storageOnlyError)),
      inventorySync: (input) =>
        invokeMcpTool(
          options,
          "nestor_inventory_sync",
          input,
          InventorySyncOutputSchema
        ).pipe(Effect.mapError(mapUpstreamWriteError)),
      jobsApprove: (input) =>
        invokeMcpTool(
          options,
          "nestor_jobs_approve",
          input,
          JobsApproveOutputSchema
        ).pipe(Effect.mapError(mapJobsReportError)),
      jobsClaim: (input) =>
        invokeMcpTool(
          options,
          "nestor_jobs_claim",
          input,
          JobsClaimOutputSchema
        ).pipe(Effect.mapError(mapJobsClaimError)),
      jobsReport: (input) =>
        invokeMcpTool(
          options,
          "nestor_jobs_report",
          input,
          JobsReportOutputSchema
        ).pipe(Effect.mapError(mapJobsReportError)),
      metricsCollect: (input) =>
        invokeMcpTool(
          options,
          "nestor_metrics_collect",
          input,
          MetricsCollectOutputSchema
        ).pipe(Effect.mapError(mapUpstreamWriteError)),
      metricsOverview: (input) =>
        invokeMcpTool(
          options,
          "nestor_metrics_overview",
          input,
          MetricsOverviewOutputSchema
        ).pipe(Effect.mapError(storageOnlyError)),
      policySet: (input) =>
        invokeMcpTool(
          options,
          "nestor_policy_set",
          input,
          PolicySetOutputSchema
        ).pipe(Effect.mapError(mapPolicyOrConfigError)),
      sweepRun: (input) =>
        invokeMcpTool(
          options,
          "nestor_sweep_run",
          input,
          SweepRunOutputSchema
        ).pipe(Effect.mapError(mapSweepError)),
    })
  );
}

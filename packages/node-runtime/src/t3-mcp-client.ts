import { readFile } from "node:fs/promises";
import path from "node:path";

import type { ModelCandidate } from "@nestor/acidcat/nestor";
import { Effect, Option, Schema } from "effect";

import type { CommandRunRequest, CommandRunner } from "./command-runner.ts";
import {
  McpCallResultSchema,
  extractErrorText,
  isAllowedMcpEndpoint,
  mcpEndpointUrl,
  readMcpResponseText,
} from "./mcp-client.ts";
import {
  OrchestratorAdapterErrorSchema,
  QuotaLimitErrorSchema,
} from "./orchestrator-adapter.ts";
import type {
  OrchestratorAdapterError,
  QuotaLimitError,
} from "./orchestrator-adapter.ts";

export interface T3CliCommandOptions {
  readonly baseDir: string;
  readonly nodeBinary?: string;
  readonly t3BinPath: string;
  readonly t3Cwd?: string;
}

export interface T3McpClientConfig extends T3CliCommandOptions {
  readonly fetch?: typeof globalThis.fetch;
  readonly mcpUrl?: string;
  readonly readRuntimeStateFile?: (
    filePath: string
  ) => Effect.Effect<string, OrchestratorAdapterError>;
}

export interface T3ReconfigureAndSendInput {
  readonly freshContext: boolean;
  readonly message: string;
  readonly model: ModelCandidate;
  readonly threadId: string;
}

export interface T3McpThreadControl {
  readonly archiveThread: (
    threadId: string
  ) => Effect.Effect<void, OrchestratorAdapterError>;
  readonly reconfigureAndSend: (
    input: T3ReconfigureAndSendInput
  ) => Effect.Effect<
    { readonly runId: string | null },
    OrchestratorAdapterError | QuotaLimitError
  >;
}

const DEFAULT_T3_MCP_PROTOCOL_VERSION = "2025-06-18";
const QUOTA_ERROR_PATTERN =
  /quota|rate[ -]?limit|usage[ -]?limit|(?:out of|over|at|insufficient)\s+capacity|too many requests|(?:http|status)\s*429/iu;
const SESSION_ID_PATTERN = /^Issued MCP client session (?<sessionId>\S+)/mu;
const SESSION_TOKEN_PATTERN = /^Token:\s*(?<token>\S+)/mu;

const ServerRuntimeStateJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    origin: Schema.String,
  })
);

const T3JsonRpcEnvelopeSchema = Schema.Struct({
  error: Schema.optionalKey(
    Schema.Struct({
      code: Schema.Int,
      message: Schema.String,
    })
  ),
  result: Schema.optionalKey(Schema.Json),
});

const T3JsonRpcEnvelopeFromStringSchema = Schema.fromJsonString(
  T3JsonRpcEnvelopeSchema
);

const T3InitializeResultSchema = Schema.Struct({
  protocolVersion: Schema.optionalKey(Schema.String),
});

const T3FailureMessageSchema = Schema.Struct({
  message: Schema.String,
});

const T3ThreadSendResultSchema = Schema.Struct({
  runId: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const T3ThreadSendResultFromStringSchema = Schema.fromJsonString(
  T3ThreadSendResultSchema
);

interface IssuedMcpSession {
  readonly bearerToken: string;
  readonly sessionId: string;
}

interface InitializedT3McpSession {
  readonly endpoint: string;
  readonly fetchFn: typeof globalThis.fetch;
  readonly mcpSessionId: string | null;
  readonly protocolVersion: string;
  readonly token: IssuedMcpSession;
}

interface JsonRpcPayload {
  readonly id?: number;
  readonly jsonrpc: "2.0";
  readonly method: string;
  readonly params?: Schema.Json;
}

/** Check whether an error detail from T3 CLI or T3 MCP indicates provider quota/capacity exhaustion. */
export function isQuotaErrorText(text: string): boolean {
  return QUOTA_ERROR_PATTERN.test(text);
}

/** Build the subprocess invocation for `t3 <subcommand> ...`, supporting `.ts`/`.js` entrypoints or compiled binaries. */
export function buildT3CliCommandRequest(
  config: T3CliCommandOptions,
  cliArgs: readonly string[]
): CommandRunRequest {
  const usesNodeScript =
    config.t3BinPath.endsWith(".ts") ||
    config.t3BinPath.endsWith(".js") ||
    config.t3BinPath.endsWith(".mjs");
  const command = usesNodeScript
    ? (config.nodeBinary ?? process.execPath)
    : config.t3BinPath;
  const args = usesNodeScript ? [config.t3BinPath, ...cliArgs] : [...cliArgs];
  return config.t3Cwd === undefined
    ? { args, command }
    : { args, command, cwd: config.t3Cwd };
}

function adapterError(message: string): OrchestratorAdapterError {
  return OrchestratorAdapterErrorSchema.make({ message });
}

const defaultReadRuntimeStateFile = (
  filePath: string
): Effect.Effect<string, OrchestratorAdapterError> =>
  Effect.tryPromise({
    catch: (cause) =>
      adapterError(
        `Failed to read T3 server runtime state (${filePath}): ${cause instanceof Error ? cause.message : String(cause)}`
      ),
    try: async () => await readFile(filePath, "utf-8"),
  });

function validateT3McpEndpoint(
  rawUrl: string,
  source: string
): Effect.Effect<string, OrchestratorAdapterError> {
  const endpoint = mcpEndpointUrl(rawUrl);
  if (!isAllowedMcpEndpoint(endpoint)) {
    return Effect.fail(
      adapterError(`Refusing insecure T3 MCP endpoint from ${source}.`)
    );
  }
  return Effect.succeed(endpoint);
}

const resolveT3McpEndpoint = Effect.fnUntraced(function* (
  config: T3McpClientConfig
): Effect.fn.Return<string, OrchestratorAdapterError> {
  if (config.mcpUrl !== undefined) {
    return yield* validateT3McpEndpoint(config.mcpUrl, "mcpUrl");
  }
  const runtimeStatePath = path.join(
    config.baseDir,
    "userdata",
    "server-runtime.json"
  );
  const readStateFile =
    config.readRuntimeStateFile ?? defaultReadRuntimeStateFile;
  const rawState = yield* readStateFile(runtimeStatePath);
  // BOUNDARY: Untrusted local T3 server-runtime.json decoded via Effect Schema.
  const runtimeState = yield* Schema.decodeUnknownEffect(
    ServerRuntimeStateJsonSchema
  )(rawState).pipe(
    Effect.mapError((cause) =>
      adapterError(`Invalid T3 server-runtime.json: ${String(cause)}`)
    )
  );
  return yield* validateT3McpEndpoint(
    runtimeState.origin,
    "server-runtime.json"
  );
});

const issueShortLivedMcpSession = Effect.fnUntraced(function* (
  runner: CommandRunner["Service"],
  config: T3McpClientConfig
): Effect.fn.Return<IssuedMcpSession, OrchestratorAdapterError> {
  const output = yield* runner
    .run(
      buildT3CliCommandRequest(config, [
        "auth",
        "mcp",
        "issue",
        "--base-dir",
        config.baseDir,
        "--access",
        "full-access",
        "--ttl",
        "5m",
        "--label",
        "nestor-pull",
      ])
    )
    .pipe(
      Effect.mapError((cause) =>
        adapterError(`t3 auth mcp issue failed to execute: ${cause.message}`)
      )
    );
  if (output.exitCode !== 0) {
    const stderrDetail = output.stderr.trim();
    return yield* Effect.fail(
      adapterError(
        stderrDetail.length > 0
          ? `t3 auth mcp issue failed: ${stderrDetail}`
          : `t3 auth mcp issue exited with status ${String(output.exitCode)}`
      )
    );
  }
  const sessionId = SESSION_ID_PATTERN.exec(output.stdout)?.groups?.sessionId;
  const bearerToken = SESSION_TOKEN_PATTERN.exec(output.stdout)?.groups?.token;
  if (
    sessionId === undefined ||
    sessionId.length === 0 ||
    bearerToken === undefined ||
    bearerToken.length === 0
  ) {
    return yield* Effect.fail(
      adapterError("t3 auth mcp issue returned an unrecognized output format.")
    );
  }
  return { bearerToken, sessionId };
});

function buildSessionHeaders(
  bearerToken: string,
  mcpSessionId: string | null,
  protocolVersion: string
): Headers {
  const headers = new Headers({
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${bearerToken}`,
    "Content-Type": "application/json",
    "Mcp-Protocol-Version": protocolVersion,
  });
  if (mcpSessionId !== null) {
    headers.set("Mcp-Session-Id", mcpSessionId);
  }
  return headers;
}

const sendJsonRpc = Effect.fnUntraced(function* (
  fetchFn: typeof globalThis.fetch,
  endpoint: string,
  headers: Headers,
  payload: JsonRpcPayload,
  expectResult: boolean
): Effect.fn.Return<
  {
    readonly mcpSessionId: string | null;
    readonly result: Schema.Json | undefined;
  },
  OrchestratorAdapterError
> {
  const raw = yield* Effect.tryPromise({
    catch: (cause) =>
      adapterError(
        `T3 MCP request failed (${payload.method}): ${cause instanceof Error ? cause.message : String(cause)}`
      ),
    try: async () => {
      const response = await fetchFn(endpoint, {
        body: JSON.stringify(payload),
        headers,
        method: "POST",
      });
      const mcpSessionId = response.headers.get("mcp-session-id");
      const bodyText = await readMcpResponseText(response);
      return { bodyText, httpStatus: response.status, mcpSessionId };
    },
  });

  if (raw.httpStatus < 200 || raw.httpStatus >= 300) {
    return yield* Effect.fail(
      adapterError(
        `T3 MCP endpoint returned HTTP ${String(raw.httpStatus)} for ${payload.method}.`
      )
    );
  }

  if (!expectResult) {
    return { mcpSessionId: raw.mcpSessionId, result: undefined };
  }

  // BOUNDARY: Untrusted T3 Streamable HTTP MCP JSON-RPC response decoded via Effect Schema.
  const envelope = yield* Schema.decodeUnknownEffect(
    T3JsonRpcEnvelopeFromStringSchema
  )(raw.bodyText).pipe(
    Effect.mapError((cause) =>
      adapterError(
        `Invalid T3 MCP response (${payload.method}): ${String(cause)}`
      )
    )
  );
  if (envelope.error !== undefined) {
    return yield* Effect.fail(
      adapterError(
        `T3 MCP error (${payload.method}): ${envelope.error.message}`
      )
    );
  }
  return { mcpSessionId: raw.mcpSessionId, result: envelope.result };
});

function buildDeleteHeaders(session: InitializedT3McpSession): Headers {
  const headers = new Headers({
    Authorization: `Bearer ${session.token.bearerToken}`,
    "Mcp-Protocol-Version": session.protocolVersion,
  });
  if (session.mcpSessionId !== null) {
    headers.set("Mcp-Session-Id", session.mcpSessionId);
  }
  return headers;
}

const initializeT3McpSession = Effect.fnUntraced(function* (
  endpoint: string,
  fetchFn: typeof globalThis.fetch,
  token: IssuedMcpSession
): Effect.fn.Return<InitializedT3McpSession, OrchestratorAdapterError> {
  const initHeaders = buildSessionHeaders(
    token.bearerToken,
    null,
    DEFAULT_T3_MCP_PROTOCOL_VERSION
  );
  const initialized = yield* sendJsonRpc(
    fetchFn,
    endpoint,
    initHeaders,
    {
      id: 1,
      jsonrpc: "2.0",
      method: "initialize",
      params: {
        capabilities: {},
        clientInfo: { name: "nestor-pull", version: "0.0.0" },
        protocolVersion: DEFAULT_T3_MCP_PROTOCOL_VERSION,
      },
    },
    true
  );

  // BOUNDARY: Untrusted T3 initialize response result decoded via Effect Schema.
  const initParsed = Schema.decodeUnknownOption(T3InitializeResultSchema)(
    initialized.result
  );
  const protocolVersion = Option.isSome(initParsed)
    ? (initParsed.value.protocolVersion ?? DEFAULT_T3_MCP_PROTOCOL_VERSION)
    : DEFAULT_T3_MCP_PROTOCOL_VERSION;
  const session: InitializedT3McpSession = {
    endpoint,
    fetchFn,
    mcpSessionId: initialized.mcpSessionId,
    protocolVersion,
    token,
  };

  yield* sendJsonRpc(
    fetchFn,
    endpoint,
    buildSessionHeaders(
      token.bearerToken,
      session.mcpSessionId,
      protocolVersion
    ),
    {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    },
    false
  );

  return session;
});

function extractT3ToolFailureText(
  callResult: typeof McpCallResultSchema.Type
): string {
  if (callResult.structuredContent !== undefined) {
    // BOUNDARY: Untrusted T3 MCP failure structuredContent decoded via Effect Schema.
    const parsed = Schema.decodeUnknownOption(T3FailureMessageSchema)(
      callResult.structuredContent
    );
    if (Option.isSome(parsed) && parsed.value.message.trim().length > 0) {
      return parsed.value.message;
    }
  }
  return extractErrorText(callResult.content) ?? "T3 MCP tool call failed.";
}

function invokeT3McpTool<FailError>(
  session: InitializedT3McpSession,
  requestId: number,
  name: string,
  args: Schema.Json,
  mapToolFailure: (errorText: string) => FailError
): Effect.Effect<
  typeof McpCallResultSchema.Type,
  OrchestratorAdapterError | FailError
> {
  return Effect.gen(function* () {
    const response = yield* sendJsonRpc(
      session.fetchFn,
      session.endpoint,
      buildSessionHeaders(
        session.token.bearerToken,
        session.mcpSessionId,
        session.protocolVersion
      ),
      {
        id: requestId,
        jsonrpc: "2.0",
        method: "tools/call",
        params: {
          arguments: args,
          name,
        },
      },
      true
    );
    // BOUNDARY: Untrusted T3 MCP tools/call result decoded via Effect Schema.
    const callResult = yield* Schema.decodeUnknownEffect(McpCallResultSchema)(
      response.result
    ).pipe(
      Effect.mapError((cause) =>
        adapterError(`Invalid T3 MCP result (${name}): ${String(cause)}`)
      )
    );
    if (callResult.isError === true) {
      return yield* Effect.fail(
        mapToolFailure(extractT3ToolFailureText(callResult))
      );
    }
    return callResult;
  });
}

function callT3McpTool(
  session: InitializedT3McpSession,
  requestId: number,
  name: string,
  args: Schema.Json
): Effect.Effect<typeof McpCallResultSchema.Type, OrchestratorAdapterError> {
  return invokeT3McpTool(session, requestId, name, args, (errorText) =>
    adapterError(`T3 MCP ${name} failed: ${errorText}`)
  );
}

function callT3McpToolWithQuota(
  session: InitializedT3McpSession,
  requestId: number,
  name: string,
  args: Schema.Json,
  quotaProvider: string
): Effect.Effect<
  typeof McpCallResultSchema.Type,
  OrchestratorAdapterError | QuotaLimitError
> {
  return invokeT3McpTool(session, requestId, name, args, (errorText) =>
    isQuotaErrorText(errorText)
      ? QuotaLimitErrorSchema.make({
          message: errorText,
          provider: quotaProvider,
        })
      : adapterError(`T3 MCP ${name} failed: ${errorText}`)
  );
}

function decodeSendRunId(
  callResult: typeof McpCallResultSchema.Type
): string | null {
  if (callResult.structuredContent !== undefined) {
    // BOUNDARY: Untrusted t3_thread_send structuredContent decoded via Effect Schema.
    const parsed = Schema.decodeUnknownOption(T3ThreadSendResultSchema)(
      callResult.structuredContent
    );
    if (Option.isSome(parsed)) {
      return parsed.value.runId ?? null;
    }
  }
  const text = extractErrorText(callResult.content);
  if (text !== null) {
    // BOUNDARY: Untrusted t3_thread_send text JSON fallback decoded via Effect Schema.
    const parsedText = Schema.decodeUnknownOption(
      T3ThreadSendResultFromStringSchema
    )(text);
    if (Option.isSome(parsedText)) {
      return parsedText.value.runId ?? null;
    }
  }
  return null;
}

function closeT3McpSession(
  session: InitializedT3McpSession
): Effect.Effect<void> {
  if (session.mcpSessionId === null) {
    return Effect.void;
  }
  return Effect.tryPromise({
    catch: () => null,
    try: async () => {
      const response = await session.fetchFn(session.endpoint, {
        headers: buildDeleteHeaders(session),
        method: "DELETE",
      });
      await response.text();
      return null;
    },
  }).pipe(Effect.ignore);
}

function withT3McpSession<Value, Error>(
  runner: CommandRunner["Service"],
  config: T3McpClientConfig,
  useSession: (session: InitializedT3McpSession) => Effect.Effect<Value, Error>
): Effect.Effect<Value, Error | OrchestratorAdapterError> {
  const fetchFn = config.fetch ?? globalThis.fetch;
  return Effect.scoped(
    Effect.gen(function* () {
      const endpoint = yield* resolveT3McpEndpoint(config);
      const token = yield* Effect.acquireRelease(
        issueShortLivedMcpSession(runner, config),
        (issued) =>
          runner
            .run(
              buildT3CliCommandRequest(config, [
                "auth",
                "session",
                "revoke",
                "--base-dir",
                config.baseDir,
                issued.sessionId,
              ])
            )
            .pipe(Effect.ignore)
      );
      const session = yield* Effect.acquireRelease(
        initializeT3McpSession(endpoint, fetchFn, token),
        closeT3McpSession
      );
      return yield* useSession(session);
    })
  );
}

/** Create local T3 Code Streamable HTTP MCP helpers with short-lived token lifecycle management. */
export function createT3McpThreadControl(
  runner: CommandRunner["Service"],
  config: T3McpClientConfig
): T3McpThreadControl {
  return {
    archiveThread: (threadId) =>
      withT3McpSession(runner, config, (session) =>
        callT3McpTool(session, 2, "t3_thread_organize", {
          action: "archive",
          threadId,
        }).pipe(Effect.asVoid)
      ),
    reconfigureAndSend: (input) =>
      withT3McpSession(runner, config, (session) =>
        Effect.gen(function* () {
          const hasOptions = Object.keys(input.model.options).length > 0;
          const modelSelection = hasOptions
            ? {
                instanceId: input.model.provider,
                model: input.model.model,
                options: input.model.options,
              }
            : {
                instanceId: input.model.provider,
                model: input.model.model,
              };
          yield* callT3McpToolWithQuota(
            session,
            2,
            "t3_thread_configure",
            {
              modelSelection,
              threadId: input.threadId,
            },
            input.model.provider
          );
          const sentResult = yield* callT3McpToolWithQuota(
            session,
            3,
            "t3_thread_send",
            {
              freshContext: input.freshContext,
              message: input.message,
              mode: "auto",
              threadId: input.threadId,
            },
            input.model.provider
          );
          return { runId: decodeSendRunId(sentResult) };
        })
      ),
  };
}

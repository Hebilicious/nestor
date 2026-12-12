import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import type { ModelCandidate } from "@nestor/acidcat/nestor";
import { Effect, Option, Predicate, Result, Schema } from "effect";

import type { CommandRunRequest, CommandRunner } from "./command-runner.ts";
import { inboxAction, InboxThread } from "./inbox.machine.ts";
import {
  McpCallResultSchema,
  firstTextContent,
  isAllowedMcpEndpoint,
  isLoopbackMcpEndpoint,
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
  readonly mcpTimeoutMs?: number;
  readonly mcpUrl?: string;
  readonly readRuntimeStateFile?: (
    filePath: string
  ) => Effect.Effect<string, OrchestratorAdapterError>;
}

export type T3McpAccessLevel = "approval-required" | "full-access";

export interface T3ReconfigureAndSendInput {
  readonly access: T3McpAccessLevel;
  readonly freshContext: boolean;
  readonly message: string;
  readonly model: ModelCandidate;
  readonly threadId: string;
}

export interface T3LaunchRestrictedSessionInput {
  readonly baseBranch: string;
  readonly branchName: string;
  readonly clientRequestId: string;
  readonly message: string;
  readonly model: ModelCandidate;
  readonly repoPath: string;
  readonly title: string;
}

export interface T3McpThreadControl {
  readonly launchRestrictedSession: (
    input: T3LaunchRestrictedSessionInput
  ) => Effect.Effect<
    { readonly runId: string | null; readonly threadId: string },
    OrchestratorAdapterError | QuotaLimitError
  >;
  readonly reconfigureAndSend: (
    input: T3ReconfigureAndSendInput
  ) => Effect.Effect<
    { readonly runId: string },
    OrchestratorAdapterError | QuotaLimitError
  >;
}

const DEFAULT_T3_MCP_PROTOCOL_VERSION = "2025-06-18";
const DEFAULT_MCP_TIMEOUT_MS = 15_000;
const DEFAULT_DELETE_TIMEOUT_MS = 5000;
const QUOTA_ERROR_PATTERN =
  /credit balance is too low|insufficient credits|out of credits|quota|rate[ -]?limit|usage[ -]?limit|(?:out of|over|at|insufficient)\s+capacity|too many requests|(?:http|status)\s*429/iu;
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

const T3ProjectSummarySchema = Schema.Struct({
  id: Schema.String,
  title: Schema.optionalKey(Schema.String),
  workspaceRoot: Schema.String,
});

const T3ProjectListResultSchema = Schema.Struct({
  nextCursor: Schema.NullOr(Schema.Int),
  projects: Schema.Array(T3ProjectSummarySchema),
});

const T3ProjectListResultFromStringSchema = Schema.fromJsonString(
  T3ProjectListResultSchema
);

const T3ThreadLaunchResultSchema = Schema.Struct({
  projectId: Schema.optionalKey(Schema.String),
  runId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  threadId: Schema.String,
});

const T3ThreadLaunchResultFromStringSchema = Schema.fromJsonString(
  T3ThreadLaunchResultSchema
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
  readonly rpcTimeoutMs: number;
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
  requireLoopback: boolean,
  source: string
): Effect.Effect<string, OrchestratorAdapterError> {
  const endpoint = mcpEndpointUrl(rawUrl);
  const valid = requireLoopback
    ? isLoopbackMcpEndpoint(endpoint)
    : isAllowedMcpEndpoint(endpoint);
  if (!valid) {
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
    return yield* validateT3McpEndpoint(config.mcpUrl, false, "mcpUrl");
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
    Effect.mapError(() =>
      adapterError("Invalid T3 server-runtime.json payload.")
    )
  );
  return yield* validateT3McpEndpoint(
    runtimeState.origin,
    true,
    "server-runtime.json"
  );
});

const issueShortLivedMcpSession = Effect.fnUntraced(function* (
  runner: CommandRunner["Service"],
  config: T3McpClientConfig,
  access: T3McpAccessLevel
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
        access,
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
  expectResult: boolean,
  timeoutMs: number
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
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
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
    Effect.mapError(() =>
      adapterError(`Invalid T3 MCP response schema (${payload.method}).`)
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

const openT3McpSession = Effect.fnUntraced(function* (
  endpoint: string,
  fetchFn: typeof globalThis.fetch,
  token: IssuedMcpSession,
  rpcTimeoutMs: number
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
    true,
    rpcTimeoutMs
  );

  // BOUNDARY: Untrusted T3 initialize response result decoded via Effect Schema.
  const initParsed = Schema.decodeUnknownOption(T3InitializeResultSchema)(
    initialized.result
  );
  const protocolVersion = Option.isSome(initParsed)
    ? (initParsed.value.protocolVersion ?? DEFAULT_T3_MCP_PROTOCOL_VERSION)
    : DEFAULT_T3_MCP_PROTOCOL_VERSION;
  return {
    endpoint,
    fetchFn,
    mcpSessionId: initialized.mcpSessionId,
    protocolVersion,
    rpcTimeoutMs,
    token,
  };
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
  return firstTextContent(callResult.content) ?? "T3 MCP tool call failed.";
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
      true,
      session.rpcTimeoutMs
    );
    // BOUNDARY: Untrusted T3 MCP tools/call result decoded via Effect Schema.
    const callResult = yield* Schema.decodeUnknownEffect(McpCallResultSchema)(
      response.result
    ).pipe(
      Effect.mapError(() =>
        adapterError(`Invalid T3 MCP result schema (${name}).`)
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

function decodeMcpToolResult<Value>(
  callResult: typeof McpCallResultSchema.Type,
  structuredSchema: Schema.Decoder<Value>,
  stringSchema: Schema.Decoder<Value>,
  missingMessage: string
): Effect.Effect<Value, OrchestratorAdapterError> {
  if (callResult.structuredContent !== undefined) {
    // BOUNDARY: Untrusted T3 MCP tool structuredContent decoded via Effect Schema.
    const parsed = Schema.decodeUnknownOption(structuredSchema)(
      callResult.structuredContent
    );
    if (Option.isSome(parsed)) {
      return Effect.succeed(parsed.value);
    }
  }
  const text = firstTextContent(callResult.content);
  if (text !== null) {
    // BOUNDARY: Untrusted T3 MCP tool text JSON fallback decoded via Effect Schema.
    const parsedText = Schema.decodeUnknownOption(stringSchema)(text);
    if (Option.isSome(parsedText)) {
      return Effect.succeed(parsedText.value);
    }
  }
  return Effect.fail(adapterError(missingMessage));
}

function decodeSendRunId(
  callResult: typeof McpCallResultSchema.Type
): Effect.Effect<string, OrchestratorAdapterError> {
  return decodeMcpToolResult(
    callResult,
    T3ThreadSendResultSchema,
    T3ThreadSendResultFromStringSchema,
    "t3_thread_send returned no runId for switched thread."
  ).pipe(
    Effect.flatMap((parsed) => {
      const runId = parsed.runId?.trim();
      if (runId !== undefined && runId.length > 0) {
        return Effect.succeed(runId);
      }
      return Effect.fail(
        adapterError("t3_thread_send returned no runId for switched thread.")
      );
    })
  );
}

function toModelSelectionJson(model: ModelCandidate): Schema.JsonObject {
  const hasOptions = Object.keys(model.options).length > 0;
  return hasOptions
    ? {
        instanceId: model.provider,
        model: model.model,
        options: model.options,
      }
    : {
        instanceId: model.provider,
        model: model.model,
      };
}

function resolveProjectIdForRepo(
  session: InitializedT3McpSession,
  repoPath: string
): Effect.Effect<string, OrchestratorAdapterError> {
  return Effect.gen(function* () {
    const targetRoot = path.resolve(repoPath);
    let cursor: number | null = 0;
    let requestId = 2;

    while (cursor !== null) {
      const pageResult: typeof McpCallResultSchema.Type = yield* callT3McpTool(
        session,
        requestId,
        "t3_project_list",
        {
          cursor,
          limit: 100,
        }
      );
      requestId += 1;
      const page: typeof T3ProjectListResultSchema.Type =
        yield* decodeMcpToolResult(
          pageResult,
          T3ProjectListResultSchema,
          T3ProjectListResultFromStringSchema,
          "t3_project_list returned an unrecognized payload."
        );
      const matched = page.projects.find(
        (project) => path.resolve(project.workspaceRoot) === targetRoot
      );
      if (matched !== undefined) {
        return matched.id;
      }
      cursor = page.nextCursor;
    }

    return yield* Effect.fail(
      adapterError(
        `No T3 project registered for restricted launch workspace root "${targetRoot}".`
      )
    );
  });
}

function closeT3McpSession(
  session: InitializedT3McpSession,
  deleteTimeoutMs: number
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
        redirect: "error",
        signal: AbortSignal.timeout(deleteTimeoutMs),
      });
      await response.text();
      return null;
    },
  }).pipe(Effect.ignore);
}

function withT3McpSession<Value, Error>(
  runner: CommandRunner["Service"],
  config: T3McpClientConfig,
  access: T3McpAccessLevel,
  useSession: (session: InitializedT3McpSession) => Effect.Effect<Value, Error>
): Effect.Effect<Value, Error | OrchestratorAdapterError> {
  const fetchFn = config.fetch ?? globalThis.fetch;
  const rpcTimeoutMs = config.mcpTimeoutMs ?? DEFAULT_MCP_TIMEOUT_MS;
  const deleteTimeoutMs = Math.min(rpcTimeoutMs, DEFAULT_DELETE_TIMEOUT_MS);
  return Effect.scoped(
    Effect.gen(function* () {
      const endpoint = yield* resolveT3McpEndpoint(config);
      const token = yield* Effect.acquireRelease(
        issueShortLivedMcpSession(runner, config, access),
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
        openT3McpSession(endpoint, fetchFn, token, rpcTimeoutMs),
        (opened) => closeT3McpSession(opened, deleteTimeoutMs)
      );
      yield* sendJsonRpc(
        session.fetchFn,
        session.endpoint,
        buildSessionHeaders(
          session.token.bearerToken,
          session.mcpSessionId,
          session.protocolVersion
        ),
        {
          jsonrpc: "2.0",
          method: "notifications/initialized",
        },
        false,
        rpcTimeoutMs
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
    launchRestrictedSession: (input) =>
      withT3McpSession(runner, config, "approval-required", (session) =>
        Effect.gen(function* () {
          const projectId = yield* resolveProjectIdForRepo(
            session,
            input.repoPath
          );
          const launchResult = yield* callT3McpToolWithQuota(
            session,
            50,
            "t3_thread_launch",
            {
              clientRequestId: input.clientRequestId,
              message: input.message,
              modelSelection: toModelSelectionJson(input.model),
              projectId,
              runtimeMode: "approval-required",
              title: input.title,
              workspaceStrategy: {
                baseRef: input.baseBranch,
                branch: input.branchName,
                startFromOrigin: false,
                type: "worktree",
              },
            },
            input.model.provider
          );
          const decoded = yield* decodeMcpToolResult(
            launchResult,
            T3ThreadLaunchResultSchema,
            T3ThreadLaunchResultFromStringSchema,
            "t3_thread_launch returned an unrecognized payload."
          );
          return {
            runId: decoded.runId ?? null,
            threadId: decoded.threadId,
          };
        })
      ),
    reconfigureAndSend: (input) =>
      withT3McpSession(runner, config, input.access, (session) =>
        Effect.gen(function* () {
          const outcome = yield* Effect.gen(function* () {
            const modelSelection = toModelSelectionJson(input.model);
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
            return yield* decodeSendRunId(sentResult);
          }).pipe(Effect.result);

          if (Result.isFailure(outcome)) {
            if (Predicate.isTagged(outcome.failure, "QuotaLimitError")) {
              return yield* Effect.fail(outcome.failure);
            }
            yield* callT3McpTool(session, 4, "t3_thread_organize", {
              action: "archive",
              threadId: input.threadId,
            }).pipe(Effect.ignore);
            return yield* Effect.fail(outcome.failure);
          }

          return { runId: outcome.success };
        })
      ),
  };
}

const InboxCheckpoint = Schema.Struct({
  threadId: Schema.String,
  keys: Schema.Array(Schema.String),
  generation: Schema.Int,
  retry: Schema.optionalKey(Schema.Boolean),
  pending: Schema.optionalKey(
    Schema.Struct({
      runId: Schema.String,
      exhausted: Schema.Array(Schema.String),
    })
  ),
});
const ThreadResult = Schema.Struct({
  thread: InboxThread,
  items: Schema.Array(
    Schema.Struct({
      runId: Schema.NullOr(Schema.String),
      type: Schema.String,
      text: Schema.NullOr(Schema.String),
    })
  ),
});
const WaitResult = Schema.Struct({
  status: Schema.String,
  timedOut: Schema.Boolean,
  runId: Schema.String,
});
interface ProjectInbox {
  readonly candidates: readonly ModelCandidate[];
  readonly directory: string;
  readonly projectRoot: string;
  readonly repo: string;
  readonly threadId?: string | undefined;
  readonly decisions: readonly {
    readonly key: string;
    readonly line: string;
  }[];
}

const inboxId = (parts: readonly (string | number)[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

function loadInbox(file: string) {
  return Effect.tryPromise({
    try: async () => {
      try {
        return await readFile(file, "utf-8");
      } catch (error) {
        if (Predicate.hasProperty(error, "code") && error.code === "ENOENT") {
          return null;
        }
        throw error;
      }
    },
    catch: () => adapterError("Could not read the project inbox checkpoint."),
  }).pipe(
    // BOUNDARY: A corrupt checkpoint must not cause a second thread launch.
    Effect.flatMap(
      Schema.decodeUnknownEffect(
        Schema.NullOr(Schema.fromJsonString(InboxCheckpoint))
      )
    ),
    Effect.mapError(() =>
      adapterError("Could not read the project inbox checkpoint.")
    )
  );
}

function saveInbox(file: string, state: typeof InboxCheckpoint.Type) {
  return Effect.tryPromise({
    try: async () => {
      const temp = `${file}.${randomUUID()}`;
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(temp, JSON.stringify(state), { mode: 0o600 });
      await rename(temp, file);
    },
    catch: () => adapterError("Could not save the project inbox checkpoint."),
  });
}

const readInboxThread = Effect.fn("Nestor.readInboxThread")(function* (
  session: InitializedT3McpSession,
  threadId: string
) {
  const result = yield* callT3McpTool(session, 31, "t3_thread_read", {
    threadId,
    limit: 1,
  });
  return yield* decodeMcpToolResult(
    result,
    ThreadResult,
    Schema.fromJsonString(ThreadResult),
    "Invalid inbox thread state."
  );
});

function quotaFailure(snapshot: typeof ThreadResult.Type, runId: string) {
  return (
    snapshot.thread.latestRunId === runId &&
    snapshot.thread.status === "failed" &&
    snapshot.items.some(
      (item) =>
        item.runId === runId &&
        item.type === "assistant_message" &&
        isQuotaErrorText(item.text ?? "")
    )
  );
}

const sendDecision = Effect.fn("Nestor.sendDecision")(function* (
  session: InitializedT3McpSession,
  inbox: ProjectInbox,
  threadId: string,
  generation: number,
  keys: readonly string[],
  provider: string,
  exhausted: Set<string>
) {
  const message = [
    "Nestor decision briefing. Display only the report below, without taking action. On subsequent owner replies, help resolve their decision in the named repository. Verify the current revision before acting. For an explicit dismissal, use nestor_digest_get for this repo and nestor_digest_ack with only the matching nonempty IDs. Never acknowledge an entire batch for one member.",
    `# Nestor · ${inbox.repo}`,
    ...inbox.decisions.map((d) => d.line),
  ].join("\n\n");
  for (const candidate of [undefined, ...inbox.candidates]) {
    const current = candidate?.provider ?? provider;
    if (exhausted.has(current)) {
      continue;
    }
    const attempt = yield* Effect.gen(function* () {
      if (candidate !== undefined) {
        yield* callT3McpToolWithQuota(
          session,
          34,
          "t3_thread_configure",
          { threadId, modelSelection: toModelSelectionJson(candidate) },
          current
        );
      }
      const result = yield* callT3McpToolWithQuota(
        session,
        33,
        "t3_thread_send",
        {
          threadId,
          mode: "queue",
          message,
          clientRequestId: inboxId([threadId, generation, current, ...keys]),
        },
        current
      );
      return yield* decodeSendRunId(result);
    }).pipe(Effect.result);
    if (Result.isFailure(attempt)) {
      if (!Predicate.isTagged(attempt.failure, "QuotaLimitError")) {
        return yield* Effect.fail(attempt.failure);
      }
      exhausted.add(current);
      continue;
    }
    const runId = attempt.success;
    const waited = yield* callT3McpTool(session, 35, "t3_thread_wait", {
      threadId,
      runId,
      timeoutMs: Math.floor(session.rpcTimeoutMs / 2),
    });
    const run = yield* decodeMcpToolResult(
      waited,
      WaitResult,
      Schema.fromJsonString(WaitResult),
      "Invalid inbox delivery status."
    );
    if (run.runId !== runId) {
      return yield* Effect.fail(adapterError("Unexpected T3 inbox run."));
    }
    if (run.timedOut) {
      return { runId, exhausted: [...exhausted] };
    }
    if (run.status === "completed") {
      return null;
    }
    const snapshot = yield* readInboxThread(session, threadId);
    if (
      !quotaFailure(snapshot, runId) ||
      inboxAction(snapshot.thread, [], keys) === "defer"
    ) {
      return yield* Effect.fail(
        adapterError("T3 did not complete inbox delivery.")
      );
    }
    exhausted.add(current);
  }
  return "exhausted";
});

const launchInbox = Effect.fn("Nestor.launchInbox")(function* (
  session: InitializedT3McpSession,
  inbox: ProjectInbox
) {
  const { repo } = inbox;
  const projectId = yield* resolveProjectIdForRepo(session, inbox.projectRoot);
  const [first] = inbox.candidates;
  if (first === undefined) {
    return yield* Effect.fail(adapterError("No configured inbox model."));
  }
  const launch = yield* callT3McpTool(session, 30, "t3_thread_launch", {
    projectId,
    title: `Nestor · ${repo}`,
    modelSelection: toModelSelectionJson(first),
    generateTitle: false,
    runtimeMode: "approval-required",
    clientRequestId: inboxId(["nestor-inbox", projectId, repo.toLowerCase()]),
  });
  return yield* decodeMcpToolResult(
    launch,
    T3ThreadLaunchResultSchema,
    T3ThreadLaunchResultFromStringSchema,
    "Missing inbox thread ID."
  );
});

function planInbox(
  snapshot: typeof ThreadResult.Type | null,
  previous: typeof InboxCheckpoint.Type | undefined,
  keys: readonly string[]
) {
  const thread = snapshot?.thread ?? null;
  const failed =
    previous?.pending !== undefined &&
    snapshot !== null &&
    quotaFailure(snapshot, previous.pending.runId);
  const exhausted = new Set(failed ? previous?.pending?.exhausted : []);
  if (failed && thread !== null) {
    exhausted.add(thread.providerInstanceId);
  }
  const action = inboxAction(
    thread,
    failed ? [] : (previous?.keys ?? []),
    keys
  );
  return {
    action,
    exhausted,
    thread,
    send: ["notify", "create", "wake"].includes(action),
  };
}

const notifyInbox = Effect.fn("Nestor.notifyInbox")(function* (
  session: InitializedT3McpSession,
  inbox: ProjectInbox,
  previous: typeof InboxCheckpoint.Type | undefined,
  keys: readonly string[]
) {
  let threadId = previous?.threadId ?? inbox.threadId;
  const snapshot =
    threadId === undefined ? null : yield* readInboxThread(session, threadId);
  const { action, exhausted, thread, send } = planInbox(
    snapshot,
    previous,
    keys
  );
  if (action === "defer") {
    return "deferred";
  }
  if (action === "create") {
    ({ threadId } = yield* launchInbox(session, inbox));
  }
  if (threadId === undefined) {
    return "unchanged";
  }
  if (action === "settle" || action === "wake") {
    yield* callT3McpTool(session, 32, "t3_thread_organize", {
      threadId,
      action: action === "wake" ? "unsettle" : "settle",
    });
  }
  const generation = (previous?.generation ?? 0) + 1;
  const state = { threadId, generation, keys };
  if (send) {
    const provider =
      thread?.providerInstanceId ?? inbox.candidates[0]?.provider;
    if (provider === undefined) {
      return yield* Effect.fail(adapterError("Missing T3 provider."));
    }
    const pending = yield* sendDecision(
      session,
      inbox,
      threadId,
      generation,
      keys,
      provider,
      exhausted
    );
    if (pending === "exhausted") {
      return {
        state: { ...state, keys: [], retry: true },
        delivery: "exhausted",
      };
    }
    if (pending !== null) {
      return { state: { ...state, pending }, delivery: "pending" };
    }
    return { state, delivery: "sent" };
  }
  return { state, delivery: keys.length === 0 ? "settled" : "unchanged" };
});

export const deliverBriefing = Effect.fn("Nestor.deliverBriefing")(function* (
  runner: CommandRunner["Service"],
  config: T3McpClientConfig,
  inbox: ProjectInbox
) {
  const file = path.join(
    inbox.directory,
    `${inboxId([inbox.repo.toLowerCase()])}.json`
  );
  const previous = (yield* loadInbox(file)) ?? undefined;
  if (
    previous &&
    inbox.threadId !== undefined &&
    previous.threadId !== inbox.threadId
  ) {
    return yield* Effect.fail(
      adapterError("This repository already has another inbox.")
    );
  }
  const keys = inbox.decisions.map((d) => d.key).toSorted();
  if (!previous && inbox.threadId === undefined && keys.length === 0) {
    return "unchanged";
  }
  if (
    previous &&
    previous.pending === undefined &&
    previous.retry !== true &&
    keys.every((key) => previous.keys.includes(key)) &&
    (keys.length > 0 || previous.keys.length === 0)
  ) {
    if (previous.keys.length !== keys.length) {
      yield* saveInbox(file, { ...previous, keys });
    }
    return "unchanged";
  }
  const next = yield* withT3McpSession(
    runner,
    config,
    "approval-required",
    (session) => notifyInbox(session, inbox, previous, keys)
  );
  if (Predicate.isString(next)) {
    return next;
  }
  yield* saveInbox(file, next.state);
  if (next.delivery === "exhausted") {
    return yield* Effect.fail(
      adapterError("All configured inbox providers are out of usage.")
    );
  }
  return next.delivery;
});

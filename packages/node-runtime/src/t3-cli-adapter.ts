import { homedir } from "node:os";
import path from "node:path";

import type { ClaimedJob, ModelCandidate } from "@nestor/acidcat/nestor";
import { Clock, Effect, Layer, Predicate, Result, Schema } from "effect";

import { CommandRunner } from "./command-runner.ts";
import { OrchestratorHarness } from "./harness.ts";
import type { HarnessSessionLaunchRequest } from "./harness.ts";
import {
  OrchestratorAdapterErrorSchema,
  QuotaLimitErrorSchema,
} from "./orchestrator-adapter.ts";
import type {
  ExistingOrchestratorRef,
  OrchestratorAdapterError,
  QuotaLimitError,
  ThreadExecutionOutcome,
} from "./orchestrator-adapter.ts";

export interface T3CliAdapterConfig {
  readonly baseDir: string;
  readonly maxWaitMs: number;
  readonly nodeBinary?: string;
  readonly pollIntervalMs: number;
  readonly t3BinPath: string;
  readonly t3Cwd?: string;
}

const DEFAULT_T3_BIN_PATH = "/home/heb/GitHub/t3code/apps/server/src/bin.ts";
const DEFAULT_POLL_INTERVAL_MS = 10_000;
const DEFAULT_MAX_WAIT_MS = 1_500_000;
const QUOTA_ERROR_PATTERN =
  /quota|rate[ -]?limit|usage[ -]?limit|(?:out of|over|at|insufficient)\s+capacity|too many requests|(?:http|status)\s*429/iu;

const T3PullRequestSchema = Schema.Struct({
  number: Schema.Number,
  url: Schema.optional(Schema.NullOr(Schema.String)),
});

const T3ThreadSummarySchema = Schema.Struct({
  error: Schema.optional(Schema.NullOr(Schema.String)),
  link: Schema.optional(Schema.NullOr(Schema.String)),
  pendingRequestCount: Schema.optional(Schema.Number),
  pullRequests: Schema.optional(Schema.Array(T3PullRequestSchema)),
  status: Schema.String,
  threadId: Schema.String,
  title: Schema.String,
});

const T3ThreadListJsonSchema = Schema.fromJsonString(
  Schema.Array(T3ThreadSummarySchema)
);

const T3ThreadStartJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    runId: Schema.NullOr(Schema.String),
    threadId: Schema.String,
  })
);

const T3ThreadShowMessageSchema = Schema.Struct({
  role: Schema.String,
  text: Schema.String,
});

const T3ThreadShowJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    error: Schema.NullOr(Schema.String),
    messages: Schema.Array(T3ThreadShowMessageSchema),
    thread: T3ThreadSummarySchema,
  })
);

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!Predicate.isString(raw)) {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/u.test(trimmed)) {
    return fallback;
  }
  const parsed = Math.trunc(Number(trimmed));
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function resolveBaseDir(
  env: Readonly<Record<string, string | undefined>>
): string {
  if (
    Predicate.isString(env.NESTOR_T3_BASE_DIR) &&
    env.NESTOR_T3_BASE_DIR.trim().length > 0
  ) {
    return env.NESTOR_T3_BASE_DIR.trim();
  }
  if (
    Predicate.isString(env.T3CODE_HOME) &&
    env.T3CODE_HOME.trim().length > 0
  ) {
    return env.T3CODE_HOME.trim();
  }
  return path.join(homedir(), ".t3");
}

function defaultT3CwdForBin(t3BinPath: string): string | undefined {
  const normalized = t3BinPath.replaceAll("\\", "/");
  if (normalized.endsWith("/apps/server/src/bin.ts")) {
    return path.resolve(path.dirname(t3BinPath), "../../..");
  }
  return undefined;
}

/** Resolve `T3CliOrchestratorAdapter` configuration from environment variables outside Effect generators. */
export function t3CliConfigFromEnv(
  env: Readonly<Record<string, string | undefined>>
): T3CliAdapterConfig {
  const t3BinPath =
    Predicate.isString(env.NESTOR_T3_BIN) && env.NESTOR_T3_BIN.trim().length > 0
      ? env.NESTOR_T3_BIN.trim()
      : DEFAULT_T3_BIN_PATH;
  const baseDir = resolveBaseDir(env);
  const explicitCwd =
    Predicate.isString(env.NESTOR_T3_CWD) && env.NESTOR_T3_CWD.trim().length > 0
      ? env.NESTOR_T3_CWD.trim()
      : undefined;
  const t3Cwd = explicitCwd ?? defaultT3CwdForBin(t3BinPath);
  const maxWaitMs = parsePositiveInt(
    env.NESTOR_MAX_WAIT_MS,
    DEFAULT_MAX_WAIT_MS
  );
  const pollIntervalMs = parsePositiveInt(
    env.NESTOR_POLL_INTERVAL_MS,
    DEFAULT_POLL_INTERVAL_MS
  );
  if (t3Cwd === undefined) {
    return { baseDir, maxWaitMs, pollIntervalMs, t3BinPath };
  }
  return { baseDir, maxWaitMs, pollIntervalMs, t3BinPath, t3Cwd };
}

function isQuotaErrorText(text: string): boolean {
  return QUOTA_ERROR_PATTERN.test(text);
}

function buildT3CommandRequest(
  config: T3CliAdapterConfig,
  threadArgs: readonly string[]
) {
  const usesNodeScript =
    config.t3BinPath.endsWith(".ts") ||
    config.t3BinPath.endsWith(".js") ||
    config.t3BinPath.endsWith(".mjs");
  const command = usesNodeScript
    ? (config.nodeBinary ?? process.execPath)
    : config.t3BinPath;
  const args = usesNodeScript
    ? [config.t3BinPath, "thread", ...threadArgs]
    : ["thread", ...threadArgs];
  return config.t3Cwd === undefined
    ? { args, command }
    : { args, command, cwd: config.t3Cwd };
}

const FAILED_THREAD_STATUSES = new Set([
  "error",
  "failed",
  "cancelled",
  "interrupted",
  "rolled_back",
]);

function mapThreadStatus(
  thread: typeof T3ThreadSummarySchema.Type
): ExistingOrchestratorRef["status"] {
  if ((thread.pendingRequestCount ?? 0) > 0) {
    return "blocked";
  }
  if (FAILED_THREAD_STATUSES.has(thread.status)) {
    return "failed";
  }
  if (thread.status === "completed") {
    return "completed";
  }
  return "running";
}

function isTerminalThreadStatus(status: string): boolean {
  return status === "completed" || FAILED_THREAD_STATUSES.has(status);
}

function summarizeAssistantReply(
  messages: readonly (typeof T3ThreadShowMessageSchema.Type)[],
  fallback: string
): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const entry = messages[index];
    if (entry !== undefined && entry.role === "assistant") {
      const compact = entry.text.replaceAll(/\s+/gu, " ").trim();
      if (compact.length > 0) {
        return compact.length > 240 ? `${compact.slice(0, 237)}...` : compact;
      }
    }
  }
  return fallback;
}

function buildThreadStartArgs(
  config: T3CliAdapterConfig,
  request: HarnessSessionLaunchRequest
): readonly string[] {
  const optionArgs: string[] = [];
  if (request.model.options !== undefined) {
    for (const [key, value] of Object.entries(request.model.options)) {
      if (
        Predicate.isString(value) ||
        Predicate.isNumber(value) ||
        Predicate.isBoolean(value)
      ) {
        optionArgs.push("--option", `${key}=${String(value)}`);
      }
    }
  }
  return [
    "start",
    "--base-dir",
    config.baseDir,
    "--title",
    request.title,
    "--worktree",
    request.baseBranch,
    "--branch",
    request.branchName,
    "--provider",
    request.model.provider,
    "--model",
    request.model.model,
    ...optionArgs,
    "--json",
    request.repoPath,
    request.prompt,
  ];
}

function toFailureError(
  detail: string,
  model?: ModelCandidate
): OrchestratorAdapterError | QuotaLimitError {
  if (model !== undefined && isQuotaErrorText(detail)) {
    return QuotaLimitErrorSchema.make({
      message: detail,
      provider: model.provider,
    });
  }
  return OrchestratorAdapterErrorSchema.make({ message: detail });
}

function runT3ThreadCommand(
  runner: CommandRunner["Service"],
  config: T3CliAdapterConfig,
  threadArgs: readonly string[],
  model?: ModelCandidate
): Effect.Effect<string, OrchestratorAdapterError | QuotaLimitError> {
  return Effect.gen(function* () {
    const output = yield* runner
      .run(buildT3CommandRequest(config, threadArgs))
      .pipe(
        Effect.mapError((cause) =>
          OrchestratorAdapterErrorSchema.make({
            message: `t3 thread command failed to execute: ${cause.message}`,
          })
        )
      );
    if (output.exitCode !== 0) {
      const detail =
        output.stderr.trim() ||
        output.stdout.trim() ||
        `t3 thread exited with status ${String(output.exitCode)}`;
      return yield* Effect.fail(toFailureError(detail, model));
    }
    return output.stdout;
  });
}

function runT3ThreadCommandAdapterOnly(
  runner: CommandRunner["Service"],
  config: T3CliAdapterConfig,
  threadArgs: readonly string[]
): Effect.Effect<string, OrchestratorAdapterError> {
  return Effect.gen(function* () {
    const result = yield* Effect.result(
      runT3ThreadCommand(runner, config, threadArgs)
    );
    if (Result.isFailure(result)) {
      if (Predicate.isTagged(result.failure, "QuotaLimitError")) {
        return yield* Effect.fail(
          OrchestratorAdapterErrorSchema.make({
            message: result.failure.message,
          })
        );
      }
      return yield* Effect.fail(result.failure);
    }
    return result.success;
  });
}

const REVIEW_VERDICT_PATTERN =
  /^\s*NESTOR_VERDICT:\s*(?<verdict>APPROVED|CHANGES_REQUESTED)\s*$/gmu;

function extractReviewVerdict(
  messages: readonly (typeof T3ThreadShowMessageSchema.Type)[]
): "approved" | "changes_requested" | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const entry = messages[index];
    if (entry === undefined || entry.role !== "assistant") {
      continue;
    }
    const verdicts = new Set<string>();
    for (const match of entry.text.matchAll(REVIEW_VERDICT_PATTERN)) {
      const verdict = match.groups?.verdict;
      if (verdict !== undefined) {
        verdicts.add(verdict);
      }
    }
    if (verdicts.size !== 1) {
      return null;
    }
    const [single] = verdicts;
    if (single === "APPROVED") {
      return "approved";
    }
    if (single === "CHANGES_REQUESTED") {
      return "changes_requested";
    }
    return null;
  }
  return null;
}

function resolveCompletedOutcome(
  sessionRef: string,
  shown: typeof T3ThreadShowJsonSchema.Type,
  latestPrNumber: number | null,
  threadLink: string | null | undefined,
  job?: ClaimedJob
): ThreadExecutionOutcome {
  if (job?.kind === "review") {
    const refNumber = job.refNumber ?? latestPrNumber;
    const verdict = extractReviewVerdict(shown.messages);
    if (verdict === null) {
      return {
        headSha: job.headSha,
        outcome: "blocked",
        refNumber,
        summary: summarizeAssistantReply(
          shown.messages,
          `Review thread ${sessionRef} finished without NESTOR_VERDICT: APPROVED or CHANGES_REQUESTED.`
        ),
      };
    }
    return {
      headSha: job.headSha,
      outcome: verdict,
      refNumber,
      summary: summarizeAssistantReply(
        shown.messages,
        `Review verdict ${verdict} for PR #${String(refNumber ?? 0)}.`
      ),
    };
  }
  if (latestPrNumber !== null) {
    return {
      headSha: null,
      outcome: "pr_opened",
      refNumber: latestPrNumber,
      summary: summarizeAssistantReply(
        shown.messages,
        `Opened PR #${String(latestPrNumber)} in thread ${threadLink ?? sessionRef}.`
      ),
    };
  }
  return {
    headSha: null,
    outcome: "done",
    refNumber: null,
    summary: summarizeAssistantReply(
      shown.messages,
      `Completed task in thread ${threadLink ?? sessionRef}.`
    ),
  };
}

function toShowOutcome(
  sessionRef: string,
  model: ModelCandidate,
  shown: typeof T3ThreadShowJsonSchema.Type,
  job?: ClaimedJob
): Effect.Effect<ThreadExecutionOutcome, QuotaLimitError> {
  const { thread } = shown;
  const errorText = shown.error ?? thread.error ?? null;
  if (errorText !== null && isQuotaErrorText(errorText)) {
    return Effect.fail(
      QuotaLimitErrorSchema.make({
        message: errorText,
        provider: model.provider,
      })
    );
  }
  const latestPrNumber = thread.pullRequests?.[0]?.number ?? null;
  if ((thread.pendingRequestCount ?? 0) > 0) {
    return Effect.succeed({
      headSha: null,
      outcome: "blocked",
      refNumber: latestPrNumber,
      summary: summarizeAssistantReply(
        shown.messages,
        `Thread ${sessionRef} stopped waiting for ${String(thread.pendingRequestCount)} pending input request(s).`
      ),
    });
  }
  if (errorText !== null || mapThreadStatus(thread) === "failed") {
    return Effect.succeed({
      headSha: null,
      outcome: "failed",
      refNumber: latestPrNumber,
      summary:
        errorText ??
        summarizeAssistantReply(
          shown.messages,
          `Thread ${sessionRef} finished with status ${thread.status}.`
        ),
    });
  }
  return Effect.succeed(
    resolveCompletedOutcome(sessionRef, shown, latestPrNumber, thread.link, job)
  );
}

/** Thin `OrchestratorHarness` backed by T3 Code's native `t3 thread` CLI. */
export function t3CliHarnessLayer(
  config: T3CliAdapterConfig
): Layer.Layer<OrchestratorHarness, never, CommandRunner> {
  return Layer.effect(
    OrchestratorHarness,
    Effect.gen(function* () {
      const runner = yield* CommandRunner;

      function pollSessionOutcome(
        sessionRef: string,
        model: ModelCandidate,
        deadline: number,
        job?: ClaimedJob
      ): Effect.Effect<
        ThreadExecutionOutcome,
        OrchestratorAdapterError | QuotaLimitError
      > {
        return Effect.gen(function* () {
          const stdout = yield* runT3ThreadCommand(
            runner,
            config,
            [
              "show",
              "--base-dir",
              config.baseDir,
              "--messages",
              "5",
              "--json",
              sessionRef,
            ],
            model
          );
          // BOUNDARY: Untrusted `t3 thread show --json` output decoded via Effect Schema.
          const shown = yield* Schema.decodeUnknownEffect(
            T3ThreadShowJsonSchema
          )(stdout).pipe(
            Effect.mapError((cause) =>
              OrchestratorAdapterErrorSchema.make({
                message: `Invalid t3 thread show JSON for ${sessionRef}: ${String(cause)}`,
              })
            )
          );
          if (
            (shown.thread.pendingRequestCount ?? 0) > 0 ||
            isTerminalThreadStatus(shown.thread.status)
          ) {
            return yield* toShowOutcome(sessionRef, model, shown, job);
          }
          const now = yield* Clock.currentTimeMillis;
          if (now >= deadline) {
            return yield* Effect.fail(
              OrchestratorAdapterErrorSchema.make({
                message: `Timed out waiting for T3 thread ${sessionRef} after ${String(config.maxWaitMs)}ms.`,
              })
            );
          }
          yield* Effect.sleep(config.pollIntervalMs);
          return yield* pollSessionOutcome(sessionRef, model, deadline, job);
        });
      }

      return OrchestratorHarness.of({
        findExistingSession: (repoPath, correlationTag) =>
          Effect.gen(function* () {
            const stdout = yield* runT3ThreadCommandAdapterOnly(
              runner,
              config,
              [
                "list",
                "--base-dir",
                config.baseDir,
                "--project",
                repoPath,
                "--json",
              ]
            );
            // BOUNDARY: Untrusted `t3 thread list --json` output decoded via Effect Schema.
            const threads = yield* Schema.decodeUnknownEffect(
              T3ThreadListJsonSchema
            )(stdout).pipe(
              Effect.mapError((cause) =>
                OrchestratorAdapterErrorSchema.make({
                  message: `Invalid t3 thread list JSON: ${String(cause)}`,
                })
              )
            );
            const candidates = threads.filter(
              (thread) =>
                thread.title.includes(`[${correlationTag}]`) &&
                mapThreadStatus(thread) !== "failed"
            );
            const matched =
              candidates.find(
                (thread) => mapThreadStatus(thread) === "completed"
              ) ?? candidates[0];
            if (matched === undefined) {
              return null;
            }
            const firstPr = matched.pullRequests?.[0];
            return {
              headSha: null,
              refNumber: firstPr?.number ?? null,
              sessionId: matched.threadId,
              status: mapThreadStatus(matched),
              summary: `Reconciled T3 thread ${matched.link ?? matched.threadId}: ${matched.title}`,
              threadRef: matched.link ?? matched.threadId,
            };
          }),
        launchSession: (request) =>
          Effect.gen(function* () {
            const stdout = yield* runT3ThreadCommand(
              runner,
              config,
              buildThreadStartArgs(config, request),
              request.model
            );
            // BOUNDARY: Untrusted `t3 thread start --json` output decoded via Effect Schema.
            const launched = yield* Schema.decodeUnknownEffect(
              T3ThreadStartJsonSchema
            )(stdout).pipe(
              Effect.mapError((cause) =>
                OrchestratorAdapterErrorSchema.make({
                  message: `Invalid t3 thread start JSON: ${String(cause)}`,
                })
              )
            );
            return { threadRef: launched.threadId };
          }),
        name: "t3",
        waitForSessionOutcome: (sessionRef, model, job) =>
          Effect.gen(function* () {
            const deadline =
              (yield* Clock.currentTimeMillis) + config.maxWaitMs;
            return yield* pollSessionOutcome(sessionRef, model, deadline, job);
          }),
      });
    })
  );
}

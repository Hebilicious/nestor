import { NestorControlPlane } from "@nestor/acidcat/nestor";
import type { NestorError } from "@nestor/acidcat/nestor";
import { Effect, Option, Predicate, Result, Schema } from "effect";
import { initialTransition, transition } from "xstate";

import { runPullCycle } from "./orchestrator-adapter.ts";
import type {
  LaptopOrchestratorPort,
  OrchestratorAdapterError,
  PullCycleOptions,
  PullCycleResult,
} from "./orchestrator-adapter.ts";
import {
  DEFAULT_BASE_BACKOFF_MS,
  DEFAULT_DAEMON_POLL_INTERVAL_MS,
  DEFAULT_DRAIN_DELAY_MS,
  DEFAULT_MAX_BACKOFF_MS,
  decodePullDaemonState,
  pullDaemonMachine,
} from "./pull-daemon.machine.ts";
import type { PullDaemonState } from "./pull-daemon.machine.ts";

export {
  DEFAULT_BASE_BACKOFF_MS,
  DEFAULT_DAEMON_POLL_INTERVAL_MS,
  DEFAULT_DRAIN_DELAY_MS,
  DEFAULT_MAX_BACKOFF_MS,
} from "./pull-daemon.machine.ts";

export const MIN_REMOTE_POLL_INTERVAL_MS = 5000;

const DURATION_PATTERN = /^(?<amount>\d+)(?<unit>ms|s|m|h)$/u;
const UNIT_MULTIPLIER_MS = new Map<string, number>([
  ["h", 3_600_000],
  ["m", 60_000],
  ["ms", 1],
  ["s", 1000],
]);

const SchedulesPollPayloadSchema = Schema.Struct({
  laptopPollIntervalSeconds: Schema.optionalKey(Schema.Number),
  sweepIntervalMinutes: Schema.optionalKey(Schema.Number),
});

export interface PullDaemonTickEvent {
  readonly cycle: number;
  readonly exhaustedProviders: readonly string[];
  readonly nextDelayMs: number;
  readonly pollIntervalMs: number;
  readonly result: PullCycleResult;
  readonly state: PullDaemonState;
  readonly type: "tick";
}

export interface PullDaemonErrorEvent {
  readonly consecutiveFailures: number;
  readonly cycle: number;
  readonly errorMessage: string;
  readonly nextDelayMs: number;
  readonly pollIntervalMs: number;
  readonly state: PullDaemonState;
  readonly type: "error";
}

export type PullDaemonTelemetryEvent =
  | PullDaemonTickEvent
  | PullDaemonErrorEvent;

export interface PullDaemonOptions {
  readonly briefingOnly?: Effect.Effect<
    void,
    OrchestratorAdapterError | NestorError,
    NestorControlPlane
  >;
  readonly baseBackoffMs?: number;
  readonly drainDelayMs?: number;
  readonly failOnSingleCycleError?: boolean;
  readonly fallbackPollIntervalMs?: number;
  readonly fixedPollIntervalMs?: number;
  readonly isExternalContributorPr?: PullCycleOptions["isExternalContributorPr"];
  readonly maxBackoffMs?: number;
  readonly maxCycles?: number | null;
  readonly minRemoteIntervalMs?: number;
  readonly onEvent?: (event: PullDaemonTelemetryEvent) => Effect.Effect<void>;
  readonly orchestratorName: string;
  readonly jobId?: string;
  readonly repo?: string;
}

export interface PullDaemonResult {
  readonly completedCycles: number;
  readonly lastResult: PullCycleResult | null;
}

/** Parse a positive duration string (`500ms`, `30s`, `15m`, `2h`) into milliseconds. */
export function parseDurationMs(raw: string): number | null {
  const trimmed = raw.trim().toLowerCase();
  const match = DURATION_PATTERN.exec(trimmed);
  const amountRaw = match?.groups?.amount;
  const unitRaw = match?.groups?.unit;
  if (amountRaw === undefined || unitRaw === undefined) {
    return null;
  }
  const amount = Math.trunc(Number(amountRaw));
  const multiplier = UNIT_MULTIPLIER_MS.get(unitRaw);
  if (
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    multiplier === undefined
  ) {
    return null;
  }
  const millis = amount * multiplier;
  return Number.isSafeInteger(millis) && millis > 0 ? millis : null;
}

/**
 * Resolve poll interval dynamically from `--interval`/env override or remote `nestor.config.get("schedules")`.
 * Falls back cleanly to `fallbackMs` if the control plane has no schedule override or returns an error.
 */
export function resolvePollIntervalMs(
  fallbackMs: number,
  fixedIntervalMs?: number,
  minRemoteIntervalMs = MIN_REMOTE_POLL_INTERVAL_MS
): Effect.Effect<number, never, NestorControlPlane> {
  if (fixedIntervalMs !== undefined) {
    return Effect.succeed(fixedIntervalMs);
  }
  return Effect.gen(function* () {
    const controlPlane = yield* NestorControlPlane;
    const response = yield* Effect.result(
      controlPlane.configGet({ key: "schedules" })
    );
    if (Result.isFailure(response)) {
      return fallbackMs;
    }
    const schedulesEntry = response.success.entries.find(
      (entry) => entry.key === "schedules"
    );
    if (schedulesEntry === undefined) {
      return fallbackMs;
    }
    // BOUNDARY: Untrusted remote runtime_config['schedules'] JSON decoded via Effect Schema.
    const parsed = Schema.decodeUnknownOption(SchedulesPollPayloadSchema)(
      schedulesEntry.value
    );
    if (Option.isNone(parsed)) {
      return fallbackMs;
    }
    const laptopSeconds = parsed.value.laptopPollIntervalSeconds;
    if (
      Predicate.isNumber(laptopSeconds) &&
      Number.isFinite(laptopSeconds) &&
      laptopSeconds > 0
    ) {
      return Math.max(minRemoteIntervalMs, Math.round(laptopSeconds * 1000));
    }
    const sweepMinutes = parsed.value.sweepIntervalMinutes;
    if (
      Predicate.isNumber(sweepMinutes) &&
      Number.isFinite(sweepMinutes) &&
      sweepMinutes > 0
    ) {
      return Math.max(minRemoteIntervalMs, Math.round(sweepMinutes * 60_000));
    }
    return fallbackMs;
  });
}

function buildPullCycleOptions(
  options: PullDaemonOptions,
  exhaustedProviders: readonly string[]
): PullCycleOptions {
  let result: PullCycleOptions = {
    exhaustedProviders,
    orchestratorName: options.orchestratorName,
  };
  if (options.jobId !== undefined) {
    result = { ...result, jobId: options.jobId };
  }
  if (options.repo !== undefined) {
    result = { ...result, repo: options.repo };
  }
  if (options.isExternalContributorPr !== undefined) {
    result = {
      ...result,
      isExternalContributorPr: options.isExternalContributorPr,
    };
  }
  return result;
}

function hasFollowUpJob(result: PullCycleResult): boolean {
  if (
    result.action === "dispatched" ||
    result.action === "quota_limit" ||
    result.action === "reconciled_existing_pr" ||
    result.action === "reconciled_existing_thread"
  ) {
    return result.nextJobId !== null;
  }
  return false;
}

function formatDaemonError(
  error: OrchestratorAdapterError | NestorError
): string {
  if ("message" in error) {
    return error.message;
  }
  if ("reason" in error) {
    return error.reason;
  }
  return error._tag;
}

function emitTelemetry(
  handler: PullDaemonOptions["onEvent"],
  event: PullDaemonTelemetryEvent
): Effect.Effect<void> {
  return handler === undefined ? Effect.void : handler(event);
}

/**
 * Self-contained single-flight pull service loop backed by `pullDaemonMachine`.
 * Sleeps between ticks using Effect's interruptible fiber clock (stops cleanly on `SIGINT`/`SIGTERM`).
 */
export function runPullDaemon(
  options: PullDaemonOptions
): Effect.Effect<
  PullDaemonResult,
  OrchestratorAdapterError | NestorError,
  NestorControlPlane | LaptopOrchestratorPort
> {
  return Effect.gen(function* () {
    const fallbackMs =
      options.fallbackPollIntervalMs ?? DEFAULT_DAEMON_POLL_INTERVAL_MS;
    const initialPollIntervalMs = options.fixedPollIntervalMs ?? fallbackMs;
    const minRemoteIntervalMs =
      options.minRemoteIntervalMs ?? MIN_REMOTE_POLL_INTERVAL_MS;

    let [snapshot] = initialTransition(pullDaemonMachine, {
      baseBackoffMs: options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS,
      drainDelayMs: options.drainDelayMs ?? DEFAULT_DRAIN_DELAY_MS,
      initialPollIntervalMs,
      maxBackoffMs: options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS,
      maxCycles:
        options.jobId === undefined ? (options.maxCycles ?? null) : null,
    });
    let lastResult: PullCycleResult | null = null;

    while (decodePullDaemonState(snapshot.value) !== "stopped") {
      const pollIntervalMs =
        options.maxCycles === 1
          ? initialPollIntervalMs
          : yield* resolvePollIntervalMs(
              fallbackMs,
              options.fixedPollIntervalMs,
              minRemoteIntervalMs
            );
      const outcome = yield* Effect.result(
        options.briefingOnly === undefined
          ? runPullCycle(
              buildPullCycleOptions(
                options,
                snapshot.context.exhaustedProviders
              )
            )
          : Effect.as(options.briefingOnly, {
              action: "idle",
            } satisfies PullCycleResult)
      );

      if (Result.isSuccess(outcome)) {
        const result = outcome.success;
        lastResult = result;
        const exhaustedProvider =
          result.action === "quota_limit" ? result.exhaustedProvider : null;
        [snapshot] = transition(pullDaemonMachine, snapshot, {
          action: result.action,
          exhaustedProvider,
          hasFollowUpJob: hasFollowUpJob(result),
          pollIntervalMs,
          type: "CYCLE_SUCCEEDED",
        });
        if (options.jobId !== undefined && result.action !== "quota_limit") {
          [snapshot] = transition(pullDaemonMachine, snapshot, {
            type: "STOP",
          });
        }
        const state = decodePullDaemonState(snapshot.value);
        yield* emitTelemetry(options.onEvent, {
          cycle: snapshot.context.completedCycles,
          exhaustedProviders: snapshot.context.exhaustedProviders,
          nextDelayMs: snapshot.context.nextDelayMs,
          pollIntervalMs,
          result,
          state,
          type: "tick",
        });
      } else {
        const errorMessage = formatDaemonError(outcome.failure);
        [snapshot] = transition(pullDaemonMachine, snapshot, {
          errorMessage,
          pollIntervalMs,
          type: "CYCLE_FAILED",
        });
        const state = decodePullDaemonState(snapshot.value);
        yield* emitTelemetry(options.onEvent, {
          consecutiveFailures: snapshot.context.consecutiveFailures,
          cycle: snapshot.context.completedCycles,
          errorMessage,
          nextDelayMs: snapshot.context.nextDelayMs,
          pollIntervalMs,
          state,
          type: "error",
        });
        if (
          options.failOnSingleCycleError === true &&
          options.maxCycles === 1
        ) {
          return yield* Effect.fail(outcome.failure);
        }
      }

      if (decodePullDaemonState(snapshot.value) === "stopped") {
        break;
      }
      if (snapshot.context.nextDelayMs > 0) {
        yield* Effect.sleep(snapshot.context.nextDelayMs);
      }
      [snapshot] = transition(pullDaemonMachine, snapshot, {
        type: "TIMER_ELAPSED",
      });
    }

    return {
      completedCycles: snapshot.context.completedCycles,
      lastResult,
    };
  });
}

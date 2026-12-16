import { setupEffect } from "@xstate/effect";
import { Schema } from "effect";

export const DEFAULT_DAEMON_POLL_INTERVAL_MS = 15 * 60_000;
export const DEFAULT_DRAIN_DELAY_MS = 1000;
export const DEFAULT_BASE_BACKOFF_MS = 5000;
export const DEFAULT_MAX_BACKOFF_MS = 300_000;

export const PullDaemonStateSchema = Schema.Literals([
  "polling",
  "waiting",
  "backing_off",
  "stopped",
]);
export type PullDaemonState = typeof PullDaemonStateSchema.Type;

export const PullCycleActionSchema = Schema.Literals([
  "idle",
  "blocked_external_pr",
  "blocked_no_model",
  "blocked_policy",
  "blocked_untrusted_issue",
  "reconciled_existing_pr",
  "reconciled_existing_thread",
  "quota_limit",
  "dispatched",
]);
export type PullCycleAction = typeof PullCycleActionSchema.Type;

const PullDaemonInputSchema = Schema.Struct({
  baseBackoffMs: Schema.optionalKey(Schema.Int),
  drainDelayMs: Schema.optionalKey(Schema.Int),
  initialPollIntervalMs: Schema.optionalKey(Schema.Int),
  maxBackoffMs: Schema.optionalKey(Schema.Int),
  maxCycles: Schema.optionalKey(Schema.NullOr(Schema.Int)),
});

const PullDaemonContextSchema = Schema.Struct({
  baseBackoffMs: Schema.Int,
  completedCycles: Schema.Int,
  consecutiveFailures: Schema.Int,
  drainDelayMs: Schema.Int,
  exhaustedProviders: Schema.Array(Schema.String),
  lastError: Schema.NullOr(Schema.String),
  lastPollIntervalMs: Schema.Int,
  maxBackoffMs: Schema.Int,
  maxCycles: Schema.NullOr(Schema.Int),
  nextDelayMs: Schema.Int,
});
export type PullDaemonContext = typeof PullDaemonContextSchema.Type;

const CycleSucceededEventSchema = Schema.Struct({
  action: PullCycleActionSchema,
  exhaustedProvider: Schema.NullOr(Schema.String),
  hasFollowUpJob: Schema.Boolean,
  pollIntervalMs: Schema.Int,
  type: Schema.Literal("CYCLE_SUCCEEDED"),
});

const CycleFailedEventSchema = Schema.Struct({
  errorMessage: Schema.String,
  pollIntervalMs: Schema.Int,
  type: Schema.Literal("CYCLE_FAILED"),
});

const TimerElapsedEventSchema = Schema.Struct({
  type: Schema.Literal("TIMER_ELAPSED"),
});

const StopEventSchema = Schema.Struct({
  type: Schema.Literal("STOP"),
});

export type PullDaemonEvent =
  | typeof CycleSucceededEventSchema.Type
  | typeof CycleFailedEventSchema.Type
  | typeof TimerElapsedEventSchema.Type
  | typeof StopEventSchema.Type;

// BOUNDARY: Convert machine state value into validated PullDaemonState literal.
export const decodePullDaemonState = Schema.decodeUnknownSync(
  PullDaemonStateSchema
);

function resolveSuccessExhaustedProviders(
  current: readonly string[],
  event: typeof CycleSucceededEventSchema.Type
): readonly string[] {
  if (event.action === "idle") {
    return [];
  }
  if (
    event.action === "quota_limit" &&
    event.exhaustedProvider !== null &&
    !current.includes(event.exhaustedProvider)
  ) {
    return [...current, event.exhaustedProvider];
  }
  return current;
}

function resolveSuccessDelayMs(
  reachedCap: boolean,
  drainDelayMs: number,
  event: typeof CycleSucceededEventSchema.Type
): number {
  if (reachedCap) {
    return 0;
  }
  if (event.action === "idle") {
    return event.pollIntervalMs;
  }
  if (event.action === "quota_limit") {
    return event.hasFollowUpJob ? drainDelayMs : event.pollIntervalMs;
  }
  return drainDelayMs;
}

function computeFailureBackoffMs(
  context: PullDaemonContext,
  consecutiveFailures: number,
  pollIntervalMs: number
): number {
  const exponent = Math.min(Math.max(consecutiveFailures - 1, 0), 16);
  const cap = Math.max(
    context.baseBackoffMs,
    Math.min(context.maxBackoffMs, pollIntervalMs)
  );
  const raw = context.baseBackoffMs * 2 ** exponent;
  return Math.min(raw, cap);
}

/** XState 6 lifecycle machine for the self-contained external Nestor pull daemon. */
export const pullDaemonMachine = setupEffect({
  schemas: {
    context: PullDaemonContextSchema,
    events: {
      CYCLE_FAILED: CycleFailedEventSchema,
      CYCLE_SUCCEEDED: CycleSucceededEventSchema,
      STOP: StopEventSchema,
      TIMER_ELAPSED: TimerElapsedEventSchema,
    },
    input: PullDaemonInputSchema,
  },
}).createMachine({
  context: ({ input }) => ({
    baseBackoffMs: input.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS,
    completedCycles: 0,
    consecutiveFailures: 0,
    drainDelayMs: input.drainDelayMs ?? DEFAULT_DRAIN_DELAY_MS,
    exhaustedProviders: [],
    lastError: null,
    lastPollIntervalMs:
      input.initialPollIntervalMs ?? DEFAULT_DAEMON_POLL_INTERVAL_MS,
    maxBackoffMs: input.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS,
    maxCycles: input.maxCycles ?? null,
    nextDelayMs: 0,
  }),
  id: "nestorPullDaemon",
  initial: "polling",
  states: {
    backing_off: {
      on: {
        STOP: ({ context }) => ({
          context: {
            ...context,
            nextDelayMs: 0,
          },
          target: "stopped",
        }),
        TIMER_ELAPSED: ({ context }) => ({
          context: {
            ...context,
            nextDelayMs: 0,
          },
          target: "polling",
        }),
      },
    },
    polling: {
      on: {
        CYCLE_FAILED: ({ context, event }) => {
          const completedCycles = context.completedCycles + 1;
          const consecutiveFailures = context.consecutiveFailures + 1;
          const reachedCap =
            context.maxCycles !== null && completedCycles >= context.maxCycles;
          const nextDelayMs = reachedCap
            ? 0
            : computeFailureBackoffMs(
                context,
                consecutiveFailures,
                event.pollIntervalMs
              );
          return {
            context: {
              ...context,
              completedCycles,
              consecutiveFailures,
              lastError: event.errorMessage,
              lastPollIntervalMs: event.pollIntervalMs,
              nextDelayMs,
            },
            target: reachedCap ? "stopped" : "backing_off",
          };
        },
        CYCLE_SUCCEEDED: ({ context, event }) => {
          const completedCycles = context.completedCycles + 1;
          const reachedCap =
            context.maxCycles !== null && completedCycles >= context.maxCycles;
          return {
            context: {
              ...context,
              completedCycles,
              consecutiveFailures: 0,
              exhaustedProviders: resolveSuccessExhaustedProviders(
                context.exhaustedProviders,
                event
              ),
              lastError: null,
              lastPollIntervalMs: event.pollIntervalMs,
              nextDelayMs: resolveSuccessDelayMs(
                reachedCap,
                context.drainDelayMs,
                event
              ),
            },
            target: reachedCap ? "stopped" : "waiting",
          };
        },
        STOP: {
          target: "stopped",
        },
      },
    },
    stopped: { type: "final" },
    waiting: {
      on: {
        STOP: ({ context }) => ({
          context: {
            ...context,
            nextDelayMs: 0,
          },
          target: "stopped",
        }),
        TIMER_ELAPSED: ({ context }) => ({
          context: {
            ...context,
            nextDelayMs: 0,
          },
          target: "polling",
        }),
      },
    },
  },
});

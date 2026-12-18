import { setupEffect } from "@xstate/effect";
import { Schema } from "effect";

import { decodePullDaemonState } from "./pull-daemon.machine.ts";
import type { PullDaemonState } from "./pull-daemon.machine.ts";

export const POLL_INTERVAL_MS = 30_000;
export const BASE_BACKOFF_MS = 5000;
export const MAX_BACKOFF_MS = 20_000;
export const DRAIN_DELAY_MS = 1000;

export interface ObservedDaemonState {
  readonly completedCycles: number;
  readonly consecutiveFailures: number;
  readonly exhaustedProviders: readonly string[];
  readonly lastError: string | null;
  readonly nextDelayMs: number;
  readonly state: PullDaemonState;
}

export const DAEMON_INPUT = {
  baseBackoffMs: BASE_BACKOFF_MS,
  drainDelayMs: DRAIN_DELAY_MS,
  initialPollIntervalMs: POLL_INTERVAL_MS,
  maxBackoffMs: MAX_BACKOFF_MS,
  maxCycles: null,
};

export function projectPullDaemonSnapshot(snapshot: {
  readonly context: {
    readonly completedCycles: number;
    readonly consecutiveFailures: number;
    readonly exhaustedProviders: readonly string[];
    readonly lastError: string | null;
    readonly nextDelayMs: number;
  };
  readonly value: unknown;
}): ObservedDaemonState {
  return {
    completedCycles: snapshot.context.completedCycles,
    consecutiveFailures: snapshot.context.consecutiveFailures,
    exhaustedProviders: snapshot.context.exhaustedProviders,
    lastError: snapshot.context.lastError,
    nextDelayMs: snapshot.context.nextDelayMs,
    state: decodePullDaemonState(snapshot.value),
  };
}

export const StopResumeContextSchema = Schema.Struct({
  consecutiveFailures: Schema.Int,
  exhaustedCount: Schema.Int,
  restarts: Schema.Int,
});

export const daemonStopResumeModel = setupEffect({
  schemas: {
    context: StopResumeContextSchema,
    events: {
      FAIL_CYCLE: Schema.Struct({ type: Schema.Literal("FAIL_CYCLE") }),
      QUOTA_CYCLE: Schema.Struct({ type: Schema.Literal("QUOTA_CYCLE") }),
      RESUME: Schema.Struct({ type: Schema.Literal("RESUME") }),
      STOP: Schema.Struct({ type: Schema.Literal("STOP") }),
      SUCCEED_IDLE: Schema.Struct({ type: Schema.Literal("SUCCEED_IDLE") }),
      TIMER_ELAPSED: Schema.Struct({ type: Schema.Literal("TIMER_ELAPSED") }),
    },
    input: Schema.Struct({}),
  },
}).createMachine({
  context: () => ({
    consecutiveFailures: 0,
    exhaustedCount: 0,
    restarts: 0,
  }),
  id: "daemonStopResume",
  initial: "polling",
  states: {
    backing_off: {
      on: {
        STOP: { target: "stopped" },
        TIMER_ELAPSED: { target: "polling" },
      },
    },
    polling: {
      on: {
        FAIL_CYCLE: ({ context }) => ({
          context: {
            ...context,
            consecutiveFailures: context.consecutiveFailures + 1,
          },
          target: "backing_off",
        }),
        QUOTA_CYCLE: ({ context }) => ({
          context: {
            ...context,
            consecutiveFailures: 0,
            exhaustedCount: 1,
          },
          target: "waiting",
        }),
        STOP: { target: "stopped" },
        SUCCEED_IDLE: ({ context }) => ({
          context: {
            ...context,
            consecutiveFailures: 0,
            exhaustedCount: 0,
          },
          target: "waiting",
        }),
      },
    },
    stopped: {
      on: {
        RESUME: ({ context }) =>
          context.restarts < 2
            ? {
                context: {
                  consecutiveFailures: 0,
                  exhaustedCount: 0,
                  restarts: context.restarts + 1,
                },
                target: "polling",
              }
            : undefined,
      },
    },
    waiting: {
      on: {
        STOP: { target: "stopped" },
        TIMER_ELAPSED: { target: "polling" },
      },
    },
  },
});

export function projectStopResumeSnapshot(snapshot: {
  readonly context: typeof StopResumeContextSchema.Type;
  readonly value: unknown;
}) {
  return {
    consecutiveFailures:
      snapshot.value === "stopped"
        ? null
        : snapshot.context.consecutiveFailures,
    exhaustedCount:
      snapshot.value === "stopped" ? null : snapshot.context.exhaustedCount,
    restarts: snapshot.context.restarts,
    state: decodePullDaemonState(snapshot.value),
  };
}

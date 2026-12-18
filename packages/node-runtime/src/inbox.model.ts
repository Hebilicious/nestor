import { setupEffect } from "@xstate/effect";
import { Schema } from "effect";

export const ThreadBlockerSchema = Schema.Literals([
  "none",
  "busy",
  "snoozed",
  "archived",
]);
export type ThreadBlocker = typeof ThreadBlockerSchema.Type;

export const InboxDeliveryOutcomeSchema = Schema.Literals([
  "none",
  "unchanged",
  "sent",
  "settled",
  "deferred",
  "pending",
]);
export type InboxDeliveryOutcome = typeof InboxDeliveryOutcomeSchema.Type;

export interface ObservedInboxState {
  readonly archived: boolean;
  readonly blocker: ThreadBlocker;
  readonly createdCount: number;
  readonly lastDelivery: InboxDeliveryOutcome;
  readonly provider: string;
  readonly sendCount: number;
  readonly settleCount: number;
  readonly settled: boolean;
  readonly threadExists: boolean;
  readonly unsettleCount: number;
}

export const InboxModelContextSchema = Schema.Struct({
  blocker: ThreadBlockerSchema,
  checkpointKeys: Schema.Array(Schema.String),
  createdCount: Schema.Int,
  lastDelivery: InboxDeliveryOutcomeSchema,
  provider: Schema.String,
  sendCount: Schema.Int,
  settleCount: Schema.Int,
  settled: Schema.Boolean,
  threadExists: Schema.Boolean,
  unsettleCount: Schema.Int,
});
export type InboxModelContext = typeof InboxModelContextSchema.Type;

export function nextProvider(current: string): string {
  return current === "claudeAgent" ? "antigravity" : "claudeAgent";
}

export const inboxReconciliationModel = setupEffect({
  schemas: {
    context: InboxModelContextSchema,
    events: {
      CLEAR_BLOCKER: Schema.Struct({ type: Schema.Literal("CLEAR_BLOCKER") }),
      EXTERNAL_SETTLE: Schema.Struct({
        type: Schema.Literal("EXTERNAL_SETTLE"),
      }),
      FINISH_PENDING_OK: Schema.Struct({
        type: Schema.Literal("FINISH_PENDING_OK"),
      }),
      FINISH_PENDING_QUOTA: Schema.Struct({
        type: Schema.Literal("FINISH_PENDING_QUOTA"),
      }),
      POLL_ADD_A: Schema.Struct({ type: Schema.Literal("POLL_ADD_A") }),
      POLL_ADD_B: Schema.Struct({ type: Schema.Literal("POLL_ADD_B") }),
      POLL_EMPTY: Schema.Struct({ type: Schema.Literal("POLL_EMPTY") }),
      POLL_QUOTA_B: Schema.Struct({ type: Schema.Literal("POLL_QUOTA_B") }),
      POLL_SAME_A: Schema.Struct({ type: Schema.Literal("POLL_SAME_A") }),
      POLL_TIMEOUT_B: Schema.Struct({ type: Schema.Literal("POLL_TIMEOUT_B") }),
      SET_ARCHIVED: Schema.Struct({ type: Schema.Literal("SET_ARCHIVED") }),
      SET_BUSY: Schema.Struct({ type: Schema.Literal("SET_BUSY") }),
      SET_SNOOZED: Schema.Struct({ type: Schema.Literal("SET_SNOOZED") }),
    },
    input: Schema.Struct({}),
  },
}).createMachine({
  context: () => ({
    blocker: "none",
    checkpointKeys: [],
    createdCount: 0,
    lastDelivery: "none",
    provider: "claudeAgent",
    sendCount: 0,
    settleCount: 0,
    settled: false,
    threadExists: false,
    unsettleCount: 0,
  }),
  id: "inboxReconciliation",
  initial: "absent",
  states: {
    absent: {
      on: {
        POLL_ADD_A: ({ context }) => ({
          context: {
            ...context,
            checkpointKeys: ["a"],
            createdCount: context.createdCount + 1,
            lastDelivery: "sent" as const,
            sendCount: context.sendCount + 1,
            settled: false,
            threadExists: true,
          },
          target: "ready",
        }),
        POLL_EMPTY: ({ context }) => ({
          context: {
            ...context,
            lastDelivery: "unchanged" as const,
          },
          target: "absent",
        }),
      },
    },
    blocked_pending_in_flight: {
      on: {
        CLEAR_BLOCKER: ({ context }) => ({
          context: { ...context, blocker: "none" as const },
          target: "pending_in_flight",
        }),
        EXTERNAL_SETTLE: ({ context }) =>
          context.settled
            ? undefined
            : {
                context: { ...context, settled: true },
                target: "blocked_pending_in_flight",
              },
        FINISH_PENDING_OK: { target: "blocked_pending_ok" },
        FINISH_PENDING_QUOTA: { target: "blocked_pending_quota" },
        POLL_ADD_B: ({ context }) => ({
          context: { ...context, lastDelivery: "deferred" as const },
          target: "blocked_pending_in_flight",
        }),
        POLL_EMPTY: ({ context }) => ({
          context: { ...context, lastDelivery: "deferred" as const },
          target: "blocked_pending_in_flight",
        }),
      },
    },
    blocked_pending_ok: {
      on: {
        CLEAR_BLOCKER: ({ context }) => ({
          context: { ...context, blocker: "none" as const },
          target: "pending_ok",
        }),
        EXTERNAL_SETTLE: ({ context }) =>
          context.settled
            ? undefined
            : {
                context: { ...context, settled: true },
                target: "blocked_pending_ok",
              },
        POLL_ADD_B: ({ context }) => ({
          context: { ...context, lastDelivery: "deferred" as const },
          target: "blocked_pending_ok",
        }),
        POLL_EMPTY: ({ context }) => ({
          context: { ...context, lastDelivery: "deferred" as const },
          target: "blocked_pending_ok",
        }),
      },
    },
    blocked_pending_quota: {
      on: {
        CLEAR_BLOCKER: ({ context }) => ({
          context: { ...context, blocker: "none" as const },
          target: "pending_quota",
        }),
        EXTERNAL_SETTLE: ({ context }) =>
          context.settled
            ? undefined
            : {
                context: { ...context, settled: true },
                target: "blocked_pending_quota",
              },
        POLL_ADD_B: ({ context }) => ({
          context: { ...context, lastDelivery: "deferred" as const },
          target: "blocked_pending_quota",
        }),
        POLL_EMPTY: ({ context }) => ({
          context: { ...context, lastDelivery: "deferred" as const },
          target: "blocked_pending_quota",
        }),
      },
    },
    blocked_ready: {
      on: {
        CLEAR_BLOCKER: ({ context }) => ({
          context: { ...context, blocker: "none" as const },
          target: "ready",
        }),
        EXTERNAL_SETTLE: ({ context }) =>
          context.settled
            ? undefined
            : {
                context: { ...context, settled: true },
                target: "blocked_ready",
              },
        POLL_ADD_B: ({ context }) => ({
          context: { ...context, lastDelivery: "deferred" as const },
          target: "blocked_ready",
        }),
        POLL_EMPTY: ({ context }) => ({
          context: {
            ...context,
            lastDelivery:
              context.checkpointKeys.length === 0
                ? ("unchanged" as const)
                : ("deferred" as const),
          },
          target: "blocked_ready",
        }),
      },
    },
    pending_in_flight: {
      on: {
        EXTERNAL_SETTLE: ({ context }) =>
          context.settled
            ? undefined
            : {
                context: { ...context, settled: true },
                target: "pending_in_flight",
              },
        FINISH_PENDING_OK: { target: "pending_ok" },
        FINISH_PENDING_QUOTA: { target: "pending_quota" },
        POLL_ADD_B: ({ context }) => ({
          context: { ...context, lastDelivery: "deferred" as const },
          target: "pending_in_flight",
        }),
        SET_ARCHIVED: ({ context }) => ({
          context: { ...context, blocker: "archived" as const },
          target: "blocked_pending_in_flight",
        }),
        SET_BUSY: ({ context }) => ({
          context: { ...context, blocker: "busy" as const },
          target: "blocked_pending_in_flight",
        }),
        SET_SNOOZED: ({ context }) => ({
          context: { ...context, blocker: "snoozed" as const },
          target: "blocked_pending_in_flight",
        }),
      },
    },
    pending_ok: {
      on: {
        POLL_ADD_B: ({ context }) => ({
          context: {
            ...context,
            checkpointKeys: ["a", "b"],
            lastDelivery: "unchanged" as const,
          },
          target: "ready",
        }),
      },
    },
    pending_quota: {
      on: {
        POLL_ADD_B: ({ context }) => ({
          context: {
            ...context,
            checkpointKeys: ["a", "b"],
            lastDelivery: "sent" as const,
            provider: nextProvider(context.provider),
            sendCount: context.sendCount + 1,
            settled: false,
            unsettleCount: context.settled
              ? context.unsettleCount + 1
              : context.unsettleCount,
          },
          target: "ready",
        }),
      },
    },
    ready: {
      on: {
        EXTERNAL_SETTLE: ({ context }) =>
          context.settled
            ? undefined
            : {
                context: {
                  ...context,
                  settled: true,
                },
                target: "ready",
              },
        POLL_ADD_A: ({ context }) => {
          const added = !context.checkpointKeys.includes("a");
          if (!added) {
            return {
              context: {
                ...context,
                checkpointKeys: ["a"],
                lastDelivery: "unchanged" as const,
              },
              target: "ready",
            };
          }
          return {
            context: {
              ...context,
              checkpointKeys: ["a"],
              lastDelivery: "sent" as const,
              sendCount: context.sendCount + 1,
              settled: false,
              unsettleCount: context.settled
                ? context.unsettleCount + 1
                : context.unsettleCount,
            },
            target: "ready",
          };
        },
        POLL_ADD_B: ({ context }) => {
          const added = !context.checkpointKeys.includes("b");
          if (!added) {
            return {
              context: {
                ...context,
                lastDelivery: "unchanged" as const,
              },
              target: "ready",
            };
          }
          return {
            context: {
              ...context,
              checkpointKeys: ["a", "b"],
              lastDelivery: "sent" as const,
              sendCount: context.sendCount + 1,
              settled: false,
              unsettleCount: context.settled
                ? context.unsettleCount + 1
                : context.unsettleCount,
            },
            target: "ready",
          };
        },
        POLL_EMPTY: ({ context }) => {
          if (context.checkpointKeys.length === 0) {
            return {
              context: {
                ...context,
                lastDelivery: "unchanged" as const,
              },
              target: "ready",
            };
          }
          return {
            context: {
              ...context,
              checkpointKeys: [],
              lastDelivery: "settled" as const,
              settleCount: context.settled
                ? context.settleCount
                : context.settleCount + 1,
              settled: true,
            },
            target: "ready",
          };
        },
        POLL_QUOTA_B: ({ context }) =>
          context.checkpointKeys.includes("b")
            ? undefined
            : {
                context: {
                  ...context,
                  checkpointKeys: ["a", "b"],
                  lastDelivery: "sent" as const,
                  provider: nextProvider(context.provider),
                  sendCount: context.sendCount + 2,
                  settled: false,
                  unsettleCount: context.settled
                    ? context.unsettleCount + 1
                    : context.unsettleCount,
                },
                target: "ready",
              },
        POLL_SAME_A: ({ context }) =>
          context.checkpointKeys.includes("a")
            ? {
                context: {
                  ...context,
                  checkpointKeys: ["a"],
                  lastDelivery: "unchanged" as const,
                },
                target: "ready",
              }
            : undefined,
        POLL_TIMEOUT_B: ({ context }) =>
          context.checkpointKeys.includes("b")
            ? undefined
            : {
                context: {
                  ...context,
                  checkpointKeys: ["a", "b"],
                  lastDelivery: "pending" as const,
                  sendCount: context.sendCount + 1,
                  settled: false,
                  unsettleCount: context.settled
                    ? context.unsettleCount + 1
                    : context.unsettleCount,
                },
                target: "pending_in_flight",
              },
        SET_ARCHIVED: ({ context }) => ({
          context: { ...context, blocker: "archived" as const },
          target: "blocked_ready",
        }),
        SET_BUSY: ({ context }) => ({
          context: { ...context, blocker: "busy" as const },
          target: "blocked_ready",
        }),
        SET_SNOOZED: ({ context }) => ({
          context: { ...context, blocker: "snoozed" as const },
          target: "blocked_ready",
        }),
      },
    },
  },
});

export function projectInboxSnapshot(snapshot: {
  readonly context: InboxModelContext;
}): ObservedInboxState {
  return {
    archived: snapshot.context.blocker === "archived",
    blocker: snapshot.context.blocker,
    createdCount: snapshot.context.createdCount,
    lastDelivery: snapshot.context.lastDelivery,
    provider: snapshot.context.provider,
    sendCount: snapshot.context.sendCount,
    settleCount: snapshot.context.settleCount,
    settled: snapshot.context.settled,
    threadExists: snapshot.context.threadExists,
    unsettleCount: snapshot.context.unsettleCount,
  };
}

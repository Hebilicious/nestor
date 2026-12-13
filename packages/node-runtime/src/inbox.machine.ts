import { setupEffect } from "@xstate/effect";
import { Schema } from "effect";
import { initialTransition, transition } from "xstate";

export const InboxThread = Schema.Struct({
  runtimeMode: Schema.String,
  projectId: Schema.String,
  worktreePath: Schema.NullOr(Schema.String),
  providerInstanceId: Schema.String,
  latestRunId: Schema.NullOr(Schema.String),
  activeRunId: Schema.NullOr(Schema.String),
  archived: Schema.Boolean,
  pendingRequestCount: Schema.Int,
  settled: Schema.Boolean,
  snoozed: Schema.Boolean,
  status: Schema.String,
});
const Poll = Schema.Struct({
  type: Schema.Literal("POLL"),
  thread: Schema.NullOr(InboxThread),
  pending: Schema.Boolean,
  added: Schema.Boolean,
  migratingRun: Schema.NullOr(Schema.String),
});
const machine = setupEffect({
  schemas: {
    input: Schema.Struct({}),
    context: Schema.Struct({}),
    events: { POLL: Poll },
  },
}).createMachine({
  id: "projectInbox",
  initial: "inspect",
  context: () => ({}),
  states: {
    inspect: {
      on: {
        POLL: ({ event: { thread, added, pending, migratingRun } }) => {
          if (thread === null) {
            return { target: added ? "create" : "quiet" };
          }
          if (
            thread.archived ||
            thread.snoozed ||
            thread.activeRunId !== null ||
            (thread.pendingRequestCount > 0 &&
              !(
                thread.runtimeMode === "approval-required" &&
                thread.status === "interrupted" &&
                migratingRun !== null &&
                migratingRun === thread.latestRunId
              )) ||
            ![
              "completed",
              "idle",
              "failed",
              "interrupted",
              "cancelled",
              "rolled_back",
            ].includes(thread.status)
          ) {
            return { target: "defer" };
          }
          if (added) {
            return { target: thread.settled ? "wake" : "notify" };
          }
          return { target: !pending && !thread.settled ? "settle" : "quiet" };
        },
      },
    },
    create: { type: "final" },
    wake: { type: "final" },
    notify: { type: "final" },
    quiet: { type: "final" },
    settle: { type: "final" },
    defer: { type: "final" },
  },
});

export function inboxAction(
  thread: typeof InboxThread.Type | null,
  previous: readonly string[],
  current: readonly string[],
  migratingRun: string | null = null
) {
  const [start] = initialTransition(machine, {});
  const [result] = transition(machine, start, {
    type: "POLL",
    migratingRun,
    thread,
    pending: current.length > 0,
    added: current.some((key) => !previous.includes(key)),
  });
  return result.value;
}

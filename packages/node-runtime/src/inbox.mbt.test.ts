import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";

import { setupEffect } from "@xstate/effect";
import { assertTestCoverage } from "@xstate/test/paths";
import { Effect, Layer, Predicate, Schema } from "effect";

import {
  createEffectSut,
  runTestPaths,
  testEffect,
} from "../../../features/support/vitest-adapter.ts";
import { CommandRunner } from "./command-runner.ts";
import { inboxAction } from "./inbox.machine.ts";
import type { InboxThread } from "./inbox.machine.ts";
import { deliverBriefing } from "./t3-mcp-client.ts";

const FakeMcpRequestSchema = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.optionalKey(Schema.Number),
    method: Schema.String,
    params: Schema.optionalKey(
      Schema.Struct({
        arguments: Schema.optionalKey(Schema.JsonObject),
        name: Schema.optionalKey(Schema.String),
      })
    ),
  })
);
// BOUNDARY: Decode JSON-RPC requests received by the fake T3 MCP HTTP server in tests.
const decodeFakeMcpRequest = Schema.decodeUnknownSync(FakeMcpRequestSchema);

function toRequestUrl(input: RequestInfo | URL): string {
  if (input instanceof Request) {
    return input.url;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input;
}

const ThreadBlockerSchema = Schema.Literals([
  "none",
  "busy",
  "snoozed",
  "archived",
]);
type ThreadBlocker = typeof ThreadBlockerSchema.Type;

const InboxDeliveryOutcomeSchema = Schema.Literals([
  "none",
  "unchanged",
  "sent",
  "settled",
  "deferred",
  "pending",
]);
type InboxDeliveryOutcome = typeof InboxDeliveryOutcomeSchema.Type;

interface ObservedInboxState {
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

const CANDIDATES = ["claudeAgent", "antigravity", "codex"].map((id) => ({
  family: id,
  model: id,
  options: {},
  provider: id,
}));

const createInboxHarness = Effect.fn("createInboxHarness")(function* () {
  const directory = yield* Effect.acquireRelease(
    Effect.promise(async () => {
      const baseTmp = path.join(import.meta.dirname, "../../../.tmp");
      await mkdir(baseTmp, { recursive: true });
      return await mkdtemp(path.join(baseTmp, "inbox-mbt-"));
    }),
    (dir) =>
      Effect.promise(async () => {
        await rm(dir, { force: true, recursive: true });
      })
  );

  let threadExists = false;
  let settled = false;
  let snoozed = false;
  let archived = false;
  let busy = false;
  let provider = "claudeAgent";
  let idleStatus = "completed";
  let failureText: string | null = null;
  let nextWaitTimedOut = false;
  const queuedWaitErrors: string[] = [];

  let createdCount = 0;
  let sendCount = 0;
  let settleCount = 0;
  let unsettleCount = 0;
  let lastDelivery: InboxDeliveryOutcome = "none";

  const handleMcpToolCall = (
    name: string,
    args: Schema.JsonObject | undefined
  ): Schema.JsonObject => {
    switch (name) {
      case "t3_project_list": {
        return {
          content: [],
          structuredContent: {
            nextCursor: null,
            projects: [{ id: "project-1", workspaceRoot: "/fixture/project" }],
          },
        };
      }
      case "t3_thread_launch": {
        threadExists = true;
        createdCount += 1;
        return {
          content: [],
          structuredContent: { threadId: "inbox-thread-1" },
        };
      }
      case "t3_thread_read": {
        return {
          content: [],
          structuredContent: {
            items:
              failureText === null
                ? []
                : [
                    {
                      runId: "briefing-run",
                      text: failureText,
                      title: null,
                      type: "error",
                    },
                  ],
            thread: {
              activeRunId: busy ? "active-run" : null,
              archived,
              latestRunId: "briefing-run",
              pendingRequestCount: 0,
              projectId: "project-1",
              providerInstanceId: provider,
              runtimeMode: "full-access",
              settled,
              snoozed,
              status: busy ? "running" : idleStatus,
              worktreePath: null,
            },
          },
        };
      }
      case "t3_thread_organize": {
        if (args?.action === "settle") {
          settled = true;
          settleCount += 1;
        } else if (args?.action === "unsettle") {
          settled = false;
          unsettleCount += 1;
        }
        return {
          content: [],
          structuredContent: { runId: "briefing-run" },
        };
      }
      case "t3_thread_configure": {
        const selection = args?.modelSelection;
        assert.ok(
          Predicate.hasProperty(selection, "instanceId") &&
            Predicate.isString(selection.instanceId)
        );
        provider = selection.instanceId;
        return { content: [] };
      }
      case "t3_thread_send": {
        sendCount += 1;
        return {
          content: [],
          structuredContent: { runId: "briefing-run" },
        };
      }
      case "t3_thread_wait": {
        failureText = queuedWaitErrors.shift() ?? null;
        idleStatus = failureText === null ? "completed" : "failed";
        const timedOut = nextWaitTimedOut;
        nextWaitTimedOut = false;
        return {
          content: [],
          structuredContent: {
            runId: "briefing-run",
            status: idleStatus,
            timedOut,
          },
        };
      }
      default: {
        throw new Error(`Unexpected T3 MCP tool call: ${name}`);
      }
    }
  };

  const fetchFn: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(toRequestUrl(input), init);
    if (req.method === "DELETE") {
      return new Response("", { status: 204 });
    }
    const parsed = decodeFakeMcpRequest(await req.text());
    if (parsed.method === "initialize") {
      return Response.json(
        {
          id: parsed.id ?? 1,
          jsonrpc: "2.0",
          result: {
            capabilities: {},
            protocolVersion: "2025-06-18",
          },
        },
        {
          headers: { "mcp-session-id": "inbox-mbt-session" },
          status: 200,
        }
      );
    }
    if (parsed.method === "notifications/initialized") {
      return new Response("", { status: 202 });
    }
    const result = handleMcpToolCall(
      parsed.params?.name ?? "",
      parsed.params?.arguments
    );
    return Response.json(
      { id: parsed.id ?? 2, jsonrpc: "2.0", result },
      { status: 200 }
    );
  };

  const runner = CommandRunner.of({
    run: ({ command, args }) => {
      if (command === "git") {
        const root = args[1] ?? "";
        return Effect.succeed({
          exitCode: 0,
          stderr: "",
          stdout: args.includes("rev-parse")
            ? root
            : "git@github.com:owner/project.git",
        });
      }
      return Effect.succeed({
        exitCode: 0,
        stderr: "",
        stdout: "Issued MCP client session mbt local\nToken: mbt-token\n",
      });
    },
  });

  const poll = (
    keys: readonly string[],
    options?: {
      readonly quotaFailOnce?: boolean;
      readonly timeout?: boolean;
    }
  ) =>
    Effect.gen(function* () {
      if (options?.quotaFailOnce === true) {
        queuedWaitErrors.push("HTTP 429 rate limit exceeded");
      }
      if (options?.timeout === true) {
        nextWaitTimedOut = true;
      }
      const delivery = yield* deliverBriefing(
        runner,
        {
          baseDir: "/fixture",
          fetch: fetchFn,
          mcpUrl: "http://localhost:9000/mcp",
          t3BinPath: "t3",
        },
        {
          blueprint: "nuxt-module",
          candidates: CANDIDATES,
          decisions: keys.map((key) => ({ key, line: `Decision ${key}` })),
          directory,
          effectiveTier: "maintenance",
          repo: "owner/project",
          reposRoot: "/fixture",
        }
      ).pipe(Effect.orDie);
      if (
        delivery === "unchanged" ||
        delivery === "sent" ||
        delivery === "settled" ||
        delivery === "deferred" ||
        delivery === "pending"
      ) {
        lastDelivery = delivery;
      }
    });

  const setBlocker = (blocker: ThreadBlocker) =>
    Effect.sync(() => {
      busy = blocker === "busy";
      snoozed = blocker === "snoozed";
      archived = blocker === "archived";
    });

  const settleExternally = () =>
    Effect.sync(() => {
      settled = true;
    });

  const finishPendingRun = (quotaError: boolean) =>
    Effect.sync(() => {
      failureText = quotaError ? "429 Too Many Requests" : null;
      idleStatus = quotaError ? "failed" : "completed";
    });

  const currentBlocker = (): ThreadBlocker => {
    if (archived) {
      return "archived";
    }
    if (snoozed) {
      return "snoozed";
    }
    if (busy) {
      return "busy";
    }
    return "none";
  };

  const read = (): Effect.Effect<ObservedInboxState> =>
    Effect.sync(() => ({
      archived,
      blocker: currentBlocker(),
      createdCount,
      lastDelivery,
      provider,
      sendCount,
      settleCount,
      settled,
      threadExists,
      unsettleCount,
    }));

  return {
    finishPendingRun,
    poll,
    read,
    setBlocker,
    settleExternally,
  };
});

const InboxModelContextSchema = Schema.Struct({
  blocker: ThreadBlockerSchema,
  checkpointKeys: Schema.Array(Schema.String),
  createdCount: Schema.Int,
  hasPending: Schema.Boolean,
  lastDelivery: InboxDeliveryOutcomeSchema,
  pendingQuotaFailed: Schema.Boolean,
  provider: Schema.String,
  sendCount: Schema.Int,
  settleCount: Schema.Int,
  settled: Schema.Boolean,
  threadExists: Schema.Boolean,
  unsettleCount: Schema.Int,
});
type InboxModelContext = typeof InboxModelContextSchema.Type;

function nextProvider(current: string): string {
  return current === "claudeAgent" ? "antigravity" : "claudeAgent";
}

const inboxReconciliationModel = setupEffect({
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
    hasPending: false,
    lastDelivery: "none",
    pendingQuotaFailed: false,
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
    blocked: {
      on: {
        CLEAR_BLOCKER: ({ context }) => ({
          context: {
            ...context,
            blocker: "none" as const,
          },
          target: context.hasPending ? "pending_run" : "ready",
        }),
        POLL_ADD_B: ({ context }) => ({
          context: {
            ...context,
            lastDelivery: "deferred" as const,
          },
          target: "blocked",
        }),
        POLL_EMPTY: ({ context }) => ({
          context: {
            ...context,
            lastDelivery:
              !context.hasPending && context.checkpointKeys.length === 0
                ? ("unchanged" as const)
                : ("deferred" as const),
          },
          target: "blocked",
        }),
      },
    },
    pending_run: {
      on: {
        FINISH_PENDING_OK: ({ context }) => ({
          context: {
            ...context,
            pendingQuotaFailed: false,
          },
          target: "pending_settled_wait",
        }),
        FINISH_PENDING_QUOTA: ({ context }) => ({
          context: {
            ...context,
            pendingQuotaFailed: true,
          },
          target: "pending_settled_wait",
        }),
        SET_ARCHIVED: ({ context }) => ({
          context: {
            ...context,
            blocker: "archived" as const,
          },
          target: "blocked",
        }),
        SET_BUSY: ({ context }) => ({
          context: {
            ...context,
            blocker: "busy" as const,
          },
          target: "blocked",
        }),
        SET_SNOOZED: ({ context }) => ({
          context: {
            ...context,
            blocker: "snoozed" as const,
          },
          target: "blocked",
        }),
      },
    },
    pending_settled_wait: {
      on: {
        POLL_ADD_B: ({ context }) => {
          if (context.pendingQuotaFailed) {
            return {
              context: {
                ...context,
                checkpointKeys: ["a", "b"],
                hasPending: false,
                lastDelivery: "sent" as const,
                pendingQuotaFailed: false,
                provider: nextProvider(context.provider),
                sendCount: context.sendCount + 1,
                settled: false,
                unsettleCount: context.settled
                  ? context.unsettleCount + 1
                  : context.unsettleCount,
              },
              target: "ready",
            };
          }
          return {
            context: {
              ...context,
              checkpointKeys: ["a", "b"],
              hasPending: false,
              lastDelivery: "unchanged" as const,
              pendingQuotaFailed: false,
            },
            target: "ready",
          };
        },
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
                  hasPending: true,
                  lastDelivery: "pending" as const,
                  sendCount: context.sendCount + 1,
                  settled: false,
                  unsettleCount: context.settled
                    ? context.unsettleCount + 1
                    : context.unsettleCount,
                },
                target: "pending_run",
              },
        SET_ARCHIVED: ({ context }) => ({
          context: { ...context, blocker: "archived" as const },
          target: "blocked",
        }),
        SET_BUSY: ({ context }) => ({
          context: { ...context, blocker: "busy" as const },
          target: "blocked",
        }),
        SET_SNOOZED: ({ context }) => ({
          context: { ...context, blocker: "snoozed" as const },
          target: "blocked",
        }),
      },
    },
  },
});

function createInboxSut() {
  return createEffectSut(inboxReconciliationModel, {
    create: () =>
      Effect.gen(function* () {
        const harness = yield* createInboxHarness();
        return {
          read: () => harness.read(),
          send: (event) => {
            switch (event.type) {
              case "CLEAR_BLOCKER": {
                return harness.setBlocker("none");
              }
              case "EXTERNAL_SETTLE": {
                return harness.settleExternally();
              }
              case "FINISH_PENDING_OK": {
                return harness.finishPendingRun(false);
              }
              case "FINISH_PENDING_QUOTA": {
                return harness.finishPendingRun(true);
              }
              case "POLL_ADD_A": {
                return harness.poll(["a"]);
              }
              case "POLL_ADD_B": {
                return harness.poll(["a", "b"]);
              }
              case "POLL_EMPTY": {
                return harness.poll([]);
              }
              case "POLL_QUOTA_B": {
                return harness.poll(["a", "b"], { quotaFailOnce: true });
              }
              case "POLL_SAME_A": {
                return harness.poll(["a"]);
              }
              case "POLL_TIMEOUT_B": {
                return harness.poll(["a", "b"], { timeout: true });
              }
              case "SET_ARCHIVED": {
                return harness.setBlocker("archived");
              }
              case "SET_BUSY": {
                return harness.setBlocker("busy");
              }
              case "SET_SNOOZED": {
                return harness.setBlocker("snoozed");
              }
              default: {
                const exhaustive: never = event;
                return Effect.die(
                  new Error(`Unhandled event: ${String(exhaustive)}`)
                );
              }
            }
          },
        };
      }),
    layer: () => Layer.empty,
    projectModel: (snapshot): ObservedInboxState => ({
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
    }),
  });
}

function assertInboxInvariants({
  snapshot,
}: {
  readonly snapshot: { readonly context: InboxModelContext };
}) {
  assert.ok(snapshot.context.createdCount <= 1);
  if (!snapshot.context.threadExists) {
    assert.equal(snapshot.context.sendCount, 0);
    assert.equal(snapshot.context.settleCount, 0);
    assert.equal(snapshot.context.unsettleCount, 0);
  }
}

testEffect(
  "deliverBriefing reconciles real checkpoints and MCP thread state across settle/wake and mid-run snoozed/archived/settled mutations",
  () =>
    Effect.gen(function* () {
      const { coverage } = yield* runTestPaths(inboxReconciliationModel, {
        cover: {
          requirements: {
            "archived thread defers settle mid-run then settles once unarchived":
              [
                ({ event }) => event.type === "POLL_ADD_A",
                ({ event }) => event.type === "SET_ARCHIVED",
                ({ event, snapshot }) =>
                  event.type === "POLL_EMPTY" &&
                  snapshot.context.lastDelivery === "deferred",
                ({ event }) => event.type === "CLEAR_BLOCKER",
                ({ event, snapshot }) =>
                  event.type === "POLL_EMPTY" &&
                  snapshot.context.lastDelivery === "settled",
              ],
            "empty poll before creation does nothing then create, narrow, settle, and wake":
              [
                ({ event }) => event.type === "POLL_EMPTY",
                ({ event }) => event.type === "POLL_ADD_A",
                ({ event }) => event.type === "POLL_ADD_B",
                ({ event }) => event.type === "POLL_SAME_A",
                ({ event }) => event.type === "POLL_EMPTY",
                ({ event, snapshot }) =>
                  event.type === "POLL_ADD_A" &&
                  snapshot.context.unsettleCount === 1,
              ],
            "externally settled thread skips redundant settle when cleared": [
              ({ event }) => event.type === "POLL_ADD_A",
              ({ event }) => event.type === "EXTERNAL_SETTLE",
              ({ event, snapshot }) =>
                event.type === "POLL_EMPTY" &&
                snapshot.context.settleCount === 0 &&
                snapshot.context.lastDelivery === "settled",
            ],
            "externally settled thread wakes on new decision": [
              ({ event }) => event.type === "POLL_ADD_A",
              ({ event }) => event.type === "EXTERNAL_SETTLE",
              ({ event, snapshot }) =>
                event.type === "POLL_ADD_B" &&
                snapshot.context.unsettleCount === 1 &&
                !snapshot.context.settled &&
                snapshot.context.lastDelivery === "sent",
            ],
            "snoozed thread defers mid-run then delivers once unsnoozed": [
              ({ event }) => event.type === "POLL_ADD_A",
              ({ event }) => event.type === "SET_SNOOZED",
              ({ event, snapshot }) =>
                event.type === "POLL_ADD_B" &&
                snapshot.context.lastDelivery === "deferred",
              ({ event }) => event.type === "CLEAR_BLOCKER",
              ({ event, snapshot }) =>
                event.type === "POLL_ADD_B" &&
                snapshot.context.lastDelivery === "sent",
            ],
          },
        },
        input: {},
        invariant: assertInboxInvariants,
        stopWhen: (snapshot) => snapshot.context.sendCount >= 3,
        sut: createInboxSut(),
      });

      assertTestCoverage(coverage, {
        requirements: 1,
        sutComparisons: 1,
      });
    })
);

testEffect(
  "deliverBriefing handles immediate quota failover, mid-run pending deferral, and delayed timeout recovery",
  () =>
    Effect.gen(function* () {
      const { coverage } = yield* runTestPaths(inboxReconciliationModel, {
        cover: {
          requirements: {
            "immediate quota failure switches provider in same thread": [
              ({ event }) => event.type === "POLL_ADD_A",
              ({ event, snapshot }) =>
                event.type === "POLL_QUOTA_B" &&
                snapshot.context.provider === "antigravity" &&
                snapshot.context.createdCount === 1,
            ],
            "timed out run defers while busy then finishes cleanly without duplicate send":
              [
                ({ event }) => event.type === "POLL_ADD_A",
                ({ event }) => event.type === "POLL_TIMEOUT_B",
                ({ event }) => event.type === "SET_BUSY",
                ({ event, snapshot }) =>
                  event.type === "POLL_ADD_B" &&
                  snapshot.context.lastDelivery === "deferred",
                ({ event }) => event.type === "CLEAR_BLOCKER",
                ({ event }) => event.type === "FINISH_PENDING_OK",
                ({ event, snapshot }) =>
                  event.type === "POLL_ADD_B" &&
                  snapshot.context.lastDelivery === "unchanged",
              ],
            "timed out run defers while snoozed mid-run then recovers": [
              ({ event }) => event.type === "POLL_ADD_A",
              ({ event }) => event.type === "POLL_TIMEOUT_B",
              ({ event }) => event.type === "SET_SNOOZED",
              ({ event, snapshot }) =>
                event.type === "POLL_ADD_B" &&
                snapshot.context.lastDelivery === "deferred",
              ({ event }) => event.type === "CLEAR_BLOCKER",
              ({ event }) => event.type === "FINISH_PENDING_OK",
              ({ event, snapshot }) =>
                event.type === "POLL_ADD_B" &&
                snapshot.context.lastDelivery === "unchanged",
            ],
            "timed out run with delayed quota failure switches provider on next poll":
              [
                ({ event }) => event.type === "POLL_ADD_A",
                ({ event }) => event.type === "POLL_TIMEOUT_B",
                ({ event }) => event.type === "FINISH_PENDING_QUOTA",
                ({ event, snapshot }) =>
                  event.type === "POLL_ADD_B" &&
                  snapshot.context.provider === "antigravity" &&
                  snapshot.context.lastDelivery === "sent",
              ],
          },
        },
        input: {},
        invariant: assertInboxInvariants,
        stopWhen: (snapshot) => snapshot.context.sendCount >= 4,
        sut: createInboxSut(),
      });

      assertTestCoverage(coverage, {
        requirements: 1,
        sutComparisons: 1,
      });
    })
);

testEffect(
  "inboxAction covers every decision action across null, active, settled, snoozed, archived, busy, approval, and legacy-migration threads",
  () =>
    Effect.sync(() => {
      const baseThread: typeof InboxThread.Type = {
        activeRunId: null,
        archived: false,
        latestRunId: "run-1",
        pendingRequestCount: 0,
        projectId: "proj-1",
        providerInstanceId: "claudeAgent",
        runtimeMode: "full-access",
        settled: false,
        snoozed: false,
        status: "completed",
        worktreePath: null,
      };

      const seen = new Set<string>();
      const expectAction = (
        expected: string,
        thread: typeof baseThread | null,
        previous: readonly string[],
        current: readonly string[],
        migratingRun: string | null = null
      ) => {
        const actual = inboxAction(thread, previous, current, migratingRun);
        assert.equal(actual, expected);
        seen.add(actual);
      };

      expectAction("quiet", null, [], []);
      expectAction("create", null, [], ["a"]);
      expectAction("notify", baseThread, ["a"], ["a", "b"]);
      expectAction("quiet", baseThread, ["a", "b"], ["a"]);
      expectAction("settle", baseThread, ["a"], []);
      expectAction("wake", { ...baseThread, settled: true }, [], ["a"]);
      expectAction("quiet", { ...baseThread, settled: true }, ["a"], []);
      expectAction("defer", { ...baseThread, archived: true }, [], ["a"]);
      expectAction("defer", { ...baseThread, snoozed: true }, [], ["a"]);
      expectAction("defer", { ...baseThread, activeRunId: "run-2" }, [], ["a"]);
      expectAction(
        "defer",
        { ...baseThread, pendingRequestCount: 1 },
        [],
        ["a"]
      );
      expectAction("defer", { ...baseThread, status: "running" }, [], ["a"]);
      expectAction(
        "notify",
        {
          ...baseThread,
          latestRunId: "legacy-run",
          pendingRequestCount: 2,
          runtimeMode: "approval-required",
          status: "interrupted",
        },
        [],
        ["a"],
        "legacy-run"
      );

      assert.deepEqual([...seen].toSorted(), [
        "create",
        "defer",
        "notify",
        "quiet",
        "settle",
        "wake",
      ]);
    })
);

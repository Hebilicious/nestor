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

type RemoteRunState =
  | { readonly kind: "idle" }
  | { readonly kind: "in_flight" }
  | { readonly kind: "completed" }
  | { readonly kind: "failed_quota"; readonly message: string };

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
  let blocker: ThreadBlocker = "none";
  let provider = "claudeAgent";
  let remoteRun: RemoteRunState = { kind: "idle" };
  let nextWaitTimedOut = false;
  const queuedWaitErrors: string[] = [];

  let createdCount = 0;
  let sendCount = 0;
  let settleCount = 0;
  let unsettleCount = 0;
  let lastDelivery: InboxDeliveryOutcome = "none";

  const readThreadPayload = (): Schema.JsonObject => {
    const isRunning = blocker === "busy" || remoteRun.kind === "in_flight";
    let status = "completed";
    if (isRunning) {
      status = "running";
    } else if (remoteRun.kind === "failed_quota") {
      status = "failed";
    }
    const items =
      remoteRun.kind === "failed_quota"
        ? [
            {
              runId: "briefing-run",
              text: remoteRun.message,
              title: null,
              type: "error",
            },
          ]
        : [];
    return {
      content: [],
      structuredContent: {
        items,
        thread: {
          activeRunId: isRunning ? "active-run" : null,
          archived: blocker === "archived",
          latestRunId: "briefing-run",
          pendingRequestCount: 0,
          projectId: "project-1",
          providerInstanceId: provider,
          runtimeMode: "full-access",
          settled,
          snoozed: blocker === "snoozed",
          status,
          worktreePath: null,
        },
      },
    };
  };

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
        return readThreadPayload();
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
        remoteRun = { kind: "in_flight" };
        return {
          content: [],
          structuredContent: { runId: "briefing-run" },
        };
      }
      case "t3_thread_wait": {
        const timedOut = nextWaitTimedOut;
        nextWaitTimedOut = false;
        if (timedOut) {
          remoteRun = { kind: "in_flight" };
          return {
            content: [],
            structuredContent: {
              runId: "briefing-run",
              status: "running",
              timedOut: true,
            },
          };
        }
        const failureText = queuedWaitErrors.shift() ?? null;
        remoteRun =
          failureText === null
            ? { kind: "completed" }
            : { kind: "failed_quota", message: failureText };
        return {
          content: [],
          structuredContent: {
            runId: "briefing-run",
            status: failureText === null ? "completed" : "failed",
            timedOut: false,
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

  const setBlocker = (nextBlocker: ThreadBlocker) =>
    Effect.sync(() => {
      blocker = nextBlocker;
    });

  const settleExternally = () =>
    Effect.sync(() => {
      settled = true;
    });

  const finishPendingRun = (quotaError: boolean) =>
    Effect.sync(() => {
      remoteRun = quotaError
        ? { kind: "failed_quota", message: "429 Too Many Requests" }
        : { kind: "completed" };
    });

  const read = (): Effect.Effect<ObservedInboxState> =>
    Effect.sync(() => ({
      archived: blocker === "archived",
      blocker,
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
  lastDelivery: InboxDeliveryOutcomeSchema,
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
  "deliverBriefing reconciles real checkpoints and MCP thread state across snoozed, archived, and external-settle mutations",
  () =>
    Effect.gen(function* () {
      const { coverage } = yield* runTestPaths(inboxReconciliationModel, {
        cover: {
          requirements: {
            "archived thread defers settle then settles once unarchived": [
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
            "snoozed thread defers delivery then delivers once unsnoozed": [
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
  "deliverBriefing reconciles timed-out in-flight runs across mid-run archival, snooze, external settlement, and quota failover",
  () =>
    Effect.gen(function* () {
      const { coverage } = yield* runTestPaths(inboxReconciliationModel, {
        cover: {
          requirements: {
            "in-flight run defers while still running then completes without duplicate send":
              [
                ({ event }) => event.type === "POLL_ADD_A",
                ({ event }) => event.type === "POLL_TIMEOUT_B",
                ({ event, snapshot }) =>
                  event.type === "POLL_ADD_B" &&
                  snapshot.context.lastDelivery === "deferred",
                ({ event }) => event.type === "FINISH_PENDING_OK",
                ({ event, snapshot }) =>
                  event.type === "POLL_ADD_B" &&
                  snapshot.context.lastDelivery === "unchanged",
              ],
            "timed out run archived mid-run stays deferred after run completes then reconciles once unarchived":
              [
                ({ event }) => event.type === "POLL_ADD_A",
                ({ event }) => event.type === "POLL_TIMEOUT_B",
                ({ event }) => event.type === "SET_ARCHIVED",
                ({ event }) => event.type === "FINISH_PENDING_OK",
                ({ event, snapshot }) =>
                  event.type === "POLL_ADD_B" &&
                  snapshot.context.lastDelivery === "deferred",
                ({ event }) => event.type === "CLEAR_BLOCKER",
                ({ event, snapshot }) =>
                  event.type === "POLL_ADD_B" &&
                  snapshot.context.lastDelivery === "unchanged",
              ],
            "timed out run externally settled mid-run wakes and fails over on delayed quota error":
              [
                ({ event }) => event.type === "POLL_ADD_A",
                ({ event }) => event.type === "POLL_TIMEOUT_B",
                ({ event }) => event.type === "EXTERNAL_SETTLE",
                ({ event }) => event.type === "FINISH_PENDING_QUOTA",
                ({ event, snapshot }) =>
                  event.type === "POLL_ADD_B" &&
                  snapshot.context.unsettleCount === 1 &&
                  !snapshot.context.settled &&
                  snapshot.context.provider === "antigravity" &&
                  snapshot.context.lastDelivery === "sent",
              ],
            "timed out run snoozed mid-run stays deferred after run completes then reconciles once unsnoozed":
              [
                ({ event }) => event.type === "POLL_ADD_A",
                ({ event }) => event.type === "POLL_TIMEOUT_B",
                ({ event }) => event.type === "SET_SNOOZED",
                ({ event }) => event.type === "FINISH_PENDING_OK",
                ({ event, snapshot }) =>
                  event.type === "POLL_ADD_B" &&
                  snapshot.context.lastDelivery === "deferred",
                ({ event }) => event.type === "CLEAR_BLOCKER",
                ({ event, snapshot }) =>
                  event.type === "POLL_ADD_B" &&
                  snapshot.context.lastDelivery === "unchanged",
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

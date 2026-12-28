import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";

import {
  NestorControlPlane,
  NestorStorageErrorSchema,
} from "@nestor/acidcat/nestor";
import type {
  ClaimedJob,
  ComplianceAuditOutput,
  ConfigGetOutput,
  DigestGetOutput,
  InventoryListOutput,
  DerivedTier,
  JobsReportInput,
  MetricsOverviewOutput,
} from "@nestor/acidcat/nestor";
import { Effect, Layer, Predicate, Result, Schema } from "effect";
import { vi } from "vite-plus/test";

import { activeProject } from "../../../features/support/project-inventory.ts";
import { testEffect } from "../../../features/support/vitest-adapter.ts";
import * as briefing from "./briefing.ts";
import { CommandRunner } from "./command-runner.ts";
import type { CommandOutput, CommandRunRequest } from "./command-runner.ts";
import {
  PullRequestInspector,
  githubCliPullRequestInspectorLayer,
  laptopOrchestratorFromHarnessLayer,
} from "./github-cli-inspector.ts";
import { OrchestratorHarness, buildCorrelationTag } from "./harness.ts";
import {
  OrchestratorAdapterErrorSchema,
  runPullCycle,
} from "./orchestrator-adapter.ts";
import type { T3CliAdapterConfig } from "./t3-cli-adapter.ts";
import { t3CliConfigFromEnv, t3CliHarnessLayer } from "./t3-cli-adapter.ts";
import { deliverBriefing } from "./t3-mcp-client.ts";

function makeClaimedJob(overrides: Partial<ClaimedJob> = {}): ClaimedJob {
  return {
    assignedModel: {
      family: "anthropic",
      model: "claude-opus-5-5",
      options: { effort: "medium" },
      provider: "claudeAgent",
    },
    attempts: 1,
    claimToken: "claim-tok-1",
    claimedUntil: "2026-12-09T01:00:00Z",
    clientRequestId: "nestor:gommage:issue:5:sha1:r1",
    headSha: "sha-initial",
    id: "job-issue-5",
    idempotencyKey: "Hebilicious/gommage:issue:5:sha-initial",
    implFamily: "anthropic",
    issueTrust: {
      authorAssociation: "OWNER",
      authorLogin: "Hebilicious",
      authorTrust: "owner",
      executionProfile: "unrestricted",
      gateStatus: "trusted_owner",
      ownerApproved: true,
    },
    kind: "issue",
    refNumber: 5,
    repo: "Hebilicious/gommage",
    reviewFamily: "openai",
    reviewModel: {
      family: "openai",
      model: "gpt-6.3-astra",
      options: { reasoningEffort: "low" },
      provider: "codex",
    },
    round: 1,
    summary: "Fix changelog generation",
    ...overrides,
  };
}

function unusedMethod() {
  return Effect.fail(
    NestorStorageErrorSchema.make({ reason: "Unused in T3 adapter test." })
  );
}

function mockNextJobId(input: JobsReportInput): string | null {
  if (input.outcome === "quota_limit") {
    return `${input.id}-fallback`;
  }
  if (input.outcome === "pr_opened") {
    return `${input.id}-review`;
  }
  return null;
}

function mockReportedStatus(
  input: JobsReportInput
): "done" | "queued" | "running" {
  if (input.outcome === "quota_limit") {
    return "queued";
  }
  if (input.outcome === "running") {
    return "running";
  }
  return "done";
}

function makeControlPlaneMock(
  initialJob: ClaimedJob | null,
  configEntries: ConfigGetOutput["entries"] = [],
  options: { readonly failConfigGet?: boolean } = {}
) {
  let job = initialJob;
  let claimCalls = 0;
  const reports: JobsReportInput[] = [];

  const layer = Layer.succeed(
    NestorControlPlane,
    NestorControlPlane.of({
      complianceAudit: (): Effect.Effect<ComplianceAuditOutput> =>
        Effect.succeed({ items: [] }),
      configGet: (input) =>
        options.failConfigGet === true
          ? Effect.fail(
              NestorStorageErrorSchema.make({
                reason: "Control plane config read unavailable.",
              })
            )
          : Effect.succeed({
              entries: input.key
                ? configEntries.filter((entry) => entry.key === input.key)
                : configEntries,
            }),
      configSet: unusedMethod,
      digestAck: () => Effect.succeed({ acknowledged: 0 }),
      digestGet: (): Effect.Effect<DigestGetOutput> =>
        Effect.succeed({ projects: [], totalItems: 0 }),
      inventoryList: (): Effect.Effect<InventoryListOutput> =>
        Effect.succeed({ items: [activeProject] }),
      inventorySync: unusedMethod,
      jobsApprove: unusedMethod,
      jobsClaim: () =>
        Effect.sync(() => {
          claimCalls += 1;
          const claimed = job;
          job = null;
          return { job: claimed };
        }),
      jobsReport: (input) =>
        Effect.sync(() => {
          reports.push(input);
          return {
            id: input.id,
            nextJobId: mockNextJobId(input),
            round: 1,
            status: mockReportedStatus(input),
          };
        }),
      metricsCollect: unusedMethod,
      metricsOverview: (): Effect.Effect<MetricsOverviewOutput> =>
        Effect.succeed({
          repos: [],
          series: [],
          totals: {
            activeRepos: 0,
            automergedCount: 0,
            downloads30d: 0,
            openIssues: 0,
            stars: 0,
          },
        }),
      policySet: unusedMethod,
      sweepRun: unusedMethod,
    })
  );

  return { getClaimCalls: () => claimCalls, layer, reports };
}

function makeFakeCommandRunner(
  handler: (request: CommandRunRequest) => CommandOutput
) {
  const calls: CommandRunRequest[] = [];
  const layer = Layer.succeed(
    CommandRunner,
    CommandRunner.of({
      run: (request) =>
        Effect.sync(() => {
          calls.push(request);
          return handler(request);
        }),
    })
  );
  return { calls, layer };
}

function makeLiveStackLayer(
  runnerLayer: Layer.Layer<CommandRunner>,
  cpLayer: Layer.Layer<NestorControlPlane>,
  configOverrides: Partial<T3CliAdapterConfig> = {}
) {
  const harnessLayer = t3CliHarnessLayer({
    baseDir: "/home/heb/.t3",
    maxWaitMs: 30_000,
    nodeBinary: "/usr/bin/node",
    pollIntervalMs: 1,
    readRuntimeStateFile: () =>
      Effect.fail(
        OrchestratorAdapterErrorSchema.make({
          message: "No runtime state configured in test",
        })
      ),
    t3BinPath: "/home/heb/GitHub/t3code/apps/server/src/bin.ts",
    t3Cwd: "/home/heb/GitHub/t3code",
    ...configOverrides,
  });
  const portLayer = laptopOrchestratorFromHarnessLayer({
    defaultBaseBranch: "main",
    reposRoot: "/home/heb/GitHub",
  }).pipe(
    Layer.provide(
      Layer.mergeAll(harnessLayer, githubCliPullRequestInspectorLayer)
    ),
    Layer.provide(runnerLayer)
  );
  return Layer.mergeAll(cpLayer, portLayer);
}

const FakeMcpRpcRequestSchema = Schema.fromJsonString(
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

function decodeFakeMcpRequest(bodyText: string) {
  return Schema.decodeUnknownSync(FakeMcpRpcRequestSchema)(bodyText);
}

interface RecordedT3McpCall {
  readonly args: Schema.JsonObject | undefined;
  readonly authorization: string | null;
  readonly method: string;
  readonly name: string | undefined;
}

function toFakeRequestUrl(input: RequestInfo | URL): string {
  if (input instanceof Request) {
    return input.url;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input;
}

function makeFakeT3McpFetch(
  onToolCall: (
    toolName: string,
    toolArgs: Schema.JsonObject | undefined
  ) => Schema.JsonObject,
  onInitialized?: () => Response
) {
  const calls: RecordedT3McpCall[] = [];
  const fetchFn: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(toFakeRequestUrl(input), init);
    const authorization = req.headers.get("authorization");
    if (req.method === "DELETE") {
      calls.push({
        args: undefined,
        authorization,
        method: "DELETE",
        name: undefined,
      });
      return new Response("", { status: 204 });
    }
    const bodyText = await req.text();
    const parsed = decodeFakeMcpRequest(bodyText);
    calls.push({
      args: parsed.params?.arguments,
      authorization,
      method: parsed.method,
      name: parsed.params?.name,
    });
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
          headers: {
            "mcp-session-id": "t3-mcp-session-1",
          },
          status: 200,
        }
      );
    }
    if (parsed.method === "notifications/initialized") {
      return onInitialized?.() ?? new Response("", { status: 202 });
    }
    const toolResult = onToolCall(
      parsed.params?.name ?? "",
      parsed.params?.arguments
    );
    return Response.json(
      {
        id: parsed.id ?? 2,
        jsonrpc: "2.0",
        result: toolResult,
      },
      { status: 200 }
    );
  };
  return { calls, fetchFn };
}

testEffect(
  "T3CliOrchestratorAdapter launches worktree thread with model flags, polls until PR opens, and reports outcomes",
  () =>
    Effect.gen(function* () {
      const job = makeClaimedJob();
      const cp = makeControlPlaneMock(job);
      let showCalls = 0;

      const runner = makeFakeCommandRunner((request) => {
        if (request.command === "gh" && request.args[0] === "api") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[1] === "thread" && request.args[2] === "list") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[1] === "thread" && request.args[2] === "start") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              projectId: "proj-1",
              runId: "run-1",
              threadId: "thread-new-1",
            }),
          };
        }
        if (request.args[1] === "thread" && request.args[2] === "show") {
          showCalls += 1;
          const statuses = ["preparing", "starting", "completed"] as const;
          const status =
            statuses[Math.min(showCalls - 1, statuses.length - 1)] ??
            "completed";
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              error: null,
              messages: [{ role: "assistant", text: "Opened PR #42 cleanly." }],
              thread: {
                link: "https://app.t3.codes/threads/env/thread-new-1",
                pendingRequestCount: 0,
                pullRequests: showCalls < 3 ? [] : [{ number: 42 }],
                status,
                threadId: "thread-new-1",
                title: "t3 thread",
              },
            }),
          };
        }
        return { exitCode: 1, stderr: "unexpected call", stdout: "" };
      });

      const cycle = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(makeLiveStackLayer(runner.layer, cp.layer))
      );

      assert.equal(cycle.action, "dispatched");
      if (cycle.action === "dispatched") {
        assert.equal(cycle.outcome, "pr_opened");
        assert.equal(cycle.threadRef, "thread-new-1");
        assert.equal(cycle.nextJobId, "job-issue-5-review");
      }

      const startCall = runner.calls.find(
        (call) => call.args[1] === "thread" && call.args[2] === "start"
      );
      assert.ok(startCall !== undefined);
      assert.equal(startCall.command, "/usr/bin/node");
      assert.equal(startCall.cwd, "/home/heb/GitHub/t3code");
      assert.ok(startCall.args.includes("--base-dir"));
      assert.ok(startCall.args.includes("/home/heb/.t3"));
      assert.ok(startCall.args.includes("--worktree"));
      assert.ok(startCall.args.includes("main"));
      assert.ok(startCall.args.includes("--provider"));
      assert.ok(startCall.args.includes("claudeAgent"));
      assert.ok(startCall.args.includes("--model"));
      assert.ok(startCall.args.includes("claude-opus-5-5"));
      assert.ok(startCall.args.includes("--option"));
      assert.ok(startCall.args.includes("effort=medium"));
      assert.ok(startCall.args.includes("/home/heb/GitHub/gommage"));

      assert.equal(showCalls, 3);
      assert.equal(cp.reports[0]?.outcome, "running");
      assert.equal(cp.reports[0]?.orchestratorRef, "thread-new-1");
      assert.equal(cp.reports[1]?.outcome, "pr_opened");
      assert.equal(cp.reports[1]?.refNumber, 42);
    })
);

testEffect(
  "T3CliOrchestratorAdapter maps quota errors to quota_limit and reconciles existing threads without spawning duplicates",
  () =>
    Effect.gen(function* () {
      const quotaJob = makeClaimedJob({ id: "job-quota" });
      const cpQuota = makeControlPlaneMock(quotaJob);
      const quotaRunner = makeFakeCommandRunner((request) => {
        if (request.command === "gh") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[2] === "list") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[2] === "start") {
          return {
            exitCode: 1,
            stderr: "429 usage limit exceeded for provider",
            stdout: "",
          };
        }
        return { exitCode: 1, stderr: "", stdout: "" };
      });

      const quotaCycle = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(makeLiveStackLayer(quotaRunner.layer, cpQuota.layer))
      );
      assert.equal(quotaCycle.action, "quota_limit");
      if (quotaCycle.action === "quota_limit") {
        assert.equal(quotaCycle.exhaustedProvider, "claudeAgent");
        assert.equal(quotaCycle.nextJobId, "job-quota-fallback");
      }

      const existingJob = makeClaimedJob({
        clientRequestId: "nestor:gommage:issue:99:r1",
        id: "job-reconcile-thread",
      });
      const cpThread = makeControlPlaneMock(existingJob);
      const correlationTag = buildCorrelationTag(existingJob.clientRequestId);
      const threadRunner = makeFakeCommandRunner((request) => {
        if (request.command === "gh") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[2] === "list") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify([
              {
                link: "https://app.t3.codes/threads/env/existing-thread-99",
                pendingRequestCount: 0,
                pullRequests: [],
                status: "running",
                threadId: "existing-thread-99",
                title: `Fix issue #99 [${correlationTag}]`,
              },
            ]),
          };
        }
        return { exitCode: 1, stderr: "should not launch", stdout: "" };
      });

      const reconcileCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(
        Effect.provide(makeLiveStackLayer(threadRunner.layer, cpThread.layer))
      );
      assert.equal(reconcileCycle.action, "reconciled_existing_thread");
      assert.equal(
        threadRunner.calls.some((call) => call.args[2] === "start"),
        false
      );
      assert.equal(cpThread.reports[0]?.outcome, "running");
      assert.equal(
        cpThread.reports[0]?.orchestratorRef,
        "https://app.t3.codes/threads/env/existing-thread-99"
      );

      const blockedJob = makeClaimedJob({
        clientRequestId: "nestor:gommage:issue:105:r1",
        id: "job-blocked-pending-input",
      });
      const cpBlocked = makeControlPlaneMock(blockedJob);
      let blockedShowCalls = 0;
      const blockedRunner = makeFakeCommandRunner((request) => {
        if (request.command === "gh" || request.args[2] === "list") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: "[]",
          };
        }
        if (request.args[2] === "start") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              projectId: "proj-1",
              runId: "run-blocked",
              threadId: "thread-blocked-1",
            }),
          };
        }
        if (request.args[2] === "show") {
          blockedShowCalls += 1;
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              error: null,
              messages: [
                { role: "assistant", text: "Need confirmation to continue." },
              ],
              thread: {
                link: "https://app.t3.codes/threads/env/thread-blocked-1",
                pendingRequestCount: 1,
                pullRequests: [],
                status: "running",
                threadId: "thread-blocked-1",
                title: "blocked thread",
              },
            }),
          };
        }
        return { exitCode: 1, stderr: "unexpected", stdout: "" };
      });

      const blockedCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(
        Effect.provide(makeLiveStackLayer(blockedRunner.layer, cpBlocked.layer))
      );
      assert.equal(blockedShowCalls, 1);
      assert.equal(blockedCycle.action, "dispatched");
      if (blockedCycle.action === "dispatched") {
        assert.equal(blockedCycle.outcome, "blocked");
      }
    })
);

testEffect(
  "gh external-PR gate fails closed without touching T3, and OrchestratorHarness accepts a second swappable harness",
  () =>
    Effect.gen(function* () {
      const externalPrJob = makeClaimedJob({
        id: "job-ext-pr",
        kind: "pr",
        refNumber: 77,
        summary: "Update docs",
      });
      const cpExt = makeControlPlaneMock(externalPrJob);
      const extRunner = makeFakeCommandRunner((request) => {
        if (
          request.command === "gh" &&
          request.args[0] === "api" &&
          request.args[1] === "repos/Hebilicious/gommage/pulls/77"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              author_association: "FIRST_TIME_CONTRIBUTOR",
              base: { repo: { full_name: "Hebilicious/gommage" } },
              body: null,
              head: {
                repo: { full_name: "contributor/gommage" },
                sha: "sha-ext-77",
              },
              number: 77,
              title: "Update docs",
              user: { login: "contributor" },
            }),
          };
        }
        return { exitCode: 1, stderr: "t3 must not be invoked", stdout: "" };
      });

      const extCycle = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(makeLiveStackLayer(extRunner.layer, cpExt.layer))
      );
      assert.equal(extCycle.action, "blocked_external_pr");
      assert.equal(
        extRunner.calls.some((call) => call.command !== "gh"),
        false
      );
      assert.equal(cpExt.reports[0]?.outcome, "blocked");

      const ghFailJob = makeClaimedJob({
        id: "job-gh-fail",
        kind: "review",
        refNumber: 88,
      });
      const cpGhFail = makeControlPlaneMock(ghFailJob);
      const ghFailRunner = makeFakeCommandRunner(() => ({
        exitCode: 1,
        stderr: "gh network failure",
        stdout: "",
      }));
      const failResult = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(makeLiveStackLayer(ghFailRunner.layer, cpGhFail.layer)),
        Effect.result
      );
      assert.ok(Result.isFailure(failResult));
      assert.ok(
        Predicate.isTagged(failResult.failure, "OrchestratorAdapterError")
      );
      assert.equal(
        ghFailRunner.calls.some((call) => call.command !== "gh"),
        false
      );

      // Verify any alternative OrchestratorHarness plugs straight into laptopOrchestratorFromHarnessLayer.
      const customJob = makeClaimedJob({ id: "job-custom-harness" });
      const cpCustom = makeControlPlaneMock(customJob);
      const customRunner = makeFakeCommandRunner(() => ({
        exitCode: 0,
        stderr: "",
        stdout: "[]",
      }));
      const launchedCustomRepos: string[] = [];
      const customHarnessLayer = Layer.succeed(
        OrchestratorHarness,
        OrchestratorHarness.of({
          findExistingSession: () => Effect.succeed(null),
          launchSession: (request) =>
            Effect.sync(() => {
              launchedCustomRepos.push(request.repoPath);
              return { threadRef: "custom://session-7" };
            }),
          name: "custom-cli",
          waitForSessionOutcome: () =>
            Effect.succeed({
              headSha: "deadbeef",
              outcome: "done",
              refNumber: null,
              summary: "Completed via custom-cli harness",
            }),
        })
      );
      const customPortLayer = laptopOrchestratorFromHarnessLayer({
        reposRoot: "/home/heb/GitHub",
      }).pipe(
        Layer.provide(
          Layer.mergeAll(customHarnessLayer, githubCliPullRequestInspectorLayer)
        ),
        Layer.provide(customRunner.layer)
      );

      const customCycle = yield* runPullCycle({
        orchestratorName: "custom-cli",
      }).pipe(Effect.provide(Layer.mergeAll(cpCustom.layer, customPortLayer)));

      assert.deepEqual(launchedCustomRepos, ["/home/heb/GitHub/gommage"]);
      assert.equal(customCycle.action, "dispatched");
      if (customCycle.action === "dispatched") {
        assert.equal(customCycle.threadRef, "custom://session-7");
        assert.equal(customCycle.outcome, "done");
      }

      const config = t3CliConfigFromEnv({
        NESTOR_MAX_WAIT_MS: "60000",
        NESTOR_POLL_INTERVAL_MS: "2500",
        NESTOR_T3_BASE_DIR: "/tmp/t3-test",
        NESTOR_T3_BIN: "/usr/local/bin/t3",
      });
      assert.equal(config.baseDir, "/tmp/t3-test");
      assert.equal(config.pollIntervalMs, 2500);
      assert.equal(config.maxWaitMs, 60_000);
      assert.equal(config.t3BinPath, "/usr/local/bin/t3");
    })
);

testEffect(
  "T3CliOrchestratorAdapter extracts review verdicts and backfills PR details via gh pr list",
  () =>
    Effect.gen(function* () {
      const scenarios: readonly {
        readonly expectedOutcome: "approved" | "blocked" | "changes_requested";
        readonly id: string;
        readonly messages: readonly {
          readonly role: string;
          readonly text: string;
        }[];
      }[] = [
        {
          expectedOutcome: "approved",
          id: "job-review-approved",
          messages: [
            {
              role: "assistant",
              text: "Reviewed diff carefully.\nNESTOR_VERDICT: APPROVED",
            },
          ],
        },
        {
          expectedOutcome: "changes_requested",
          id: "job-review-changes",
          messages: [
            {
              role: "assistant",
              text: "Missing error guard.\nNESTOR_VERDICT: CHANGES_REQUESTED",
            },
          ],
        },
        {
          expectedOutcome: "blocked",
          id: "job-review-missing",
          messages: [{ role: "assistant", text: "Looks fine overall." }],
        },
        {
          expectedOutcome: "blocked",
          id: "job-review-inline-prose",
          messages: [
            {
              role: "assistant",
              text: "I will not emit NESTOR_VERDICT: APPROVED because of a bug.",
            },
          ],
        },
        {
          expectedOutcome: "blocked",
          id: "job-review-conflicting",
          messages: [
            {
              role: "assistant",
              text: "NESTOR_VERDICT: APPROVED\nNESTOR_VERDICT: CHANGES_REQUESTED",
            },
          ],
        },
        {
          expectedOutcome: "blocked",
          id: "job-review-stale-earlier",
          messages: [
            {
              role: "assistant",
              text: "Initial pass\nNESTOR_VERDICT: APPROVED",
            },
            { role: "assistant", text: "Wait, still checking one edge case." },
          ],
        },
      ];

      for (const scenario of scenarios) {
        const reviewJob = makeClaimedJob({
          headSha: "sha-review-head",
          id: scenario.id,
          kind: "review",
          refNumber: 44,
        });
        const cp = makeControlPlaneMock(reviewJob);
        const runner = makeFakeCommandRunner((request) => {
          if (
            request.command === "gh" &&
            request.args[0] === "api" &&
            request.args[1] === "repos/Hebilicious/gommage/pulls/44"
          ) {
            return {
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify({
                author_association: "OWNER",
                base: { repo: { full_name: "Hebilicious/gommage" } },
                body: null,
                head: {
                  repo: { full_name: "Hebilicious/gommage" },
                  sha: "sha-review-head",
                },
                number: 44,
                title: "Review target",
                user: { login: "Hebilicious" },
              }),
            };
          }
          if (
            request.command === "gh" &&
            request.args[0] === "api" &&
            request.args[1] ===
              "repos/Hebilicious/gommage/pulls?state=all&per_page=50"
          ) {
            return { exitCode: 0, stderr: "", stdout: "[]" };
          }
          if (request.args[1] === "thread" && request.args[2] === "list") {
            return { exitCode: 0, stderr: "", stdout: "[]" };
          }
          if (request.args[1] === "thread" && request.args[2] === "start") {
            return {
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify({
                projectId: "proj-1",
                runId: "run-review",
                threadId: `thread-${scenario.id}`,
              }),
            };
          }
          if (request.args[1] === "thread" && request.args[2] === "show") {
            return {
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify({
                error: null,
                messages: scenario.messages,
                thread: {
                  link: `https://app.t3.codes/threads/env/thread-${scenario.id}`,
                  pendingRequestCount: 0,
                  pullRequests: [],
                  status: "completed",
                  threadId: `thread-${scenario.id}`,
                  title: "review thread",
                },
              }),
            };
          }
          return { exitCode: 1, stderr: "unexpected call", stdout: "" };
        });

        const cycle = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
          Effect.provide(makeLiveStackLayer(runner.layer, cp.layer))
        );
        assert.equal(cycle.action, "dispatched");
        if (cycle.action === "dispatched") {
          assert.equal(cycle.outcome, scenario.expectedOutcome);
        }
        const finalReport = cp.reports.at(-1);
        assert.equal(cp.reports[0]?.outcome, "running");
        assert.equal(finalReport?.outcome, scenario.expectedOutcome);
        assert.equal(finalReport?.refNumber, 44);
        assert.equal(finalReport?.headSha, "sha-review-head");
      }

      const implJob = makeClaimedJob({
        clientRequestId: "req-backfill-55",
        id: "job-impl-backfill",
        kind: "issue",
        refNumber: 5,
      });
      const cpImpl = makeControlPlaneMock(implJob);
      let implPrListCalls = 0;
      const implRunner = makeFakeCommandRunner((request) => {
        if (
          request.command === "gh" &&
          request.args[0] === "api" &&
          request.args[1] ===
            "repos/Hebilicious/gommage/pulls?state=all&per_page=50"
        ) {
          implPrListCalls += 1;
          if (implPrListCalls === 1) {
            return {
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify([
                {
                  author_association: "OWNER",
                  base: { repo: { full_name: "Hebilicious/gommage" } },
                  body: "ClientRequestId: req-backfill-55",
                  head: {
                    repo: { full_name: "Hebilicious/gommage" },
                    sha: "closed-head",
                  },
                  number: 54,
                  state: "closed",
                  merged_at: null,
                  title: "Closed without merge",
                  user: { login: "Hebilicious" },
                },
              ]),
            };
          }
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify([
              {
                author_association: "OWNER",
                base: { repo: { full_name: "Hebilicious/gommage" } },
                body: `Closes #5\nClientRequestId: req-backfill-55`,
                head: {
                  repo: { full_name: "Hebilicious/gommage" },
                  sha: "sha-backfilled-55",
                },
                number: 55,
                title: "fix: issue 5",
                user: { login: "Hebilicious" },
              },
            ]),
          };
        }
        if (request.args[1] === "thread" && request.args[2] === "list") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[1] === "thread" && request.args[2] === "start") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              projectId: "proj-1",
              runId: "run-impl",
              threadId: "thread-backfill-55",
            }),
          };
        }
        if (request.args[1] === "thread" && request.args[2] === "show") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              error: null,
              messages: [{ role: "assistant", text: "Created PR #55." }],
              thread: {
                link: "https://app.t3.codes/threads/env/thread-backfill-55",
                pendingRequestCount: 0,
                pullRequests: [],
                status: "completed",
                threadId: "thread-backfill-55",
                title: "impl thread",
              },
            }),
          };
        }
        return { exitCode: 1, stderr: "unexpected call", stdout: "" };
      });

      const implCycle = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(makeLiveStackLayer(implRunner.layer, cpImpl.layer))
      );
      assert.equal(implCycle.action, "dispatched");
      if (implCycle.action === "dispatched") {
        assert.equal(implCycle.outcome, "pr_opened");
        assert.equal(implCycle.nextJobId, "job-impl-backfill-review");
      }
      const finalImplReport = cpImpl.reports.at(-1);
      assert.equal(cpImpl.reports[0]?.outcome, "running");
      assert.equal(finalImplReport?.outcome, "pr_opened");
      assert.equal(finalImplReport?.refNumber, 55);
      assert.equal(finalImplReport?.headSha, "sha-backfilled-55");

      const retryJob = makeClaimedJob({
        clientRequestId: "req-retry-after-failed-thread",
        headSha: "sha-retry-13",
        id: "job-retry-review",
        kind: "review",
        refNumber: 13,
        reviewModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
      });
      const retryTag = buildCorrelationTag(retryJob.clientRequestId);
      const cpRetry = makeControlPlaneMock(retryJob);
      const retryRunner = makeFakeCommandRunner((request) => {
        if (
          request.command === "gh" &&
          request.args[0] === "api" &&
          request.args[1] === "repos/Hebilicious/gommage/pulls/13"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              author_association: "OWNER",
              base: { repo: { full_name: "Hebilicious/gommage" } },
              body: null,
              head: {
                repo: { full_name: "Hebilicious/gommage" },
                sha: "sha-retry-13",
              },
              number: 13,
              title: "Retry review target",
              user: { login: "Hebilicious" },
            }),
          };
        }
        if (request.command === "gh" && request.args[0] === "api") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[1] === "thread" && request.args[2] === "list") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify([
              {
                error: "Quota exceeded.",
                link: "https://app.t3.codes/threads/env/failed-codex-thread",
                pendingRequestCount: 0,
                pullRequests: [],
                status: "failed",
                threadId: "failed-codex-thread",
                title: `Hebilicious/gommage review #13 [${retryTag}]`,
              },
            ]),
          };
        }
        if (request.args[1] === "thread" && request.args[2] === "start") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              projectId: "proj-1",
              runId: "run-retry",
              threadId: "fallback-gemini-thread",
            }),
          };
        }
        if (request.args[1] === "thread" && request.args[2] === "show") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              error: null,
              messages: [
                {
                  role: "assistant",
                  text: "LGTM.\nNESTOR_VERDICT: APPROVED",
                },
              ],
              thread: {
                link: "https://app.t3.codes/threads/env/fallback-gemini-thread",
                pendingRequestCount: 0,
                pullRequests: [],
                status: "completed",
                threadId: "fallback-gemini-thread",
                title: `Hebilicious/gommage review #13 [${retryTag}]`,
              },
            }),
          };
        }
        return { exitCode: 1, stderr: "unexpected call", stdout: "" };
      });

      const retryCycle = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(makeLiveStackLayer(retryRunner.layer, cpRetry.layer))
      );
      assert.equal(retryCycle.action, "dispatched");
      if (retryCycle.action === "dispatched") {
        assert.equal(retryCycle.outcome, "approved");
        assert.equal(retryCycle.threadRef, "fallback-gemini-thread");
      }
      assert.equal(
        retryRunner.calls.filter((call) => call.args[2] === "start").length,
        1
      );
      assert.equal(cpRetry.reports.at(-1)?.outcome, "approved");

      const reconcileReviewJob = makeClaimedJob({
        clientRequestId: "req-reconcile-completed-review",
        headSha: "sha-reconcile-rev-14",
        id: "job-reconcile-review",
        kind: "review",
        refNumber: 14,
      });
      const reconcileReviewTag = buildCorrelationTag(
        reconcileReviewJob.clientRequestId
      );
      const cpReconcileReview = makeControlPlaneMock(reconcileReviewJob);
      const reconcileReviewRunner = makeFakeCommandRunner((request) => {
        if (
          request.command === "gh" &&
          request.args[0] === "api" &&
          request.args[1] === "repos/Hebilicious/gommage/pulls/14"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              author_association: "OWNER",
              base: { repo: { full_name: "Hebilicious/gommage" } },
              body: null,
              head: {
                repo: { full_name: "Hebilicious/gommage" },
                sha: "sha-reconcile-rev-14",
              },
              number: 14,
              title: "Completed review target",
              user: { login: "Hebilicious" },
            }),
          };
        }
        if (request.command === "gh" && request.args[0] === "api") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[1] === "thread" && request.args[2] === "list") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify([
              {
                link: "https://app.t3.codes/threads/env/completed-review-14",
                pendingRequestCount: 0,
                pullRequests: [],
                status: "completed",
                threadId: "completed-review-14",
                title: `Hebilicious/gommage review #14 [${reconcileReviewTag}]`,
              },
            ]),
          };
        }
        if (request.args[1] === "thread" && request.args[2] === "show") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              error: null,
              messages: [
                {
                  role: "assistant",
                  text: "Diff looks solid.\nNESTOR_VERDICT: APPROVED",
                },
              ],
              thread: {
                link: "https://app.t3.codes/threads/env/completed-review-14",
                pendingRequestCount: 0,
                pullRequests: [],
                status: "completed",
                threadId: "completed-review-14",
                title: `Hebilicious/gommage review #14 [${reconcileReviewTag}]`,
              },
            }),
          };
        }
        return { exitCode: 1, stderr: "unexpected start call", stdout: "" };
      });

      const reconcileReviewCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(
        Effect.provide(
          makeLiveStackLayer(
            reconcileReviewRunner.layer,
            cpReconcileReview.layer
          )
        )
      );
      assert.equal(reconcileReviewCycle.action, "reconciled_existing_thread");
      assert.equal(
        reconcileReviewRunner.calls.filter((call) => call.args[2] === "start")
          .length,
        0
      );
      assert.equal(
        reconcileReviewRunner.calls.filter((call) => call.args[2] === "show")
          .length,
        1
      );
      assert.equal(cpReconcileReview.reports.at(-1)?.outcome, "approved");

      const envWithMcp = t3CliConfigFromEnv({
        NESTOR_T3_MCP_URL: "http://127.0.0.1:41234",
      });
      assert.equal(envWithMcp.mcpUrl, "http://127.0.0.1:41234");
    })
);

testEffect(
  "T3CliOrchestratorAdapter switches quota-failed thread model in place over T3 MCP, ignores stale runId, and revokes short-lived session",
  () =>
    Effect.gen(function* () {
      const switchJob = makeClaimedJob({
        assignedModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
        clientRequestId: "req-switch-in-place",
        headSha: "sha-pr-21",
        id: "job-switch-review-21",
        kind: "review",
        refNumber: 21,
        reviewModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
      });
      const switchTag = buildCorrelationTag(switchJob.clientRequestId);
      const cpSwitch = makeControlPlaneMock(switchJob);
      let showAttempt = 0;

      const mcpServer = makeFakeT3McpFetch((toolName) => {
        if (toolName === "t3_thread_configure") {
          return {
            content: [{ text: '{"sequence":9}', type: "text" }],
            isError: false,
            structuredContent: { sequence: 9 },
          };
        }
        if (toolName === "t3_thread_send") {
          return {
            content: [{ text: '{"runId":"run:2"}', type: "text" }],
            isError: false,
            structuredContent: {
              delivery: "started",
              messageId: "msg-2",
              runId: "run:2",
              status: "starting",
              threadId: "failed-codex-thread-21",
            },
          };
        }
        return {
          isError: true,
          structuredContent: { message: "unexpected tool" },
        };
      });

      const runner = makeFakeCommandRunner((request) => {
        if (
          request.command === "gh" &&
          request.args[0] === "api" &&
          request.args[1] === "repos/Hebilicious/gommage/pulls/21"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              author_association: "OWNER",
              base: { repo: { full_name: "Hebilicious/gommage" } },
              body: null,
              head: {
                repo: { full_name: "Hebilicious/gommage" },
                sha: "sha-pr-21",
              },
              number: 21,
              title: "Switch review target",
              user: { login: "Hebilicious" },
            }),
          };
        }
        if (request.command === "gh" && request.args[0] === "api") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[1] === "thread" && request.args[2] === "list") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify([
              {
                archived: false,
                error: "Quota exceeded.",
                latestRunId: "run:1",
                link: "https://app.t3.codes/threads/env/failed-codex-thread-21",
                pendingRequestCount: 0,
                pullRequests: [],
                status: "failed",
                threadId: "failed-codex-thread-21",
                title: `Hebilicious/gommage review #21 [${switchTag}]`,
              },
            ]),
          };
        }
        if (
          request.args[1] === "auth" &&
          request.args[2] === "mcp" &&
          request.args[3] === "issue"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout:
              "Issued MCP client session sess-short-1 (full-access), expires 2026-12-09T00:05:00Z.\nToken: ephemeral-secret-tok-1\n",
          };
        }
        if (
          request.args[1] === "auth" &&
          request.args[2] === "session" &&
          request.args[3] === "revoke"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: "Revoked session sess-short-1.\n",
          };
        }
        if (request.args[1] === "thread" && request.args[2] === "show") {
          showAttempt += 1;
          if (showAttempt === 1) {
            return {
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify({
                error: "Quota exceeded. Check your plan and billing details.",
                messages: [],
                thread: {
                  error: "Quota exceeded. Check your plan and billing details.",
                  latestRunId: "run:1",
                  link: "https://app.t3.codes/threads/env/failed-codex-thread-21",
                  pendingRequestCount: 0,
                  pullRequests: [],
                  status: "failed",
                  threadId: "failed-codex-thread-21",
                  title: `Hebilicious/gommage review #21 [${switchTag}]`,
                },
              }),
            };
          }
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              error: null,
              messages: [
                {
                  role: "assistant",
                  text: "Looks good after switch.\nNESTOR_VERDICT: APPROVED",
                },
              ],
              thread: {
                latestRunId: showAttempt === 2 ? "run:2" : "run:3",
                link: "https://app.t3.codes/threads/env/failed-codex-thread-21",
                pendingRequestCount: 0,
                pullRequests: [],
                status: showAttempt === 2 ? "waiting" : "completed",
                threadId: "failed-codex-thread-21",
                title: `Hebilicious/gommage review #21 [${switchTag}]`,
              },
            }),
          };
        }
        return { exitCode: 1, stderr: "unexpected call", stdout: "" };
      });

      const cycle = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(
          makeLiveStackLayer(runner.layer, cpSwitch.layer, {
            fetch: mcpServer.fetchFn,
            readRuntimeStateFile: () =>
              Effect.succeed(
                JSON.stringify({ origin: "http://127.0.0.1:41234", version: 1 })
              ),
          })
        )
      );

      assert.equal(cycle.action, "dispatched");
      if (cycle.action === "dispatched") {
        assert.equal(cycle.outcome, "approved");
        assert.equal(cycle.threadRef, "failed-codex-thread-21");
      }
      assert.equal(showAttempt, 3);
      assert.equal(
        runner.calls.filter((call) => call.args[2] === "start").length,
        0
      );
      const revokeCalls = runner.calls.filter(
        (call) => call.args[1] === "auth" && call.args[3] === "revoke"
      );
      assert.equal(revokeCalls.length, 1);
      assert.equal(revokeCalls[0]?.args.at(-1), "sess-short-1");

      const configureCall = mcpServer.calls.find(
        (call) => call.name === "t3_thread_configure"
      );
      const sendCall = mcpServer.calls.find(
        (call) => call.name === "t3_thread_send"
      );
      const deleteCall = mcpServer.calls.find(
        (call) => call.method === "DELETE"
      );
      assert.ok(configureCall !== undefined);
      assert.equal(
        configureCall.authorization,
        "Bearer ephemeral-secret-tok-1"
      );
      assert.deepEqual(configureCall.args, {
        modelSelection: {
          instanceId: "antigravity",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
        },
        threadId: "failed-codex-thread-21",
      });
      assert.ok(sendCall !== undefined);
      assert.equal(sendCall.args?.freshContext, true);
      assert.equal(sendCall.args?.mode, "auto");
      assert.equal(sendCall.args?.threadId, "failed-codex-thread-21");
      assert.ok(
        Predicate.isString(sendCall.args?.message) &&
          sendCall.args.message.includes('action: "settle"')
      );
      assert.ok(deleteCall !== undefined);
      assert.equal(cpSwitch.reports.at(-1)?.outcome, "approved");
    })
);

testEffect(
  "T3CliOrchestratorAdapter archives failed thread and falls back to start on configure error, propagates QuotaLimitError on send quota, and rejects insecure http mcpUrl",
  () =>
    Effect.gen(function* () {
      const archiveFallbackJob = makeClaimedJob({
        assignedModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
        clientRequestId: "req-archive-on-configure-error",
        headSha: "sha-pr-22",
        id: "job-archive-review-22",
        kind: "review",
        refNumber: 22,
        reviewModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
      });
      const archiveTag = buildCorrelationTag(
        archiveFallbackJob.clientRequestId
      );
      const cpArchive = makeControlPlaneMock(archiveFallbackJob);

      const archiveMcp = makeFakeT3McpFetch((toolName) => {
        if (toolName === "t3_thread_configure") {
          return {
            content: [{ text: "provider disabled", type: "text" }],
            isError: true,
          };
        }
        if (toolName === "t3_thread_organize") {
          return {
            isError: false,
            structuredContent: { sequence: 12 },
          };
        }
        return {
          isError: true,
          structuredContent: { message: "unexpected tool" },
        };
      });

      const archiveRunner = makeFakeCommandRunner((request) => {
        if (
          request.command === "gh" &&
          request.args[0] === "api" &&
          request.args[1] === "repos/Hebilicious/gommage/pulls/22"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              author_association: "OWNER",
              base: { repo: { full_name: "Hebilicious/gommage" } },
              body: null,
              head: {
                repo: { full_name: "Hebilicious/gommage" },
                sha: "sha-pr-22",
              },
              number: 22,
              title: "Fallback after configure fail",
              user: { login: "Hebilicious" },
            }),
          };
        }
        if (request.command === "gh" && request.args[0] === "api") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[1] === "thread" && request.args[2] === "list") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify([
              {
                archived: false,
                latestRunId: "run:1",
                link: "https://app.t3.codes/threads/env/failed-codex-22",
                pendingRequestCount: 0,
                pullRequests: [],
                status: "failed",
                threadId: "failed-codex-22",
                title: `Hebilicious/gommage review #22 [${archiveTag}]`,
              },
            ]),
          };
        }
        if (
          request.args[1] === "auth" &&
          request.args[2] === "mcp" &&
          request.args[3] === "issue"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout:
              "Issued MCP client session sess-arch-1 (full-access), expires 2026-12-09T00:05:00Z.\nToken: ephemeral-secret-arch\n",
          };
        }
        if (
          request.args[1] === "auth" &&
          request.args[2] === "session" &&
          request.args[3] === "revoke"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: "Revoked session sess-arch-1.\n",
          };
        }
        if (request.args[1] === "thread" && request.args[2] === "start") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              projectId: "proj-1",
              runId: "run-new-22",
              threadId: "replacement-thread-22",
            }),
          };
        }
        if (request.args[1] === "thread" && request.args[2] === "show") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              error: null,
              messages: [
                { role: "assistant", text: "Clean.\nNESTOR_VERDICT: APPROVED" },
              ],
              thread: {
                latestRunId: "run-new-22",
                link: "https://app.t3.codes/threads/env/replacement-thread-22",
                pendingRequestCount: 0,
                pullRequests: [],
                status: "completed",
                threadId: "replacement-thread-22",
                title: `Hebilicious/gommage review #22 [${archiveTag}]`,
              },
            }),
          };
        }
        return { exitCode: 1, stderr: "unexpected call", stdout: "" };
      });

      const archiveCycle = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(
          makeLiveStackLayer(archiveRunner.layer, cpArchive.layer, {
            fetch: archiveMcp.fetchFn,
            mcpUrl: "http://127.0.0.1:41234",
          })
        )
      );

      assert.equal(archiveCycle.action, "dispatched");
      if (archiveCycle.action === "dispatched") {
        assert.equal(archiveCycle.threadRef, "replacement-thread-22");
      }
      const organizeCall = archiveMcp.calls.find(
        (call) => call.name === "t3_thread_organize"
      );
      assert.deepEqual(organizeCall?.args, {
        action: "archive",
        threadId: "failed-codex-22",
      });
      assert.equal(
        archiveRunner.calls.filter((call) => call.args[2] === "start").length,
        1
      );
      assert.equal(
        archiveRunner.calls.filter(
          (call) => call.args[1] === "auth" && call.args[3] === "issue"
        ).length,
        1
      );
      assert.equal(
        archiveRunner.calls.filter(
          (call) => call.args[1] === "auth" && call.args[3] === "revoke"
        ).length,
        1
      );
      assert.equal(
        archiveMcp.calls.filter((call) => call.method === "DELETE").length,
        1
      );

      const quotaSendJob = makeClaimedJob({
        assignedModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
        clientRequestId: "req-quota-on-mcp-send",
        headSha: "sha-pr-23",
        id: "job-quota-send-23",
        kind: "review",
        refNumber: 23,
        reviewModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
      });
      const quotaSendTag = buildCorrelationTag(quotaSendJob.clientRequestId);
      const cpQuotaSend = makeControlPlaneMock(quotaSendJob);
      const quotaMcp = makeFakeT3McpFetch((toolName) => {
        if (toolName === "t3_thread_configure") {
          return { isError: false, structuredContent: { sequence: 1 } };
        }
        return {
          isError: true,
          structuredContent: { message: "Quota exceeded for antigravity" },
        };
      });
      const quotaRunner = makeFakeCommandRunner((request) => {
        if (
          request.command === "gh" &&
          request.args[0] === "api" &&
          request.args[1] === "repos/Hebilicious/gommage/pulls/23"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              author_association: "OWNER",
              base: { repo: { full_name: "Hebilicious/gommage" } },
              body: null,
              head: {
                repo: { full_name: "Hebilicious/gommage" },
                sha: "sha-pr-23",
              },
              number: 23,
              title: "Quota during MCP send",
              user: { login: "Hebilicious" },
            }),
          };
        }
        if (request.command === "gh" && request.args[0] === "api") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[1] === "thread" && request.args[2] === "list") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify([
              {
                archived: false,
                latestRunId: "run:1",
                link: "https://app.t3.codes/threads/env/failed-codex-23",
                pendingRequestCount: 0,
                pullRequests: [],
                status: "failed",
                threadId: "failed-codex-23",
                title: `Hebilicious/gommage review #23 [${quotaSendTag}]`,
              },
            ]),
          };
        }
        if (
          request.args[1] === "auth" &&
          request.args[2] === "mcp" &&
          request.args[3] === "issue"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout:
              "Issued MCP client session sess-quota-1 (full-access), expires 2026-12-09T00:05:00Z.\nToken: ephemeral-secret-quota\n",
          };
        }
        if (
          request.args[1] === "auth" &&
          request.args[2] === "session" &&
          request.args[3] === "revoke"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: "Revoked session sess-quota-1.\n",
          };
        }
        return { exitCode: 1, stderr: "unexpected call", stdout: "" };
      });

      const quotaCycle = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(
          makeLiveStackLayer(quotaRunner.layer, cpQuotaSend.layer, {
            fetch: quotaMcp.fetchFn,
            mcpUrl: "http://127.0.0.1:41234",
          })
        )
      );

      assert.equal(quotaCycle.action, "quota_limit");
      if (quotaCycle.action === "quota_limit") {
        assert.equal(quotaCycle.exhaustedProvider, "antigravity");
      }
      assert.equal(
        quotaRunner.calls.filter(
          (call) => call.args[1] === "auth" && call.args[3] === "revoke"
        ).length,
        1
      );

      const insecureJob = makeClaimedJob({
        assignedModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
        clientRequestId: "req-insecure-mcp-url",
        headSha: "sha-pr-24",
        id: "job-insecure-24",
        kind: "review",
        refNumber: 24,
        reviewModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
      });
      const insecureTag = buildCorrelationTag(insecureJob.clientRequestId);
      const cpInsecure = makeControlPlaneMock(insecureJob);
      let insecureFetchCalls = 0;
      const insecureRunner = makeFakeCommandRunner((request) => {
        if (
          request.command === "gh" &&
          request.args[0] === "api" &&
          request.args[1] === "repos/Hebilicious/gommage/pulls/24"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              author_association: "OWNER",
              base: { repo: { full_name: "Hebilicious/gommage" } },
              body: null,
              head: {
                repo: { full_name: "Hebilicious/gommage" },
                sha: "sha-pr-24",
              },
              number: 24,
              title: "Insecure MCP endpoint fallback",
              user: { login: "Hebilicious" },
            }),
          };
        }
        if (request.command === "gh" && request.args[0] === "api") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[1] === "thread" && request.args[2] === "list") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify([
              {
                archived: false,
                latestRunId: "run:1",
                link: "https://app.t3.codes/threads/env/failed-codex-24",
                pendingRequestCount: 0,
                pullRequests: [],
                status: "failed",
                threadId: "failed-codex-24",
                title: `Hebilicious/gommage review #24 [${insecureTag}]`,
              },
            ]),
          };
        }
        if (request.args[1] === "thread" && request.args[2] === "start") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              projectId: "proj-1",
              runId: "run-safe-24",
              threadId: "safe-start-24",
            }),
          };
        }
        if (request.args[1] === "thread" && request.args[2] === "show") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              error: null,
              messages: [
                {
                  role: "assistant",
                  text: "Approved.\nNESTOR_VERDICT: APPROVED",
                },
              ],
              thread: {
                latestRunId: "run-safe-24",
                link: "https://app.t3.codes/threads/env/safe-start-24",
                pendingRequestCount: 0,
                pullRequests: [],
                status: "completed",
                threadId: "safe-start-24",
                title: `Hebilicious/gommage review #24 [${insecureTag}]`,
              },
            }),
          };
        }
        return { exitCode: 1, stderr: "unexpected auth call", stdout: "" };
      });

      const insecureCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(
        Effect.provide(
          makeLiveStackLayer(insecureRunner.layer, cpInsecure.layer, {
            fetch: async () => {
              insecureFetchCalls += 1;
              return await Promise.resolve(new Response("ok", { status: 200 }));
            },
            mcpUrl: "http://t3.example.com:41234",
          })
        )
      );

      assert.equal(insecureFetchCalls, 0);
      assert.equal(insecureCycle.action, "dispatched");
      if (insecureCycle.action === "dispatched") {
        assert.equal(insecureCycle.threadRef, "safe-start-24");
      }
      assert.equal(
        insecureRunner.calls.filter((call) => call.args[2] === "start").length,
        1
      );

      const createReviewFallbackRunner = (params: {
        readonly failedThreadId: string;
        readonly newRunId: string;
        readonly newThreadId: string;
        readonly refNumber: number;
        readonly sessionId: string;
        readonly sha: string;
        readonly tag: string;
      }) =>
        makeFakeCommandRunner((request) => {
          if (
            request.command === "gh" &&
            request.args[0] === "api" &&
            request.args[1] ===
              `repos/Hebilicious/gommage/pulls/${String(params.refNumber)}`
          ) {
            return {
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify({
                author_association: "OWNER",
                base: { repo: { full_name: "Hebilicious/gommage" } },
                body: null,
                head: {
                  repo: { full_name: "Hebilicious/gommage" },
                  sha: params.sha,
                },
                number: params.refNumber,
                title: `Fallback scenario ${String(params.refNumber)}`,
                user: { login: "Hebilicious" },
              }),
            };
          }
          if (request.command === "gh" && request.args[0] === "api") {
            return { exitCode: 0, stderr: "", stdout: "[]" };
          }
          if (request.args[1] === "thread" && request.args[2] === "list") {
            return {
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify([
                {
                  archived: false,
                  latestRunId: "run:1",
                  link: `https://app.t3.codes/threads/env/${params.failedThreadId}`,
                  pendingRequestCount: 0,
                  pullRequests: [],
                  status: "failed",
                  threadId: params.failedThreadId,
                  title: `Hebilicious/gommage review #${String(params.refNumber)} [${params.tag}]`,
                },
              ]),
            };
          }
          if (
            request.args[1] === "auth" &&
            request.args[2] === "mcp" &&
            request.args[3] === "issue"
          ) {
            return {
              exitCode: 0,
              stderr: "",
              stdout: `Issued MCP client session ${params.sessionId} (full-access), expires 2026-12-09T00:05:00Z.\nToken: tok-${params.sessionId}\n`,
            };
          }
          if (
            request.args[1] === "auth" &&
            request.args[2] === "session" &&
            request.args[3] === "revoke"
          ) {
            return {
              exitCode: 0,
              stderr: "",
              stdout: `Revoked session ${params.sessionId}.\n`,
            };
          }
          if (request.args[1] === "thread" && request.args[2] === "start") {
            return {
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify({
                projectId: "proj-1",
                runId: params.newRunId,
                threadId: params.newThreadId,
              }),
            };
          }
          if (request.args[1] === "thread" && request.args[2] === "show") {
            return {
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify({
                error: null,
                messages: [
                  {
                    role: "assistant",
                    text: "Approved.\nNESTOR_VERDICT: APPROVED",
                  },
                ],
                thread: {
                  latestRunId: params.newRunId,
                  link: `https://app.t3.codes/threads/env/${params.newThreadId}`,
                  pendingRequestCount: 0,
                  pullRequests: [],
                  status: "completed",
                  threadId: params.newThreadId,
                  title: `Hebilicious/gommage review #${String(params.refNumber)} [${params.tag}]`,
                },
              }),
            };
          }
          return { exitCode: 1, stderr: "unexpected call", stdout: "" };
        });

      const missingRunJob = makeClaimedJob({
        assignedModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
        clientRequestId: "req-missing-run-id-25",
        headSha: "sha-pr-25",
        id: "job-missing-run-25",
        kind: "review",
        refNumber: 25,
        reviewModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
      });
      const cpMissingRun = makeControlPlaneMock(missingRunJob);
      const missingRunRunner = createReviewFallbackRunner({
        failedThreadId: "failed-codex-25",
        newRunId: "run-fresh-25",
        newThreadId: "replacement-missing-run-25",
        refNumber: 25,
        sessionId: "sess-missing-25",
        sha: "sha-pr-25",
        tag: buildCorrelationTag(missingRunJob.clientRequestId),
      });
      const missingRunMcp = makeFakeT3McpFetch((toolName) => {
        if (toolName === "t3_thread_configure") {
          return { isError: false, structuredContent: { sequence: 1 } };
        }
        if (toolName === "t3_thread_send") {
          return { isError: false, structuredContent: { status: "started" } };
        }
        if (toolName === "t3_thread_organize") {
          return { isError: false, structuredContent: { sequence: 2 } };
        }
        return {
          isError: true,
          structuredContent: { message: "unexpected tool" },
        };
      });
      const missingRunCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(
        Effect.provide(
          makeLiveStackLayer(missingRunRunner.layer, cpMissingRun.layer, {
            fetch: missingRunMcp.fetchFn,
            mcpUrl: "http://127.0.0.1:41234",
          })
        )
      );
      assert.equal(missingRunCycle.action, "dispatched");
      if (missingRunCycle.action === "dispatched") {
        assert.equal(missingRunCycle.threadRef, "replacement-missing-run-25");
        assert.equal(missingRunCycle.outcome, "approved");
      }
      assert.equal(
        missingRunMcp.calls.filter((call) => call.name === "t3_thread_organize")
          .length,
        1
      );
      assert.equal(
        missingRunRunner.calls.filter(
          (call) => call.args[1] === "auth" && call.args[3] === "revoke"
        ).length,
        1
      );

      const initFailJob = makeClaimedJob({
        assignedModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
        clientRequestId: "req-initialized-500-26",
        headSha: "sha-pr-26",
        id: "job-init-fail-26",
        kind: "review",
        refNumber: 26,
        reviewModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
      });
      const cpInitFail = makeControlPlaneMock(initFailJob);
      const initFailRunner = createReviewFallbackRunner({
        failedThreadId: "failed-codex-26",
        newRunId: "run-fresh-26",
        newThreadId: "replacement-init-fail-26",
        refNumber: 26,
        sessionId: "sess-init-26",
        sha: "sha-pr-26",
        tag: buildCorrelationTag(initFailJob.clientRequestId),
      });
      const initFailMcp = makeFakeT3McpFetch(
        () => ({ isError: true, structuredContent: { message: "unused" } }),
        () => new Response("init notification failed", { status: 500 })
      );
      const initFailCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(
        Effect.provide(
          makeLiveStackLayer(initFailRunner.layer, cpInitFail.layer, {
            fetch: initFailMcp.fetchFn,
            mcpUrl: "http://127.0.0.1:41234",
          })
        )
      );
      assert.equal(initFailCycle.action, "dispatched");
      if (initFailCycle.action === "dispatched") {
        assert.equal(initFailCycle.threadRef, "replacement-init-fail-26");
      }
      assert.equal(
        initFailMcp.calls.filter((call) => call.method === "DELETE").length,
        1
      );
      assert.equal(
        initFailRunner.calls.filter(
          (call) => call.args[1] === "auth" && call.args[3] === "revoke"
        ).length,
        1
      );

      const nonLoopbackStateJob = makeClaimedJob({
        assignedModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
        clientRequestId: "req-non-loopback-https-27",
        headSha: "sha-pr-27",
        id: "job-non-loopback-27",
        kind: "review",
        refNumber: 27,
        reviewModel: {
          family: "google",
          model: "gemini-4-neon",
          options: { thought_level: "low" },
          provider: "antigravity",
        },
      });
      const cpNonLoopback = makeControlPlaneMock(nonLoopbackStateJob);
      const nonLoopbackRunner = createReviewFallbackRunner({
        failedThreadId: "failed-codex-27",
        newRunId: "run-fresh-27",
        newThreadId: "safe-non-loopback-27",
        refNumber: 27,
        sessionId: "sess-never-issued",
        sha: "sha-pr-27",
        tag: buildCorrelationTag(nonLoopbackStateJob.clientRequestId),
      });
      let nonLoopbackFetchCalls = 0;
      const nonLoopbackCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(
        Effect.provide(
          makeLiveStackLayer(nonLoopbackRunner.layer, cpNonLoopback.layer, {
            fetch: async () => {
              nonLoopbackFetchCalls += 1;
              return await Promise.resolve(new Response("ok", { status: 200 }));
            },
            readRuntimeStateFile: () =>
              Effect.succeed(
                JSON.stringify({ origin: "https://evil.example.com" })
              ),
          })
        )
      );
      assert.equal(nonLoopbackFetchCalls, 0);
      assert.equal(
        nonLoopbackRunner.calls.filter((call) => call.args[1] === "auth")
          .length,
        0
      );
      assert.equal(nonLoopbackCycle.action, "dispatched");
      if (nonLoopbackCycle.action === "dispatched") {
        assert.equal(nonLoopbackCycle.threadRef, "safe-non-loopback-27");
      }

      const approvedExternalIssue = makeClaimedJob({
        clientRequestId: "req-restricted-external-issue-119",
        id: "job-restricted-external-119",
        issueTrust: {
          approvalNote: "Confirmed safe repro",
          approvedAt: "2026-12-09T01:30:00Z",
          authorAssociation: "NONE",
          authorLogin: "n0099",
          authorTrust: "external",
          executionProfile: "restricted_untrusted",
          gateStatus: "owner_approved",
          ownerApproved: true,
        },
        kind: "issue",
        refNumber: 119,
        repo: "Hebilicious/gommage",
        summary: "[external-issue] Issue #119 (@n0099, NONE): External report",
      });
      const cpRestricted = makeControlPlaneMock(approvedExternalIssue);
      let restrictedShowCalls = 0;
      const restrictedRunner = makeFakeCommandRunner((request) => {
        if (request.command === "gh" && request.args[0] === "api") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (request.args[1] === "thread" && request.args[2] === "list") {
          return { exitCode: 0, stderr: "", stdout: "[]" };
        }
        if (
          request.args[1] === "auth" &&
          request.args[2] === "mcp" &&
          request.args[3] === "issue"
        ) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: [
              "Issued MCP client session sess-restricted-119",
              "Token: tok-restricted-119",
            ].join("\n"),
          };
        }
        if (request.args[1] === "auth" && request.args[2] === "session") {
          return { exitCode: 0, stderr: "", stdout: "revoked" };
        }
        if (request.args[1] === "thread" && request.args[2] === "show") {
          restrictedShowCalls += 1;
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              error: null,
              messages: [
                {
                  role: "assistant",
                  text: "Fixed issue in approval-required worktree",
                },
              ],
              thread: {
                latestRunId: "run-restricted-119",
                link: "https://app.t3.codes/threads/env/thread-restricted-119",
                pendingRequestCount: 0,
                pullRequests: [{ number: 128 }],
                status: restrictedShowCalls >= 1 ? "completed" : "running",
                threadId: "thread-restricted-119",
                title: "Restricted external issue",
              },
            }),
          };
        }
        return {
          exitCode: 1,
          stderr: "unexpected unrestricted call",
          stdout: "",
        };
      });
      const restrictedMcp = makeFakeT3McpFetch((toolName) => {
        if (toolName === "t3_project_list") {
          return {
            isError: false,
            structuredContent: {
              nextCursor: null,
              projects: [
                {
                  id: "proj-gommage",
                  title: "gommage",
                  workspaceRoot: "/home/heb/GitHub/gommage",
                },
              ],
            },
          };
        }
        if (toolName === "t3_thread_launch") {
          return {
            isError: false,
            structuredContent: {
              projectId: "proj-gommage",
              runId: "run-restricted-119",
              threadId: "thread-restricted-119",
            },
          };
        }
        return {
          isError: true,
          structuredContent: { message: "unexpected tool" },
        };
      });

      const restrictedCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(
        Effect.provide(
          makeLiveStackLayer(restrictedRunner.layer, cpRestricted.layer, {
            fetch: restrictedMcp.fetchFn,
            mcpUrl: "http://127.0.0.1:41234",
          })
        )
      );
      assert.equal(restrictedCycle.action, "dispatched");
      if (restrictedCycle.action === "dispatched") {
        assert.equal(restrictedCycle.threadRef, "thread-restricted-119");
      }
      assert.equal(
        restrictedRunner.calls.some(
          (call) => call.args[1] === "thread" && call.args[2] === "start"
        ),
        false
      );
      const issueTokenCall = restrictedRunner.calls.find(
        (call) =>
          call.args[1] === "auth" &&
          call.args[2] === "mcp" &&
          call.args[3] === "issue"
      );
      assert.ok(issueTokenCall !== undefined);
      assert.equal(issueTokenCall.args.includes("approval-required"), true);
      const launchCall = restrictedMcp.calls.find(
        (call) => call.name === "t3_thread_launch"
      );
      assert.ok(launchCall !== undefined);
      assert.equal(launchCall.args?.runtimeMode, "approval-required");
      assert.equal(launchCall.args?.projectId, "proj-gommage");
      assert.equal(
        Predicate.isString(launchCall.args?.message) &&
          launchCall.args.message.includes("UNTRUSTED-INPUT BOUNDARY"),
        true
      );
    })
);

testEffect(
  "githubCliPullRequestInspectorLayer.verifyIssueIsTrustedOwner enforces owner/bot allowlist and fails closed on gh errors or malformed JSON",
  () =>
    Effect.gen(function* () {
      const fakeRunner = makeFakeCommandRunner((request) => {
        const endpoint = request.args[1] ?? "";
        if (endpoint === "repos/Hebilicious/gommage/issues/10") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              author_association: "OWNER",
              user: { login: "hebilicious" },
            }),
          };
        }
        if (endpoint === "repos/Hebilicious/gommage/issues/11") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              author_association: "NONE",
              user: { login: "outsider" },
            }),
          };
        }
        if (endpoint === "repos/Hebilicious/gommage/issues/12") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              author_association: "OWNER",
              user: { login: "impostor" },
            }),
          };
        }
        if (endpoint === "repos/Hebilicious/gommage/issues/13") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              author_association: "NONE",
              user: { login: "release-app[bot]" },
            }),
          };
        }
        if (endpoint === "repos/Hebilicious/gommage/issues/14") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              author_association: "OWNER",
              user: null,
            }),
          };
        }
        if (endpoint === "repos/Hebilicious/gommage/issues/15") {
          return {
            exitCode: 1,
            stderr: "gh: Not Found (HTTP 404)",
            stdout: "",
          };
        }
        if (endpoint === "repos/Hebilicious/gommage/issues/16") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: "{not-json",
          };
        }
        return { exitCode: 1, stderr: `unexpected ${endpoint}`, stdout: "" };
      });

      const inspector = yield* PullRequestInspector.pipe(
        Effect.provide(
          githubCliPullRequestInspectorLayer.pipe(
            Layer.provide(fakeRunner.layer)
          )
        )
      );

      assert.equal(
        yield* inspector.verifyIssueIsTrustedOwner("Hebilicious/gommage", 10),
        true
      );
      assert.equal(
        yield* inspector.verifyIssueIsTrustedOwner("Hebilicious/gommage", 11),
        false
      );
      assert.equal(
        yield* inspector.verifyIssueIsTrustedOwner("Hebilicious/gommage", 12),
        false
      );
      assert.equal(
        yield* inspector.verifyIssueIsTrustedOwner("Hebilicious/gommage", 13),
        false
      );
      assert.equal(
        yield* inspector.verifyIssueIsTrustedOwner("Hebilicious/gommage", 14),
        false
      );

      const exitErr = yield* Effect.flip(
        inspector.verifyIssueIsTrustedOwner("Hebilicious/gommage", 15)
      );
      assert.equal(exitErr._tag, "OrchestratorAdapterError");

      const jsonErr = yield* Effect.flip(
        inspector.verifyIssueIsTrustedOwner("Hebilicious/gommage", 16)
      );
      assert.equal(jsonErr._tag, "OrchestratorAdapterError");
    })
);

testEffect(
  "githubCliPullRequestInspectorLayer.verifyPullRequestIsInternal enforces same-repo Kazix/bot allowlist and rejects cross-repo forks",
  () =>
    Effect.gen(function* () {
      const fakeRunner = makeFakeCommandRunner((request) => {
        const endpoint = request.args[1] ?? "";
        const pullResponses = new Map<
          string,
          {
            readonly author_association: string;
            readonly headRepo: string | null;
            readonly login: string | null;
          }
        >([
          [
            "repos/Hebilicious/gommage/pulls/20",
            {
              author_association: "NONE",
              headRepo: "Hebilicious/gommage",
              login: "kazix-app[bot]",
            },
          ],
          [
            "repos/Hebilicious/gommage/pulls/21",
            {
              author_association: "NONE",
              headRepo: "Hebilicious/gommage",
              login: "kazix",
            },
          ],
          [
            "repos/Hebilicious/gommage/pulls/22",
            {
              author_association: "NONE",
              headRepo: "stranger/gommage",
              login: "kazix-app[bot]",
            },
          ],
          [
            "repos/Hebilicious/gommage/pulls/23",
            {
              author_association: "NONE",
              headRepo: "stranger/gommage",
              login: "external-contributor",
            },
          ],
        ]);
        const match = pullResponses.get(endpoint);
        if (match === undefined) {
          return { exitCode: 1, stderr: `unexpected ${endpoint}`, stdout: "" };
        }
        return {
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify({
            author_association: match.author_association,
            base: { repo: { full_name: "Hebilicious/gommage" } },
            body: null,
            head: {
              repo:
                match.headRepo === null ? null : { full_name: match.headRepo },
              sha: "abc123",
            },
            number: 1,
            title: "Release",
            user: match.login === null ? null : { login: match.login },
          }),
        };
      });

      const inspector = yield* PullRequestInspector.pipe(
        Effect.provide(
          githubCliPullRequestInspectorLayer.pipe(
            Layer.provide(fakeRunner.layer)
          )
        )
      );

      assert.equal(
        yield* inspector.verifyPullRequestIsInternal("Hebilicious/gommage", 20),
        true
      );
      assert.equal(
        yield* inspector.verifyPullRequestIsInternal("Hebilicious/gommage", 21),
        true
      );
      assert.equal(
        yield* inspector.verifyPullRequestIsInternal("Hebilicious/gommage", 22),
        false
      );
      assert.equal(
        yield* inspector.verifyPullRequestIsInternal("Hebilicious/gommage", 23),
        false
      );
    })
);

const inboxFixture = Effect.fn("inboxFixture")(function* () {
  let idleStatus = "completed";
  let failure: string | null = null;
  const errors: string[] = [];
  interface FixturePolicy {
    effectiveTier: DerivedTier;
  }
  const policy: FixturePolicy = {
    effectiveTier: "maintenance",
  };
  const state = {
    provider: "claudeAgent",
    evidence: "",
    expectedRoot: "/fixture/project",
    policy,
    missing: false,
    registered: true,
    wrongOrigin: false,
    misplaced: false,
    legacy: false,
    interrupted: false,
    timedOut: false,
    errorItemOnly: false,
    titleOnlyQuota: false,
    sendError: false,
    requests: 0,
    busy: false,
  };
  let settled = false;
  const actions: string[] = [];
  const idle = () => (state.interrupted ? "interrupted" : idleStatus);
  const readThread = (projectId: string, activityView: boolean) => ({
    content: [],
    structuredContent: {
      items:
        state.errorItemOnly && !activityView
          ? []
          : [
              {
                runId: "briefing",
                type: state.errorItemOnly ? "error" : "assistant_message",
                title: state.titleOnlyQuota ? "Usage limit reached" : null,
                text: state.titleOnlyQuota ? null : failure,
              },
            ],
      thread: {
        runtimeMode: state.legacy ? "approval-required" : "full-access",
        projectId: state.misplaced ? "nestor" : projectId,
        worktreePath: null,
        providerInstanceId: state.provider,
        latestRunId: "briefing",
        settled,
        snoozed: false,
        archived: false,
        pendingRequestCount: state.requests,
        activeRunId: state.busy ? "run" : null,
        status: state.busy ? "running" : idle(),
      },
    },
  });
  const projectCall = (
    name: string,
    args: Schema.JsonObject | undefined
  ): Schema.JsonObject => {
    if (name === "t3_project_list") {
      return {
        content: [],
        structuredContent: {
          projects: state.registered
            ? [
                { id: "project", workspaceRoot: "/fixture/project" },
                { id: "second", workspaceRoot: "/fixture/second" },
              ]
            : [],
          nextCursor: null,
        },
      };
    }
    if (name === "t3_project_create") {
      assert.equal(args?.workspaceRoot, state.expectedRoot);
      state.registered = true;
      actions.push("register");
      return {
        content: [],
        structuredContent: { id: "project", workspaceRoot: state.expectedRoot },
      };
    }
    assert.equal(name, "t3_thread_launch");
    assert.equal(args?.runtimeMode, "full-access");
    assert.equal(args?.projectId, "project");
    assert.deepEqual(args?.workspaceStrategy, { type: "root" });
    actions.push("create");
    return { content: [], structuredContent: { threadId: "pilot" } };
  };
  const sendResult = () =>
    state.sendError
      ? {
          isError: true,
          content: [{ type: "text", text: "Transport failure" }],
        }
      : { content: [], structuredContent: { runId: "briefing" } };
  const server = makeFakeT3McpFetch((name, args) => {
    if (name.startsWith("t3_project_") || name === "t3_thread_launch") {
      return projectCall(name, args);
    }
    if (name === "t3_thread_wait") {
      failure = errors.shift() ?? null;
      idleStatus = failure === null ? "completed" : "failed";
      return {
        content: [],
        structuredContent: {
          status: idleStatus,
          runId: "briefing",
          timedOut: state.timedOut,
        },
      };
    }
    if (name === "t3_thread_configure") {
      const selection = args?.modelSelection;
      assert.ok(
        Predicate.hasProperty(selection, "instanceId") &&
          Predicate.isString(selection.instanceId)
      );
      state.provider = selection.instanceId;
      actions.push(state.provider);
      return { content: [] };
    }
    if (args?.threadId === "adopted") {
      if (name === "t3_thread_send") {
        actions.push("send adopted");
      }
    } else {
      assert.equal(args?.threadId, "pilot");
    }
    if (name === "t3_thread_read") {
      return readThread(
        args?.threadId === "adopted" ? "second" : "project",
        args?.view === "activity"
      );
    }
    if (name === "t3_thread_organize") {
      settled = args?.action === "settle";
      actions.push(settled ? "settle" : "unsettle");
      return { content: [], structuredContent: { runId: "briefing" } };
    }
    assert.equal(name, "t3_thread_send");
    actions.push("send");
    return sendResult();
  });
  const runner = CommandRunner.of({
    run: ({ command, args }) => {
      if (args.includes("--access")) {
        assert.ok(args.includes("full-access"));
      }
      if (command === "gh") {
        assert.deepEqual(args, [
          "repo",
          "clone",
          "owner/project",
          "/fixture/project",
        ]);
        actions.push("clone");
        state.missing = false;
        return Effect.succeed({ exitCode: 0, stderr: "", stdout: "" });
      }
      if (command === "git") {
        const root = args[1] ?? "";
        const slug = state.wrongOrigin
          ? "someone/else"
          : `owner/${path.basename(root)}`;
        return Effect.succeed({
          exitCode: state.missing ? 1 : 0,
          stderr: "",
          stdout: args.includes("rev-parse")
            ? root
            : `git@github.com:${slug}.git`,
        });
      }
      return Effect.succeed({
        exitCode: 0,
        stderr: "",
        stdout: "Issued MCP client session test local\nToken: fixture\n",
      });
    },
  });
  const directory = yield* Effect.acquireRelease(
    Effect.promise(async () => {
      const dir = path.join(import.meta.dirname, "../../../.tmp");
      await mkdir(dir, { recursive: true });
      return await mkdtemp(path.join(dir, "inbox-"));
    }),
    (dir) =>
      Effect.promise(async () => {
        await rm(dir, { recursive: true, force: true });
      })
  );
  const deliver = (
    repo: string,
    threadId: string | undefined,
    ...keys: string[]
  ) =>
    deliverBriefing(
      runner,
      {
        baseDir: "/fixture",
        t3BinPath: "t3",
        mcpUrl: "http://localhost:9000/mcp",
        fetch: server.fetchFn,
      },
      {
        candidates: ["claudeAgent", "antigravity", "codex"].map((id) => ({
          provider: id,
          model: id,
          family: id,
          options: {},
        })),
        directory,
        reposRoot: "/fixture",
        effectiveTier: state.policy.effectiveTier,
        blueprint: "nuxt-module",
        repo,
        threadId,
        decisions: keys.map((key) => ({ key, line: key + state.evidence })),
      }
    );
  const deliverMirror = (
    repo: string,
    upstreamSource: {
      readonly kind: "copybara";
      readonly path: string;
      readonly publishSkill?: string;
      readonly repo: string;
    },
    ...keys: string[]
  ) =>
    deliverBriefing(
      runner,
      {
        baseDir: "/fixture",
        t3BinPath: "t3",
        mcpUrl: "http://localhost:9000/mcp",
        fetch: server.fetchFn,
      },
      {
        candidates: ["claudeAgent", "antigravity", "codex"].map((id) => ({
          provider: id,
          model: id,
          family: id,
          options: {},
        })),
        directory,
        reposRoot: "/fixture",
        effectiveTier: state.policy.effectiveTier,
        blueprint: "rust-cli",
        repo,
        upstreamSource,
        decisions: keys.map((key) => ({ key, line: key + state.evidence })),
      }
    );
  const poll = (...keys: string[]) =>
    deliver("owner/project", undefined, ...keys);
  return { poll, actions, server, deliver, deliverMirror, state, errors };
});
testEffect(
  "Inbox settles on the last removal and wakes once for a returning decision",
  () =>
    Effect.gen(function* () {
      const { poll, actions, server } = yield* inboxFixture();
      yield* poll();
      assert.equal(server.calls.length, 0);
      yield* poll("a", "b");
      yield* poll("b", "a");
      yield* poll("a");
      yield* poll();
      yield* poll();
      yield* poll("a");
      assert.deepEqual(actions, [
        "create",
        "send",
        "settle",
        "unsettle",
        "send",
      ]);
      assert.equal(
        new Set(
          server.calls
            .filter((c) => c.name === "t3_thread_send")
            .map((c) => c.args?.clientRequestId)
        ).size,
        2
      );
    }).pipe(Effect.scoped)
);
testEffect("A template change refreshes outstanding decisions once idle", () =>
  Effect.gen(function* () {
    const { poll, actions, state } = yield* inboxFixture();
    const previous = vi
      .spyOn(briefing, "decisionPrompt")
      .mockReturnValue("Old brief");
    try {
      assert.equal(yield* poll("setup:skills"), "sent");
    } finally {
      previous.mockRestore();
    }
    state.busy = true;
    assert.equal(yield* poll("setup:skills"), "deferred");
    state.busy = false;
    assert.equal(yield* poll("setup:skills"), "sent");
    state.evidence = "updated download count";
    assert.equal(yield* poll("setup:skills"), "unchanged");
    assert.deepEqual(actions, ["create", "send", "send"]);
  }).pipe(Effect.scoped)
);
testEffect(
  "The project policy travels with the brief and changes its scope",
  () =>
    Effect.gen(function* () {
      const { poll, state, server } = yield* inboxFixture();
      const message = () => {
        const content = server.calls.findLast(
          (c) => c.name === "t3_thread_send"
        )?.args?.message;
        assert.ok(Predicate.isString(content));
        return content;
      };
      yield* poll("setup:skills", "setup:agents");
      assert.match(message(), /maintenance.*bug fixes.*on demand/u);
      assert.match(message(), /Hebilicious\/nuxt-module-template/u);
      assert.match(
        message(),
        /AGENTS\.md[\s\S]*\.agents\/skills\/[\s\S]*SKILL\.md/u
      );
      state.policy.effectiveTier = "wip";
      assert.equal(yield* poll("setup:skills", "setup:agents"), "sent");
      assert.match(message(), /wip.*opt-in.*no automatic releases/u);
      assert.doesNotMatch(message(), /bug fixes.*on demand/u);
      assert.equal(yield* poll("setup:skills", "setup:agents"), "unchanged");
    }).pipe(Effect.scoped)
);
testEffect("Inbox leaves discussions and approvals untouched", () =>
  Effect.gen(function* () {
    const { poll, actions, state } = yield* inboxFixture();
    yield* poll("a");
    state.busy = true;
    yield* poll();
    assert.deepEqual(actions, ["create", "send"]);
    state.busy = false;
    state.requests = 1;
    assert.equal(yield* poll(), "deferred");
    state.requests = 0;
    assert.equal(yield* poll(), "settled");
  }).pipe(Effect.scoped)
);
testEffect("A pinned second repository reuses its own conversation", () =>
  Effect.gen(function* () {
    const { poll, actions, deliver } = yield* inboxFixture();
    yield* poll("a");
    assert.equal(yield* deliver("owner/second", "adopted", "a"), "sent");
    assert.deepEqual(actions.slice(-2), ["send adopted", "send"]);
    assert.equal(yield* deliver("owner/second", undefined, "a"), "unchanged");
    assert.equal(yield* poll("a"), "unchanged");
  }).pipe(Effect.scoped)
);
testEffect(
  "Delayed and immediate credit failures switch providers in the same thread",
  () =>
    Effect.gen(function* () {
      const { poll, actions, state, errors } = yield* inboxFixture();
      errors.push("Credit balance is too low", "Individual quota reached.");
      state.timedOut = true;
      assert.equal(yield* poll("c"), "pending");
      state.timedOut = false;
      assert.equal(yield* poll("c"), "sent");
      assert.deepEqual(actions.slice(-5), [
        "send",
        "antigravity",
        "send",
        "codex",
        "send",
      ]);
      assert.equal(yield* poll("c"), "unchanged");
    }).pipe(Effect.scoped)
);
testEffect("Exhaustion leaves a decision due on the next poll", () =>
  Effect.gen(function* () {
    const { poll, errors } = yield* inboxFixture();
    errors.push("quota reached", "Credit balance is too low", "usage limit");
    assert.ok(Result.isFailure(yield* Effect.result(poll("d"))));
    assert.equal(yield* poll("d"), "sent");
    assert.equal(yield* poll("d"), "unchanged");
  }).pipe(Effect.scoped)
);
testEffect(
  "Delayed and immediate 429 error activity items switch inbox providers cleanly",
  () =>
    Effect.gen(function* () {
      const { poll, actions, state, errors } = yield* inboxFixture();
      state.errorItemOnly = true;
      errors.push("exceeded retry limit, last status: 429 Too Many Requests");
      state.timedOut = true;
      assert.equal(yield* poll("e"), "pending");
      state.timedOut = false;
      assert.equal(yield* poll("e"), "sent");
      assert.deepEqual(actions.slice(-3), ["send", "antigravity", "send"]);
      assert.equal(yield* poll("e"), "unchanged");
    }).pipe(Effect.scoped)
);
testEffect(
  "Delayed non-quota failures leave the decision due without changing providers",
  () =>
    Effect.gen(function* () {
      const { poll, actions, state, errors } = yield* inboxFixture();
      errors.push("Service unavailable");
      state.timedOut = true;
      assert.equal(yield* poll("d"), "pending");
      state.timedOut = false;
      assert.equal(yield* poll("d"), "sent");
      assert.deepEqual(actions, ["create", "send", "send"]);
    }).pipe(Effect.scoped)
);
testEffect(
  "Repeated non-quota failures stop spamming the inbox until decisions change",
  () =>
    Effect.gen(function* () {
      const { poll, actions, state, errors } = yield* inboxFixture();
      errors.push("Service unavailable", "Service unavailable");
      state.timedOut = true;
      assert.equal(yield* poll("d"), "pending");
      assert.equal(yield* poll("d"), "pending");
      state.timedOut = false;
      assert.equal(yield* poll("d"), "unchanged");
      assert.equal(yield* poll("d"), "unchanged");
      assert.deepEqual(actions, ["create", "send", "send"]);
      assert.equal(yield* poll("d", "e"), "sent");
      assert.deepEqual(actions, ["create", "send", "send", "send"]);
    }).pipe(Effect.scoped)
);
testEffect(
  "Repeated exhaustion caps retries and prefers another provider on recovery",
  () =>
    Effect.gen(function* () {
      const { poll, actions, errors } = yield* inboxFixture();
      errors.push(
        "quota reached",
        "Credit balance is too low",
        "last status: 429",
        "quota reached",
        "Credit balance is too low",
        "last status: 429"
      );
      assert.ok(Result.isFailure(yield* Effect.result(poll("d"))));
      assert.ok(Result.isFailure(yield* Effect.result(poll("d"))));
      const sendsAfterCap = actions.filter((entry) => entry === "send").length;
      assert.equal(sendsAfterCap, 6);
      assert.equal(yield* poll("d"), "unchanged");
      assert.equal(
        actions.filter((entry) => entry === "send").length,
        sendsAfterCap
      );
      assert.equal(yield* poll("d", "e"), "sent");
      assert.deepEqual(actions.slice(-2), ["claudeAgent", "send"]);
    }).pipe(Effect.scoped)
);
testEffect(
  "Repeated synchronous non-quota failures stop retrying after the cap",
  () =>
    Effect.gen(function* () {
      const { poll, actions, errors } = yield* inboxFixture();
      errors.push("Service unavailable", "Service unavailable");
      assert.ok(Result.isFailure(yield* Effect.result(poll("g"))));
      assert.ok(Result.isFailure(yield* Effect.result(poll("g"))));
      assert.equal(yield* poll("g"), "unchanged");
      assert.deepEqual(actions, ["create", "send", "send"]);
    }).pipe(Effect.scoped)
);
testEffect(
  "Synchronous non-quota MCP send errors are checkpointed and capped",
  () =>
    Effect.gen(function* () {
      const { poll, actions, server, state } = yield* inboxFixture();
      state.sendError = true;
      assert.ok(Result.isFailure(yield* Effect.result(poll("h"))));
      state.provider = "antigravity";
      assert.ok(Result.isFailure(yield* Effect.result(poll("h"))));
      assert.equal(yield* poll("h"), "unchanged");
      assert.deepEqual(actions, ["create", "send", "send"]);
      const sendIds = server.calls
        .filter((call) => call.name === "t3_thread_send")
        .map((call) => call.args?.clientRequestId);
      assert.equal(sendIds.length, 2);
      assert.equal(sendIds[0], sendIds[1]);
      state.sendError = false;
      assert.equal(yield* poll("h", "i"), "sent");
      assert.deepEqual(actions, ["create", "send", "send", "send"]);
    }).pipe(Effect.scoped)
);
testEffect(
  "New decisions keep a full retry budget after a prior delayed non-quota failure",
  () =>
    Effect.gen(function* () {
      const { poll, actions, state, errors } = yield* inboxFixture();
      errors.push("Service unavailable", "Service unavailable");
      state.timedOut = true;
      assert.equal(yield* poll("j"), "pending");
      assert.equal(yield* poll("j", "k"), "pending");
      state.timedOut = false;
      assert.equal(yield* poll("j", "k"), "sent");
      assert.deepEqual(actions, ["create", "send", "send", "send"]);
    }).pipe(Effect.scoped)
);
testEffect(
  "Title-only usage limit error activity items trigger inbox failover",
  () =>
    Effect.gen(function* () {
      const { poll, actions, state, errors } = yield* inboxFixture();
      state.errorItemOnly = true;
      state.titleOnlyQuota = true;
      errors.push("opaque failure");
      state.timedOut = true;
      assert.equal(yield* poll("f"), "pending");
      state.timedOut = false;
      assert.equal(yield* poll("f"), "sent");
      assert.deepEqual(actions.slice(-3), ["send", "antigravity", "send"]);
    }).pipe(Effect.scoped)
);

testEffect(
  "First decision clones and registers the target before the root thread starts",
  () =>
    Effect.gen(function* () {
      const { poll, state, actions } = yield* inboxFixture();
      state.missing = true;
      state.registered = false;
      yield* poll();
      assert.deepEqual(actions, []);
      yield* poll("a");
      assert.deepEqual(actions, ["clone", "register", "create", "send"]);
    }).pipe(Effect.scoped)
);

testEffect(
  "A conflicting origin stops delivery before T3 sees the decision",
  () =>
    Effect.gen(function* () {
      const { poll, state, actions } = yield* inboxFixture();
      state.wrongOrigin = true;
      assert.ok(Result.isFailure(yield* Effect.result(poll("a"))));
      assert.deepEqual(actions, []);
    }).pipe(Effect.scoped)
);

testEffect("A pin in another project cannot receive an inbox", () =>
  Effect.gen(function* () {
    const { deliver, state, actions } = yield* inboxFixture();
    state.misplaced = true;
    assert.ok(
      Result.isFailure(
        yield* Effect.result(deliver("owner/project", "adopted", "a"))
      )
    );
    assert.deepEqual(actions, []);
  }).pipe(Effect.scoped)
);

testEffect("Move a legacy inbox only after the old conversation is idle", () =>
  Effect.gen(function* () {
    const { poll, actions, state } = yield* inboxFixture();
    yield* poll("old");
    state.misplaced = true;
    state.busy = true;
    assert.equal(yield* poll("new"), "deferred");
    state.busy = false;
    assert.equal(yield* poll("new"), "sent");
    assert.deepEqual(actions, ["create", "send", "create", "send", "settle"]);
    assert.equal(yield* poll("new"), "unchanged");
  }).pipe(Effect.scoped)
);

testEffect(
  "Only an interrupted legacy delivery can move past stale approval cards",
  () =>
    Effect.gen(function* () {
      const { poll, actions, state } = yield* inboxFixture();
      state.timedOut = true;
      yield* poll("a");
      state.legacy = true;
      state.requests = 3;
      state.timedOut = false;
      assert.equal(yield* poll("a"), "deferred");
      state.interrupted = true;
      state.busy = true;
      assert.equal(yield* poll("a"), "deferred");
      state.busy = false;
      assert.equal(yield* poll("a"), "sent");
      assert.equal(yield* poll("a"), "unchanged");
      assert.deepEqual(actions, ["create", "send", "create", "send"]);
    }).pipe(Effect.scoped)
);

testEffect(
  "A provider credit error behind a generic T3 failure triggers failover",
  () =>
    Effect.gen(function* () {
      const cp = makeControlPlaneMock(makeClaimedJob());
      const runner = makeFakeCommandRunner((request) => {
        const command = request.args.at(2);
        if (command === "start") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({ threadId: "t", runId: "r" }),
          };
        }
        if (command === "show") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              error: "Claude gave up after repeated API errors.",
              messages: [
                { role: "assistant", text: "Credit balance is too low" },
                { role: "assistant", text: "" },
              ],
              thread: { threadId: "t", title: "skills", status: "failed" },
            }),
          };
        }
        return { exitCode: 0, stderr: "", stdout: "[]" };
      });
      const cycle = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(makeLiveStackLayer(runner.layer, cp.layer))
      );
      assert.equal(cycle.action, "quota_limit");
      assert.equal(cycle.exhaustedProvider, "claudeAgent");
    })
);

testEffect(
  "Copybara upstreamSource routes inbox workspace registration to the source monorepo and includes mirror instructions",
  () =>
    Effect.gen(function* () {
      const { deliverMirror, server, state } = yield* inboxFixture();
      state.expectedRoot = "/fixture/house";
      state.registered = false;
      const result = yield* deliverMirror(
        "owner/xiaomi-aircon",
        {
          kind: "copybara",
          path: "aircon",
          publishSkill: ".agents/skills/publish/SKILL.md",
          repo: "owner/house",
        },
        "pr-4"
      );
      assert.equal(result, "sent");
      const projectCreate = server.calls.find(
        (call) => call.name === "t3_project_create"
      );
      assert.equal(projectCreate?.args?.workspaceRoot, "/fixture/house");
      const threadLaunch = server.calls.find(
        (call) => call.name === "t3_thread_launch"
      );
      assert.equal(threadLaunch?.args?.title, "Nestor · owner/xiaomi-aircon");
      const send = server.calls.find((call) => call.name === "t3_thread_send");
      const message = JSON.stringify(send?.args?.message ?? "");
      assert.match(message, /Copybara mirror.*owner\/house.*aircon\//u);
      assert.match(message, /<public>\.\.\.<\/public>/u);
    }).pipe(Effect.scoped)
);

function makeCustomBotPullRunner() {
  return makeFakeCommandRunner((request) => {
    if (request.command === "gh") {
      const endpoint = request.args[1] ?? "";
      if (endpoint === "repos/Hebilicious/gommage/issues/13") {
        return {
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify({
            author_association: "NONE",
            user: { login: "release-app[bot]" },
          }),
        };
      }
      if (endpoint === "repos/Hebilicious/gommage/pulls/20") {
        return {
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify({
            author_association: "NONE",
            base: { repo: { full_name: "Hebilicious/gommage" } },
            body: null,
            head: {
              repo: { full_name: "Hebilicious/gommage" },
              sha: "abc123",
            },
            number: 20,
            title: "Release",
            user: { login: "acme-release[bot]" },
          }),
        };
      }
      return { exitCode: 0, stderr: "", stdout: "[]" };
    }
    const command = request.args.at(2);
    if (command === "start") {
      return {
        exitCode: 0,
        stderr: "",
        stdout: JSON.stringify({ threadId: "t-conv", runId: "r-conv" }),
      };
    }
    if (command === "show") {
      return {
        exitCode: 0,
        stderr: "",
        stdout: JSON.stringify({
          error: null,
          messages: [
            {
              role: "assistant",
              text: "VERDICT: approve\nPR: https://github.com/Hebilicious/gommage/pull/20",
            },
          ],
          thread: {
            status: "completed",
            threadId: "t-conv",
            title: "conv",
          },
        }),
      };
    }
    return { exitCode: 0, stderr: "", stdout: "[]" };
  });
}

testEffect(
  "runPullCycle loads conventions from the control plane before laptop issue and PR trust checks",
  () =>
    Effect.gen(function* () {
      const customConventions = {
        key: "conventions" as const,
        updatedAt: "2026-06-01T00:00:00.000Z",
        value: {
          release: {
            botLogins: ["acme-release[bot]"],
            tool: "custom",
          },
          trustedIssueBots: ["release-app[bot]"],
        },
      };

      const baseJob = makeClaimedJob();
      const { issueTrust: _omittedIssueTrust, ...jobWithoutIssueTrust } =
        baseJob;
      const botIssueJob: ClaimedJob = {
        ...jobWithoutIssueTrust,
        id: "job-custom-bot-issue",
        kind: "issue",
        refNumber: 13,
      };

      const botPrReviewJob: ClaimedJob = {
        ...baseJob,
        id: "job-custom-bot-pr",
        kind: "review",
        refNumber: 20,
      };

      const blockedIssueCp = makeControlPlaneMock(botIssueJob);
      const blockedIssue = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(
          makeLiveStackLayer(
            makeCustomBotPullRunner().layer,
            blockedIssueCp.layer
          )
        )
      );
      assert.equal(blockedIssue.action, "blocked_untrusted_issue");

      const allowedIssueCp = makeControlPlaneMock(botIssueJob, [
        customConventions,
      ]);
      const allowedIssue = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(
          makeLiveStackLayer(
            makeCustomBotPullRunner().layer,
            allowedIssueCp.layer
          )
        )
      );
      assert.equal(allowedIssue.action, "dispatched");

      const blockedPrCp = makeControlPlaneMock(botPrReviewJob);
      const blockedPr = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(
          makeLiveStackLayer(makeCustomBotPullRunner().layer, blockedPrCp.layer)
        )
      );
      assert.equal(blockedPr.action, "blocked_external_pr");

      const allowedPrCp = makeControlPlaneMock(botPrReviewJob, [
        customConventions,
      ]);
      const allowedPr = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(
          makeLiveStackLayer(makeCustomBotPullRunner().layer, allowedPrCp.layer)
        )
      );
      assert.equal(allowedPr.action, "dispatched");

      const failingConfigRunner = makeCustomBotPullRunner();
      const failingConfigCp = makeControlPlaneMock(botPrReviewJob, [], {
        failConfigGet: true,
      });
      const failedConfigError = yield* Effect.flip(
        runPullCycle({ orchestratorName: "t3" }).pipe(
          Effect.provide(
            makeLiveStackLayer(failingConfigRunner.layer, failingConfigCp.layer)
          )
        )
      );
      assert.equal(failedConfigError._tag, "NestorStorageError");
      assert.equal(failingConfigCp.getClaimCalls(), 0);
      assert.equal(failingConfigRunner.calls.length, 0);

      const malformedConfigRunner = makeCustomBotPullRunner();
      const malformedConfigCp = makeControlPlaneMock(botPrReviewJob, [
        {
          key: "conventions",
          updatedAt: "2026-06-01T00:00:00.000Z",
          value: { release: { tool: "not-a-valid-tool" } },
        },
      ]);
      const malformedConfigError = yield* Effect.flip(
        runPullCycle({ orchestratorName: "t3" }).pipe(
          Effect.provide(
            makeLiveStackLayer(
              malformedConfigRunner.layer,
              malformedConfigCp.layer
            )
          )
        )
      );
      assert.equal(malformedConfigError._tag, "OrchestratorAdapterError");
      assert.equal(malformedConfigCp.getClaimCalls(), 0);
      assert.equal(malformedConfigRunner.calls.length, 0);
    })
);

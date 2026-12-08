import assert from "node:assert/strict";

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
  JobsReportInput,
  MetricsOverviewOutput,
} from "@nestor/acidcat/nestor";
import { Effect, Layer, Predicate, Result } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { CommandRunner } from "./command-runner.ts";
import type { CommandOutput, CommandRunRequest } from "./command-runner.ts";
import {
  githubCliPullRequestInspectorLayer,
  laptopOrchestratorFromHarnessLayer,
} from "./github-cli-inspector.ts";
import { OrchestratorHarness, buildCorrelationTag } from "./harness.ts";
import { runPullCycle } from "./orchestrator-adapter.ts";
import { t3CliConfigFromEnv, t3CliHarnessLayer } from "./t3-cli-adapter.ts";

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
    kind: "issue",
    refNumber: 5,
    repo: "Hebilicious/gommage",
    reviewFamily: "openai",
    reviewModel: {
      family: "openai",
      model: "gpt-6.2-sol",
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

function makeControlPlaneMock(initialJob: ClaimedJob | null) {
  let job = initialJob;
  const reports: JobsReportInput[] = [];

  const layer = Layer.succeed(
    NestorControlPlane,
    NestorControlPlane.of({
      complianceAudit: (): Effect.Effect<ComplianceAuditOutput> =>
        Effect.succeed({ items: [] }),
      configGet: (): Effect.Effect<ConfigGetOutput> =>
        Effect.succeed({ entries: [] }),
      configSet: unusedMethod,
      digestAck: () => Effect.succeed({ acknowledged: 0 }),
      digestGet: (): Effect.Effect<DigestGetOutput> =>
        Effect.succeed({ projects: [], totalItems: 0 }),
      inventoryList: (): Effect.Effect<InventoryListOutput> =>
        Effect.succeed({ items: [] }),
      inventorySync: unusedMethod,
      jobsClaim: () =>
        Effect.sync(() => {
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

  return { layer, reports };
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
  cpLayer: Layer.Layer<NestorControlPlane>
) {
  const harnessLayer = t3CliHarnessLayer({
    baseDir: "/home/heb/.t3",
    maxWaitMs: 30_000,
    nodeBinary: "/usr/bin/node",
    pollIntervalMs: 1,
    t3BinPath: "/home/heb/GitHub/t3code/apps/server/src/bin.ts",
    t3Cwd: "/home/heb/GitHub/t3code",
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

testEffect(
  "T3CliOrchestratorAdapter launches worktree thread with model flags, polls until PR opens, and reports outcomes",
  () =>
    Effect.gen(function* () {
      const job = makeClaimedJob();
      const cp = makeControlPlaneMock(job);
      let showCalls = 0;

      const runner = makeFakeCommandRunner((request) => {
        if (request.command === "gh" && request.args[0] === "pr") {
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
        if (request.command === "gh" && request.args[1] === "view") {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              authorAssociation: "FIRST_TIME_CONTRIBUTOR",
              isCrossRepository: true,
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

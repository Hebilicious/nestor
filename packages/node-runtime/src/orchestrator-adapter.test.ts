import assert from "node:assert/strict";

import {
  NestorControlPlane,
  NestorInvariantErrorSchema,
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
import { edgeMcpResponse, workerAuthConfigFromEnv } from "@nestor/edge-runtime";
import { authorizeWorkerRequest } from "@nestor/edge-runtime/auth";
import { Effect, Layer, Predicate, Result } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import {
  nestorControlPlaneMcpLayer,
  remoteMcpConfigFromEnv,
} from "./mcp-client.ts";
import {
  LaptopOrchestratorPort,
  QuotaLimitErrorSchema,
  runPullCycle,
} from "./orchestrator-adapter.ts";
import type {
  ExistingOrchestratorRef,
  ExistingPullRequestRef,
} from "./orchestrator-adapter.ts";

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
    claimedUntil: "2026-12-08T03:00:00Z",
    clientRequestId: "nestor:Hebilicious/gommage:issue:2:sha:r1",
    headSha: "sha-initial",
    id: "job-issue-2",
    idempotencyKey: "Hebilicious/gommage:issue:2:sha-initial",
    implFamily: "anthropic",
    kind: "issue",
    refNumber: 2,
    repo: "Hebilicious/gommage",
    reviewFamily: "openai",
    reviewModel: {
      family: "openai",
      model: "gpt-6.2-sol",
      options: { reasoningEffort: "low" },
      provider: "codex",
    },
    round: 1,
    summary: "Migrate release workflow to heb-release",
    ...overrides,
  };
}

function unsupportedAdapterMethod() {
  return Effect.fail(
    NestorStorageErrorSchema.make({ reason: "Unused in adapter test." })
  );
}

function toRequestUrl(input: RequestInfo | URL): string {
  if (input instanceof Request) {
    return input.url;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input;
}

function createMockMcpControlPlane(params: {
  readonly job: ClaimedJob | null;
  readonly onReport?: (input: JobsReportInput) => void;
}) {
  const reports: JobsReportInput[] = [];
  let currentJob = params.job;

  const layer = Layer.succeed(
    NestorControlPlane,
    NestorControlPlane.of({
      complianceAudit: (): Effect.Effect<ComplianceAuditOutput> =>
        Effect.succeed({ items: [] }),
      configGet: (): Effect.Effect<ConfigGetOutput> =>
        Effect.succeed({ entries: [] }),
      configSet: unsupportedAdapterMethod,
      digestAck: () => Effect.succeed({ acknowledged: 0 }),
      digestGet: (): Effect.Effect<DigestGetOutput> =>
        Effect.succeed({ projects: [], totalItems: 0 }),
      inventoryList: (): Effect.Effect<InventoryListOutput> =>
        Effect.succeed({ items: [] }),
      inventorySync: unsupportedAdapterMethod,
      jobsClaim: () =>
        Effect.sync(() => {
          const claimed = currentJob;
          currentJob = null;
          return { job: claimed };
        }),
      jobsReport: (input) => {
        if (input.outcome === "quota_limit") {
          reports.push(input);
          params.onReport?.(input);
          return Effect.succeed({
            id: input.id,
            nextJobId: `${input.id}-fallback`,
            round: 1,
            status: "queued",
          });
        }
        if (input.reviewFamily === "anthropic") {
          return Effect.fail(
            NestorInvariantErrorSchema.make({
              message: "review_family must differ from impl_family",
            })
          );
        }
        reports.push(input);
        params.onReport?.(input);
        return Effect.succeed({
          id: input.id,
          nextJobId:
            input.outcome === "pr_opened" ? `${input.id}-review` : null,
          round: 1,
          status: input.outcome === "pr_opened" ? "needs_review" : "done",
        });
      },
      metricsCollect: unsupportedAdapterMethod,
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
      policySet: unsupportedAdapterMethod,
      sweepRun: unsupportedAdapterMethod,
    })
  );

  return { layer, reports };
}

function makeAuthenticatedMcpClient(
  bearerToken: string,
  services: Layer.Layer<NestorControlPlane>
) {
  const auth = workerAuthConfigFromEnv({ NESTOR_BEARER_TOKEN: bearerToken });
  const envConfig = remoteMcpConfigFromEnv({
    NESTOR_BEARER_TOKEN: bearerToken,
    NESTOR_URL: "https://nestor.example.com",
  });
  assert.ok(envConfig !== null);

  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(toRequestUrl(input), init);
    const outcome = await authorizeWorkerRequest(req, auth);
    if (!outcome.authenticated) {
      return outcome.response;
    }
    return await edgeMcpResponse(req, {
      identity: { name: "nestor", version: "0.1.0" },
      origin: "https://nestor.example.com",
      services,
    });
  };

  return nestorControlPlaneMcpLayer({ ...envConfig, fetch: fetchImpl });
}

testEffect(
  "authenticated remote /mcp layer executes jobs.claim and jobs.report and rejects unauthenticated requests with 401",
  () =>
    Effect.gen(function* () {
      const job = makeClaimedJob();
      const mock = createMockMcpControlPlane({ job });
      const mcpLayer = makeAuthenticatedMcpClient(
        "varlock-bearer-secret",
        mock.layer
      );

      const unauthLayer = nestorControlPlaneMcpLayer({
        bearerToken: "wrong-token",
        endpoint: "https://nestor.example.com",
        fetch: async (input, init) => {
          const req = new Request(toRequestUrl(input), init);
          const outcome = await authorizeWorkerRequest(req, {
            bearerToken: "varlock-bearer-secret",
          });
          return outcome.authenticated
            ? new Response("unexpected", { status: 200 })
            : outcome.response;
        },
      });

      const unauthResult = yield* Effect.gen(function* () {
        const cp = yield* NestorControlPlane;
        return yield* cp.jobsClaim({ orchestrator: "t3" });
      }).pipe(Effect.provide(unauthLayer), Effect.result);
      assert.ok(Result.isFailure(unauthResult));
      assert.ok(Predicate.isTagged(unauthResult.failure, "NestorStorageError"));
      assert.ok(unauthResult.failure.reason.includes("HTTP 401"));

      yield* Effect.gen(function* () {
        const cp = yield* NestorControlPlane;
        const claimed = yield* cp.jobsClaim({ orchestrator: "t3" });
        assert.ok(claimed.job !== null);
        assert.equal(claimed.job.id, "job-issue-2");
        const reported = yield* cp.jobsReport({
          claimToken: claimed.job.claimToken,
          headSha: "sha-pr-19",
          id: claimed.job.id,
          orchestratorRef: "t3-thread://42",
          outcome: "pr_opened",
          refNumber: 19,
          summary: "Opened PR #19",
        });
        assert.equal(reported.nextJobId, "job-issue-2-review");
      }).pipe(Effect.provide(mcpLayer));

      assert.equal(mock.reports.length, 1);
      assert.equal(mock.reports[0]?.refNumber, 19);
    })
);

testEffect(
  "lost-reply reconciliation finds an existing PR or thread by clientRequestId instead of spawning a duplicate worktree",
  () =>
    Effect.gen(function* () {
      const job = makeClaimedJob();
      const mock = createMockMcpControlPlane({ job });
      const mcpLayer = makeAuthenticatedMcpClient(
        "varlock-bearer-secret",
        mock.layer
      );
      let launchCalls = 0;

      const existingPr: ExistingPullRequestRef = {
        headSha: "sha-reconciled-pr",
        number: 21,
        threadRef: "t3-thread://existing-21",
        title: "fix: recovered lost launch PR",
      };

      const adapterLayer = Layer.succeed(
        LaptopOrchestratorPort,
        LaptopOrchestratorPort.of({
          findExistingPrByClientRequestId: () => Effect.succeed(existingPr),
          findExistingThreadByClientRequestId: () => Effect.succeed(null),
          launchWorktreeThread: () =>
            Effect.sync(() => {
              launchCalls += 1;
              return { threadRef: "unexpected-duplicate" };
            }),
          readThreadOutcome: () => Effect.die("unexpected read"),
        })
      );

      const cycle = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(Layer.mergeAll(mcpLayer, adapterLayer))
      );

      assert.equal(launchCalls, 0);
      assert.equal(cycle.action, "reconciled_existing_pr");
      if (cycle.action === "reconciled_existing_pr") {
        assert.equal(cycle.refNumber, 21);
        assert.equal(cycle.nextJobId, "job-issue-2-review");
      }
      assert.equal(mock.reports[0]?.outcome, "pr_opened");

      const threadJob = makeClaimedJob({
        clientRequestId: "req-existing-thread",
        id: "job-thread-2",
      });
      const mock2 = createMockMcpControlPlane({ job: threadJob });
      const mcpLayer2 = makeAuthenticatedMcpClient(
        "varlock-bearer-secret",
        mock2.layer
      );
      let launchCalls2 = 0;
      const existingThread: ExistingOrchestratorRef = {
        headSha: null,
        refNumber: null,
        status: "running",
        summary: "Still executing",
        threadRef: "t3-thread://still-running",
      };
      const adapterLayer2 = Layer.succeed(
        LaptopOrchestratorPort,
        LaptopOrchestratorPort.of({
          findExistingPrByClientRequestId: () => Effect.succeed(null),
          findExistingThreadByClientRequestId: () =>
            Effect.succeed(existingThread),
          launchWorktreeThread: () =>
            Effect.sync(() => {
              launchCalls2 += 1;
              return { threadRef: "unexpected-duplicate" };
            }),
          readThreadOutcome: () => Effect.die("unexpected read"),
        })
      );
      const cycle2 = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(Layer.mergeAll(mcpLayer2, adapterLayer2))
      );
      assert.equal(launchCalls2, 0);
      assert.equal(cycle2.action, "reconciled_existing_thread");
    })
);

testEffect(
  "refuses local worktree checkout for external contributor PRs and reports quota limits cleanly",
  () =>
    Effect.gen(function* () {
      const externalJob = makeClaimedJob({
        id: "job-external-pr",
        kind: "pr",
        refNumber: 99,
        summary: "[external-pr] Outside contributor PR",
      });
      const mockExternal = createMockMcpControlPlane({ job: externalJob });
      let externalLaunches = 0;
      const externalAdapter = Layer.succeed(
        LaptopOrchestratorPort,
        LaptopOrchestratorPort.of({
          findExistingPrByClientRequestId: () => Effect.succeed(null),
          findExistingThreadByClientRequestId: () => Effect.succeed(null),
          launchWorktreeThread: () =>
            Effect.sync(() => {
              externalLaunches += 1;
              return { threadRef: "forbidden" };
            }),
          readThreadOutcome: () => Effect.die("unexpected read"),
        })
      );

      const blockedCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(
        Effect.provide(Layer.mergeAll(mockExternal.layer, externalAdapter))
      );
      assert.equal(externalLaunches, 0);
      assert.equal(blockedCycle.action, "blocked_external_pr");
      assert.equal(mockExternal.reports[0]?.outcome, "blocked");

      const quotaJob = makeClaimedJob({ id: "job-quota-1" });
      const mockQuota = createMockMcpControlPlane({ job: quotaJob });
      const quotaAdapter = Layer.succeed(
        LaptopOrchestratorPort,
        LaptopOrchestratorPort.of({
          findExistingPrByClientRequestId: () => Effect.succeed(null),
          findExistingThreadByClientRequestId: () => Effect.succeed(null),
          launchWorktreeThread: () =>
            Effect.fail(
              QuotaLimitErrorSchema.make({
                message: "429 usage limit",
                provider: "claudeAgent",
              })
            ),
          readThreadOutcome: () => Effect.die("unexpected read"),
        })
      );

      const quotaCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(Effect.provide(Layer.mergeAll(mockQuota.layer, quotaAdapter)));
      assert.equal(quotaCycle.action, "quota_limit");
      if (quotaCycle.action === "quota_limit") {
        assert.equal(quotaCycle.exhaustedProvider, "claudeAgent");
        assert.equal(quotaCycle.nextJobId, "job-quota-1-fallback");
      }
      assert.equal(mockQuota.reports[0]?.outcome, "quota_limit");
      assert.equal(mockQuota.reports[0]?.exhaustedProvider, "claudeAgent");
    })
);

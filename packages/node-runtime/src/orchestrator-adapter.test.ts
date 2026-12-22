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
import { Effect, Layer, Predicate, Result, Schema } from "effect";

import { activeProject } from "../../../features/support/project-inventory.ts";
import { testEffect } from "../../../features/support/vitest-adapter.ts";
import {
  isAllowedMcpEndpoint,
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
      model: "gpt-6.3-astra",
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
  readonly inventory?: InventoryListOutput;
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
        Effect.succeed(params.inventory ?? { items: [activeProject] }),
      inventorySync: unsupportedAdapterMethod,
      jobsApprove: unsupportedAdapterMethod,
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
  "authenticated remote /mcp layer executes jobs.claim/report, enforces HTTPS for remote endpoints, and rejects 401",
  () =>
    Effect.gen(function* () {
      assert.equal(
        isAllowedMcpEndpoint("https://nestor.example.com/mcp"),
        true
      );
      assert.equal(isAllowedMcpEndpoint("http://localhost:1337/mcp"), true);
      assert.equal(isAllowedMcpEndpoint("http://127.0.0.1:8787/mcp"), true);
      assert.equal(
        isAllowedMcpEndpoint("http://nestor.example.com/mcp"),
        false
      );
      assert.equal(
        remoteMcpConfigFromEnv({
          NESTOR_BEARER_TOKEN: "secret",
          NESTOR_URL: "http://nestor.example.com",
        }),
        null
      );

      let insecureFetchCalls = 0;
      const insecureLayer = nestorControlPlaneMcpLayer({
        bearerToken: "secret",
        endpoint: "http://nestor.example.com",
        fetch: async () => {
          insecureFetchCalls += 1;
          return await Promise.resolve(new Response("ok", { status: 200 }));
        },
      });
      const insecureResult = yield* Effect.gen(function* () {
        const cp = yield* NestorControlPlane;
        return yield* cp.jobsClaim({ orchestrator: "t3" });
      }).pipe(Effect.provide(insecureLayer), Effect.result);
      assert.ok(Result.isFailure(insecureResult));
      assert.equal(insecureFetchCalls, 0);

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

      const listResponse = yield* Effect.promise(
        async () =>
          await edgeMcpResponse(
            new Request("https://nestor.example.com/mcp", {
              body: JSON.stringify({
                id: "list-tools",
                jsonrpc: "2.0",
                method: "tools/list",
                params: {
                  _meta: {
                    "io.modelcontextprotocol/clientCapabilities": {},
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                  },
                },
              }),
              headers: {
                Accept: "application/json, text/event-stream",
                "Content-Type": "application/json",
                "MCP-Protocol-Version": "2026-07-28",
                "Mcp-Method": "tools/list",
              },
              method: "POST",
            }),
            {
              identity: { name: "nestor", version: "0.1.0" },
              origin: "https://nestor.example.com",
              services: mock.layer,
            }
          )
      );
      assert.equal(listResponse.status, 200);
      // BOUNDARY: Decode MCP tools/list response before asserting provider-safe tool names.
      const listed = yield* Schema.decodeUnknownEffect(
        Schema.fromJsonString(
          Schema.Struct({
            result: Schema.Struct({
              tools: Schema.Array(Schema.Struct({ name: Schema.String })),
            }),
          })
        )
      )(yield* Effect.promise(async () => await listResponse.text()));
      const toolNames = listed.result.tools.map((entry) => entry.name);
      assert.equal(toolNames.length, 14);
      for (const name of toolNames) {
        assert.match(name, /^[a-zA-Z0-9_-]{1,64}$/u);
      }
      assert.ok(toolNames.includes("nestor_inventory_list"));
      assert.ok(toolNames.includes("nestor_jobs_claim"));
      assert.equal(toolNames.includes("nestor.inventory.list"), false);

      const dottedCallResponse = yield* Effect.promise(
        async () =>
          await edgeMcpResponse(
            new Request("https://nestor.example.com/mcp", {
              body: JSON.stringify({
                id: "dotted-call",
                jsonrpc: "2.0",
                method: "tools/call",
                params: {
                  _meta: {
                    "io.modelcontextprotocol/clientCapabilities": {},
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                  },
                  arguments: { orchestrator: "t3" },
                  name: "nestor.jobs.claim",
                },
              }),
              headers: {
                Accept: "application/json, text/event-stream",
                "Content-Type": "application/json",
                "MCP-Protocol-Version": "2026-07-28",
                "Mcp-Method": "tools/call",
                "Mcp-Name": "nestor.jobs.claim",
              },
              method: "POST",
            }),
            {
              identity: { name: "nestor", version: "0.1.0" },
              origin: "https://nestor.example.com",
              services: mock.layer,
            }
          )
      );
      assert.equal(dottedCallResponse.status, 200);
      // BOUNDARY: Decode MCP error envelope for rejected dotted tool name.
      const dottedCallEnvelope = yield* Schema.decodeUnknownEffect(
        Schema.fromJsonString(
          Schema.Struct({
            error: Schema.Struct({
              code: Schema.Int,
              message: Schema.String,
            }),
          })
        )
      )(yield* Effect.promise(async () => await dottedCallResponse.text()));
      assert.equal(dottedCallEnvelope.error.code, -32_602);
    })
);

testEffect(
  "lost-reply reconciliation looks up existing PR or thread by exact clientRequestId instead of spawning a duplicate worktree",
  () =>
    Effect.gen(function* () {
      const job = makeClaimedJob();
      const mock = createMockMcpControlPlane({ job });
      const mcpLayer = makeAuthenticatedMcpClient(
        "varlock-bearer-secret",
        mock.layer
      );
      let launchCalls = 0;
      const seenPrLookups: { readonly repo: string; readonly reqId: string }[] =
        [];

      const existingPr: ExistingPullRequestRef = {
        headSha: "sha-reconciled-pr",
        number: 21,
        threadRef: "t3-thread://existing-21",
        title: "fix: recovered lost launch PR",
      };

      const adapterLayer = Layer.succeed(
        LaptopOrchestratorPort,
        LaptopOrchestratorPort.of({
          findExistingPrByClientRequestId: (repo, reqId) =>
            Effect.sync(() => {
              seenPrLookups.push({ repo, reqId });
              return reqId === job.clientRequestId ? existingPr : null;
            }),
          findExistingThreadByClientRequestId: () => Effect.succeed(null),
          launchWorktreeThread: () =>
            Effect.sync(() => {
              launchCalls += 1;
              return { threadRef: "unexpected-duplicate" };
            }),
          readThreadOutcome: () => Effect.die("unexpected read"),
          verifyIssueIsTrustedOwner: () => Effect.succeed(true),
          verifyPullRequestIsInternal: () => Effect.succeed(true),
        })
      );

      const cycle = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(Layer.mergeAll(mcpLayer, adapterLayer))
      );

      assert.equal(launchCalls, 0);
      assert.deepEqual(seenPrLookups, [
        { repo: "Hebilicious/gommage", reqId: job.clientRequestId },
      ]);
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
      const seenThreadLookups: {
        readonly repo: string;
        readonly reqId: string;
      }[] = [];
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
          findExistingThreadByClientRequestId: (repo, reqId) =>
            Effect.sync(() => {
              seenThreadLookups.push({ repo, reqId });
              return reqId === "req-existing-thread" ? existingThread : null;
            }),
          launchWorktreeThread: () =>
            Effect.sync(() => {
              launchCalls2 += 1;
              return { threadRef: "unexpected-duplicate" };
            }),
          readThreadOutcome: () => Effect.die("unexpected read"),
          verifyIssueIsTrustedOwner: () => Effect.succeed(true),
          verifyPullRequestIsInternal: () => Effect.succeed(true),
        })
      );
      const cycle2 = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(Layer.mergeAll(mcpLayer2, adapterLayer2))
      );
      assert.equal(launchCalls2, 0);
      assert.deepEqual(seenThreadLookups, [
        { repo: "Hebilicious/gommage", reqId: "req-existing-thread" },
      ]);
      assert.equal(cycle2.action, "reconciled_existing_thread");

      const doneThreadJob = makeClaimedJob({
        clientRequestId: "req-existing-thread-done",
        id: "job-thread-2",
      });
      const mock3 = createMockMcpControlPlane({ job: doneThreadJob });
      const mcpLayer3 = makeAuthenticatedMcpClient(
        "varlock-bearer-secret",
        mock3.layer
      );
      let launchCalls3 = 0;
      const settledThread: ExistingOrchestratorRef = {
        headSha: "sha-reconciled-33",
        refNumber: 33,
        status: "completed",
        summary: "Opened PR #33 before disconnect",
        threadRef: "t3-thread://settled-33",
      };
      const adapterLayer3 = Layer.succeed(
        LaptopOrchestratorPort,
        LaptopOrchestratorPort.of({
          findExistingPrByClientRequestId: () => Effect.succeed(null),
          findExistingThreadByClientRequestId: (_repo, reqId) =>
            Effect.succeed(
              reqId === "req-existing-thread-done" ? settledThread : null
            ),
          launchWorktreeThread: () =>
            Effect.sync(() => {
              launchCalls3 += 1;
              return { threadRef: "unexpected-duplicate" };
            }),
          readThreadOutcome: () => Effect.die("unexpected read"),
          verifyIssueIsTrustedOwner: () => Effect.succeed(true),
          verifyPullRequestIsInternal: () => Effect.succeed(true),
        })
      );
      const cycle3 = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(Layer.mergeAll(mcpLayer3, adapterLayer3))
      );
      assert.equal(launchCalls3, 0);
      assert.equal(cycle3.action, "reconciled_existing_thread");
      if (cycle3.action === "reconciled_existing_thread") {
        assert.equal(cycle3.nextJobId, "job-thread-2-review");
      }
      assert.equal(mock3.reports[0]?.outcome, "pr_opened");
      assert.equal(mock3.reports[0]?.refNumber, 33);
      assert.equal(mock3.reports[0]?.headSha, "sha-reconciled-33");

      const doneReviewJob = makeClaimedJob({
        clientRequestId: "req-existing-review-done",
        headSha: "sha-pr-33",
        id: "job-review-33",
        kind: "review",
        refNumber: 33,
      });
      const mock4 = createMockMcpControlPlane({ job: doneReviewJob });
      const mcpLayer4 = makeAuthenticatedMcpClient(
        "varlock-bearer-secret",
        mock4.layer
      );
      const settledReviewThread: ExistingOrchestratorRef = {
        headSha: null,
        refNumber: 33,
        sessionId: "settled-review-33",
        status: "completed",
        summary: "Completed review thread before disconnect",
        threadRef: "https://app.t3.codes/threads/env/settled-review-33",
      };
      const readReviewCalls: {
        readonly jobId: string | undefined;
        readonly ref: string;
      }[] = [];
      const adapterLayer4 = Layer.succeed(
        LaptopOrchestratorPort,
        LaptopOrchestratorPort.of({
          findExistingPrByClientRequestId: () => Effect.succeed(null),
          findExistingThreadByClientRequestId: (_repo, reqId) =>
            Effect.succeed(
              reqId === "req-existing-review-done" ? settledReviewThread : null
            ),
          launchWorktreeThread: () =>
            Effect.die("unexpected duplicate review launch"),
          readThreadOutcome: (ref, jobArg) =>
            Effect.sync(() => {
              readReviewCalls.push({ jobId: jobArg?.id, ref });
              return {
                headSha: "sha-pr-33",
                outcome: "approved",
                refNumber: 33,
                summary: "Recovered standalone APPROVED verdict",
              };
            }),
          verifyIssueIsTrustedOwner: () => Effect.succeed(true),
          verifyPullRequestIsInternal: () => Effect.succeed(true),
        })
      );
      const cycle4 = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(Layer.mergeAll(mcpLayer4, adapterLayer4))
      );
      assert.equal(cycle4.action, "reconciled_existing_thread");
      if (cycle4.action === "reconciled_existing_thread") {
        assert.equal(cycle4.nextJobId, null);
      }
      assert.deepEqual(readReviewCalls, [
        { jobId: "job-review-33", ref: "settled-review-33" },
      ]);
      assert.equal(mock4.reports[0]?.outcome, "approved");

      const missingVerdictReviewJob = makeClaimedJob({
        clientRequestId: "req-existing-review-missing",
        headSha: "sha-pr-34",
        id: "job-review-34",
        kind: "review",
        refNumber: 34,
      });
      const mock5 = createMockMcpControlPlane({ job: missingVerdictReviewJob });
      const mcpLayer5 = makeAuthenticatedMcpClient(
        "varlock-bearer-secret",
        mock5.layer
      );
      const adapterLayer5 = Layer.succeed(
        LaptopOrchestratorPort,
        LaptopOrchestratorPort.of({
          findExistingPrByClientRequestId: () => Effect.succeed(null),
          findExistingThreadByClientRequestId: () =>
            Effect.succeed({
              headSha: null,
              refNumber: 34,
              sessionId: "settled-review-34",
              status: "completed",
              summary: "Completed without verdict line",
              threadRef: "https://app.t3.codes/threads/env/settled-review-34",
            }),
          launchWorktreeThread: () =>
            Effect.die("unexpected duplicate review launch"),
          readThreadOutcome: () =>
            Effect.succeed({
              headSha: "sha-pr-34",
              outcome: "blocked",
              refNumber: 34,
              summary: "Review thread finished without NESTOR_VERDICT",
            }),
          verifyIssueIsTrustedOwner: () => Effect.succeed(true),
          verifyPullRequestIsInternal: () => Effect.succeed(true),
        })
      );
      const cycle5 = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(Layer.mergeAll(mcpLayer5, adapterLayer5))
      );
      assert.equal(cycle5.action, "reconciled_existing_thread");
      assert.equal(mock5.reports[0]?.outcome, "blocked");
    })
);

const noLaunchAdapter = Layer.succeed(
  LaptopOrchestratorPort,
  LaptopOrchestratorPort.of({
    findExistingPrByClientRequestId: () => Effect.succeed(null),
    findExistingThreadByClientRequestId: () => Effect.succeed(null),
    launchWorktreeThread: () => Effect.die("unexpected launch"),
    readThreadOutcome: () => Effect.die("unexpected read"),
    verifyIssueIsTrustedOwner: () => Effect.succeed(true),
    verifyPullRequestIsInternal: () => Effect.succeed(true),
  })
);
testEffect("A queued job cannot launch on a passive project", () =>
  Effect.gen(function* () {
    for (const effectiveTier of ["archived", "unmaintained"] as const) {
      const passive = createMockMcpControlPlane({
        job: makeClaimedJob({ kind: "tooling" }),
        inventory: { items: [{ ...activeProject, effectiveTier }] },
      });
      const blocked = yield* runPullCycle({ orchestratorName: "t3" }).pipe(
        Effect.provide(Layer.mergeAll(passive.layer, noLaunchAdapter))
      );
      assert.equal(blocked.action, "blocked_policy");
      assert.equal(passive.reports[0]?.outcome, "blocked");
    }
  })
);

testEffect(
  "enforces structural external-PR block (without relying on summary text), distinguishes blocked_no_model, and reports quota_limit",
  () =>
    Effect.gen(function* () {
      const unmarkedExternalJob = makeClaimedJob({
        id: "job-external-pr",
        kind: "pr",
        refNumber: 99,
        summary: "Fix typo in README",
      });
      const mockExternal = createMockMcpControlPlane({
        job: unmarkedExternalJob,
      });
      let externalLaunches = 0;
      const verifiedPrs: {
        readonly repo: string;
        readonly refNumber: number;
      }[] = [];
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
          verifyIssueIsTrustedOwner: () => Effect.succeed(true),
          verifyPullRequestIsInternal: (repo, refNumber) =>
            Effect.sync(() => {
              verifiedPrs.push({ refNumber, repo });
              return false;
            }),
        })
      );

      const blockedCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(
        Effect.provide(Layer.mergeAll(mockExternal.layer, externalAdapter))
      );
      assert.equal(externalLaunches, 0);
      assert.deepEqual(verifiedPrs, [
        { refNumber: 99, repo: "Hebilicious/gommage" },
      ]);
      assert.equal(blockedCycle.action, "blocked_external_pr");
      assert.equal(mockExternal.reports[0]?.outcome, "blocked");
      assert.equal(mockExternal.reports[0]?.refNumber, 99);

      const noModelJob = makeClaimedJob({
        assignedModel: null,
        id: "job-no-model",
      });
      const mockNoModel = createMockMcpControlPlane({ job: noModelJob });
      const noModelCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(
        Effect.provide(Layer.mergeAll(mockNoModel.layer, noLaunchAdapter))
      );
      assert.equal(noModelCycle.action, "blocked_no_model");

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
          verifyIssueIsTrustedOwner: () => Effect.succeed(true),
          verifyPullRequestIsInternal: () => Effect.succeed(true),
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

      const capturedPrompts: string[] = [];
      for (const promptJob of [
        makeClaimedJob({ id: "job-prompt-issue", kind: "issue", refNumber: 7 }),
        makeClaimedJob({
          assignedModel: {
            family: "google",
            model: "gemini-4-neon",
            options: { thought_level: "low" },
            provider: "antigravity",
          },
          id: "job-prompt-review",
          kind: "review",
          refNumber: 7,
        }),
      ]) {
        const promptMock = createMockMcpControlPlane({ job: promptJob });
        const promptAdapter = Layer.succeed(
          LaptopOrchestratorPort,
          LaptopOrchestratorPort.of({
            findExistingPrByClientRequestId: () => Effect.succeed(null),
            findExistingThreadByClientRequestId: () => Effect.succeed(null),
            launchWorktreeThread: (request) =>
              Effect.sync(() => {
                capturedPrompts.push(request.prompt);
                return { threadRef: `thread-${promptJob.id}` };
              }),
            readThreadOutcome: () =>
              Effect.succeed(
                promptJob.kind === "review"
                  ? {
                      headSha: "sha-initial",
                      outcome: "approved",
                      refNumber: 7,
                      summary: "Approved",
                    }
                  : {
                      headSha: "sha-initial",
                      outcome: "pr_opened",
                      refNumber: 7,
                      summary: "Opened PR #7",
                    }
              ),
            verifyIssueIsTrustedOwner: () => Effect.succeed(true),
            verifyPullRequestIsInternal: () => Effect.succeed(true),
          })
        );
        yield* runPullCycle({ orchestratorName: "t3" }).pipe(
          Effect.provide(Layer.mergeAll(promptMock.layer, promptAdapter))
        );
      }
      assert.equal(capturedPrompts.length, 2);
      for (const prompt of capturedPrompts) {
        assert.match(prompt, /active.*zero open issues/u);
        assert.match(prompt, /Hebilicious\/heb-stack/u);
        assert.ok(prompt.includes("t3_thread_organize"));
        assert.ok(prompt.includes('action: "settle"'));
      }
      assert.equal(capturedPrompts[0]?.includes("kazix note add"), true);
      assert.equal(capturedPrompts[0]?.includes("--name"), true);
      assert.equal(capturedPrompts[0]?.includes("--kind"), true);
      assert.equal(capturedPrompts[0]?.includes("--summary"), true);
      assert.equal(capturedPrompts[0]?.includes("--changes"), true);
      assert.equal(capturedPrompts[0]?.includes("kazix check"), true);

      const gatedIssueJob = makeClaimedJob({
        id: "job-gated-external-issue",
        issueTrust: {
          authorAssociation: "NONE",
          authorLogin: "attacker",
          authorTrust: "external",
          executionProfile: "restricted_untrusted",
          gateStatus: "awaiting_owner_approval",
          ownerApproved: false,
        },
        kind: "issue",
        refNumber: 88,
        summary: "[external-issue] Issue #88 (@attacker, NONE): Malicious",
      });
      const mockGated = createMockMcpControlPlane({ job: gatedIssueJob });
      let gatedLaunchCalls = 0;
      const gatedAdapter = Layer.succeed(
        LaptopOrchestratorPort,
        LaptopOrchestratorPort.of({
          findExistingPrByClientRequestId: () => Effect.succeed(null),
          findExistingThreadByClientRequestId: () => Effect.succeed(null),
          launchWorktreeThread: () =>
            Effect.sync(() => {
              gatedLaunchCalls += 1;
              return { threadRef: "forbidden" };
            }),
          readThreadOutcome: () => Effect.die("unexpected read"),
          verifyIssueIsTrustedOwner: () => Effect.succeed(true),
          verifyPullRequestIsInternal: () => Effect.succeed(true),
        })
      );
      const gatedCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(Effect.provide(Layer.mergeAll(mockGated.layer, gatedAdapter)));
      assert.equal(gatedLaunchCalls, 0);
      assert.equal(gatedCycle.action, "blocked_untrusted_issue");
      assert.equal(mockGated.reports[0]?.outcome, "blocked");
      assert.equal(mockGated.reports[0]?.refNumber, 88);

      const unmarkedExternalIssue = makeClaimedJob({
        id: "job-unmarked-external-issue",
        kind: "issue",
        refNumber: 89,
        summary: "Issue #89: Normal looking title",
      });
      const mockUnmarked = createMockMcpControlPlane({
        job: unmarkedExternalIssue,
      });
      let unmarkedLaunchCalls = 0;
      const verifiedIssues: {
        readonly refNumber: number;
        readonly repo: string;
      }[] = [];
      const unmarkedAdapter = Layer.succeed(
        LaptopOrchestratorPort,
        LaptopOrchestratorPort.of({
          findExistingPrByClientRequestId: () => Effect.succeed(null),
          findExistingThreadByClientRequestId: () => Effect.succeed(null),
          launchWorktreeThread: () =>
            Effect.sync(() => {
              unmarkedLaunchCalls += 1;
              return { threadRef: "forbidden" };
            }),
          readThreadOutcome: () => Effect.die("unexpected read"),
          verifyIssueIsTrustedOwner: (repo, refNumber) =>
            Effect.sync(() => {
              verifiedIssues.push({ refNumber, repo });
              return false;
            }),
          verifyPullRequestIsInternal: () => Effect.succeed(true),
        })
      );
      const unmarkedCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(
        Effect.provide(Layer.mergeAll(mockUnmarked.layer, unmarkedAdapter))
      );
      assert.equal(unmarkedLaunchCalls, 0);
      assert.deepEqual(verifiedIssues, [
        { refNumber: 89, repo: "Hebilicious/gommage" },
      ]);
      assert.equal(unmarkedCycle.action, "blocked_untrusted_issue");

      const renovateBatchJob = makeClaimedJob({
        id: "job-renovate-batch",
        idempotencyKey:
          "Hebilicious/gommage:renovate-batch:12@sha-major-12,14@sha-fail-14",
        kind: "renovate",
        refNumber: null,
        renovateBatch: {
          fingerprint: "12@sha-major-12,14@sha-fail-14",
          prs: [
            {
              checksState: "SUCCESS",
              headRefName: "renovate/vite-major",
              headRefOid: "sha-major-12",
              isMajor: true,
              mergeable: "MERGEABLE",
              number: 12,
              reason: "Major Renovate update requires human review.",
              title: "chore(deps): update vite to v8 (major)",
            },
            {
              checksState: "FAILURE",
              headRefName: "renovate/effect-4",
              headRefOid: "sha-fail-14",
              isMajor: false,
              mergeable: "MERGEABLE",
              number: 14,
              reason: 'CI status check rollup is "FAILURE", expected SUCCESS.',
              title: "chore(deps): update effect minor",
            },
          ],
        },
        summary:
          "Resolve 2 blocked Renovate PRs (#12, #14) in one dedicated Renovate session",
      });
      const batchMock = createMockMcpControlPlane({ job: renovateBatchJob });
      const batchPrompts: string[] = [];
      const batchAdapter = Layer.succeed(
        LaptopOrchestratorPort,
        LaptopOrchestratorPort.of({
          findExistingPrByClientRequestId: () => Effect.succeed(null),
          findExistingThreadByClientRequestId: () => Effect.succeed(null),
          launchWorktreeThread: (request) =>
            Effect.sync(() => {
              batchPrompts.push(request.prompt);
              return { threadRef: "thread-renovate-batch" };
            }),
          readThreadOutcome: () =>
            Effect.succeed({
              headSha: "batch-resolved-sha",
              outcome: "pr_opened",
              refNumber: 90,
              summary: "Resolved blocked Renovate PRs #12 and #14",
            }),
          verifyIssueIsTrustedOwner: () => Effect.succeed(true),
          verifyPullRequestIsInternal: () => Effect.succeed(true),
        })
      );
      const batchCycle = yield* runPullCycle({
        orchestratorName: "t3",
      }).pipe(Effect.provide(Layer.mergeAll(batchMock.layer, batchAdapter)));
      assert.equal(batchCycle.action, "dispatched");
      const [batchPrompt] = batchPrompts;
      assert.ok(batchPrompt !== undefined);
      assert.equal(batchPrompt.includes("PR #12"), true);
      assert.equal(batchPrompt.includes("renovate/vite-major"), true);
      assert.equal(batchPrompt.includes("sha-major-12"), true);
      assert.equal(batchPrompt.includes("PR #14"), true);
      assert.equal(batchPrompt.includes("renovate/effect-4"), true);
      assert.equal(batchPrompt.includes("sha-fail-14"), true);
      assert.equal(batchPrompt.includes("ZERO AI attribution"), true);
      assert.equal(
        batchPrompt.includes("full repository verification suite"),
        true
      );

      for (const templateKind of ["skills", "readme", "docs"] as const) {
        const templateJob = makeClaimedJob({
          id: `job-${templateKind}-sync`,
          idempotencyKey: `Hebilicious/gommage:${templateKind}:main:sync`,
          kind: templateKind,
          refNumber: null,
          summary: `Sync ${templateKind} markers`,
        });
        const templateMock = createMockMcpControlPlane({ job: templateJob });
        const templatePrompts: string[] = [];
        const templateAdapter = Layer.succeed(
          LaptopOrchestratorPort,
          LaptopOrchestratorPort.of({
            findExistingPrByClientRequestId: () => Effect.succeed(null),
            findExistingThreadByClientRequestId: () => Effect.succeed(null),
            launchWorktreeThread: (request) =>
              Effect.sync(() => {
                templatePrompts.push(request.prompt);
                return { threadRef: `thread-${templateKind}` };
              }),
            readThreadOutcome: () =>
              Effect.succeed({
                headSha: `template-${templateKind}-sha`,
                outcome: "pr_opened",
                refNumber: 91,
                summary: `Synced ${templateKind}`,
              }),
            verifyIssueIsTrustedOwner: () => Effect.succeed(true),
            verifyPullRequestIsInternal: () => Effect.succeed(true),
          })
        );
        const templateCycle = yield* runPullCycle({
          orchestratorName: "t3",
        }).pipe(
          Effect.provide(Layer.mergeAll(templateMock.layer, templateAdapter))
        );
        assert.equal(templateCycle.action, "dispatched");
        const [templatePrompt] = templatePrompts;
        assert.ok(templatePrompt !== undefined);
        assert.equal(
          templatePrompt.includes(
            "Never add third-party PR review bot configuration files."
          ),
          true
        );
        if (templateKind === "skills") {
          assert.equal(templatePrompt.includes(".agents/skills"), true);
          assert.match(templatePrompt, /moon run app:install-nestor-skill/u);
          assert.match(templatePrompt, /\.agents\/skills\/nestor\/SKILL\.md/u);
          assert.equal(
            templatePrompt.includes("<!-- nestor:agents-core:start -->"),
            true
          );
        } else if (templateKind === "readme") {
          assert.equal(
            templatePrompt.includes("<!-- nestor:badges:start -->"),
            true
          );
          assert.equal(
            templatePrompt.includes("hand-written prose outside those markers"),
            true
          );
        } else {
          assert.equal(templatePrompt.includes("@vaporpress/acidcat"), true);
          assert.equal(templatePrompt.includes("@vaporpress/cloudflare"), true);
          assert.equal(
            templatePrompt.includes("VaporPress documentation site build"),
            true
          );
        }
      }
    })
);

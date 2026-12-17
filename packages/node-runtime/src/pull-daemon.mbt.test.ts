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
  JobsClaimInput,
  JobsReportInput,
  MetricsOverviewOutput,
} from "@nestor/acidcat/nestor";
import { setupEffect } from "@xstate/effect";
import { assertTestCoverage } from "@xstate/test/paths";
import { Deferred, Effect, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";

import { activeProject } from "../../../features/support/project-inventory.ts";
import {
  createEffectSut,
  runTestPaths,
  testEffect,
} from "../../../features/support/vitest-adapter.ts";
import {
  LaptopOrchestratorPort,
  QuotaLimitErrorSchema,
} from "./orchestrator-adapter.ts";
import {
  decodePullDaemonState,
  pullDaemonMachine,
} from "./pull-daemon.machine.ts";
import type { PullDaemonState } from "./pull-daemon.machine.ts";
import { runPullDaemon } from "./pull-daemon.ts";
import type {
  PullDaemonResult,
  PullDaemonTelemetryEvent,
} from "./pull-daemon.ts";

const POLL_INTERVAL_MS = 30_000;
const BASE_BACKOFF_MS = 5000;
const MAX_BACKOFF_MS = 20_000;
const DRAIN_DELAY_MS = 1000;

function unusedMethod() {
  return Effect.fail(
    NestorStorageErrorSchema.make({ reason: "Unused in pull-daemon MBT." })
  );
}

function makeClaimedJob(provider: string, jobSeq: number): ClaimedJob {
  return {
    assignedModel: {
      family: provider === "claudeAgent" ? "anthropic" : "google",
      model: provider === "claudeAgent" ? "claude-opus-5-5" : "gemini-4-neon",
      options: {},
      provider,
    },
    attempts: 1,
    claimToken: `claim-tok-${String(jobSeq)}`,
    claimedUntil: "2026-12-09T01:00:00Z",
    clientRequestId: `nestor:gommage:issue:${String(jobSeq)}:r1`,
    headSha: `sha-${String(jobSeq)}`,
    id: `job-mbt-${String(jobSeq)}`,
    idempotencyKey: `Hebilicious/gommage:issue:${String(jobSeq)}:sha-${String(jobSeq)}`,
    implFamily: provider === "claudeAgent" ? "anthropic" : "google",
    issueTrust: {
      authorAssociation: "OWNER",
      authorLogin: "Hebilicious",
      authorTrust: "owner",
      executionProfile: "unrestricted",
      gateStatus: "trusted_owner",
      ownerApproved: true,
    },
    kind: "issue",
    refNumber: jobSeq,
    repo: "Hebilicious/gommage",
    reviewFamily: "openai",
    reviewModel: {
      family: "openai",
      model: "gpt-6.3-astra",
      options: { reasoningEffort: "low" },
      provider: "codex",
    },
    round: 1,
    summary: `MBT job #${String(jobSeq)}`,
  };
}

type CycleDirective =
  | { readonly kind: "idle" }
  | { readonly kind: "dispatched" }
  | {
      readonly kind: "quota_limit";
      readonly hasFollowUpJob: boolean;
      readonly provider: string;
    }
  | { readonly kind: "failed"; readonly errorMessage: string };

interface ObservedDaemonState {
  readonly completedCycles: number;
  readonly consecutiveFailures: number;
  readonly exhaustedProviders: readonly string[];
  readonly lastError: string | null;
  readonly nextDelayMs: number;
  readonly state: PullDaemonState;
}

interface DaemonHarnessOptions {
  readonly maxCycles: number | null;
}

const createPullDaemonHarness = Effect.fn("createPullDaemonHarness")(function* (
  options: DaemonHarnessOptions
) {
  let jobSeq = 0;
  let state: PullDaemonState = "polling";
  let completedCycles = 0;
  let consecutiveFailures = 0;
  let exhaustedProviders: readonly string[] = [];
  let lastError: string | null = null;
  let nextDelayMs = 0;
  let lastClaimExhaustedProviders: readonly string[] | null = null;
  let pendingQuotaError: { readonly provider: string } | null = null;
  let pendingFollowUpJob = false;
  interface CycleGates {
    readonly directive: Deferred.Deferred<CycleDirective>;
    readonly pollReady: Deferred.Deferred<boolean>;
    readonly telemetry: Deferred.Deferred<PullDaemonTelemetryEvent>;
  }

  const makeCycleGates = () =>
    Effect.gen(function* (): Effect.fn.Return<CycleGates> {
      return {
        directive: yield* Deferred.make<CycleDirective>(),
        pollReady: yield* Deferred.make<boolean>(),
        telemetry: yield* Deferred.make<PullDaemonTelemetryEvent>(),
      };
    });

  let gates = yield* makeCycleGates();

  const controlPlaneLayer = Layer.succeed(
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
        Effect.succeed({ items: [activeProject] }),
      inventorySync: unusedMethod,
      jobsApprove: unusedMethod,
      jobsClaim: (input: JobsClaimInput) =>
        Effect.gen(function* () {
          lastClaimExhaustedProviders = [...(input.exhaustedProviders ?? [])];
          yield* Deferred.succeed(gates.pollReady, true);
          const directive = yield* Deferred.await(gates.directive);
          if (directive.kind === "failed") {
            return yield* Effect.fail(
              NestorStorageErrorSchema.make({ reason: directive.errorMessage })
            );
          }
          if (directive.kind === "idle") {
            pendingQuotaError = null;
            pendingFollowUpJob = false;
            return { job: null };
          }
          jobSeq += 1;
          if (directive.kind === "quota_limit") {
            pendingQuotaError = { provider: directive.provider };
            pendingFollowUpJob = directive.hasFollowUpJob;
            return { job: makeClaimedJob(directive.provider, jobSeq) };
          }
          pendingQuotaError = null;
          pendingFollowUpJob = false;
          return { job: makeClaimedJob("claudeAgent", jobSeq) };
        }),
      jobsReport: (input: JobsReportInput) =>
        Effect.sync(() => ({
          id: input.id,
          nextJobId:
            input.outcome === "quota_limit" && pendingFollowUpJob
              ? `${input.id}-followup`
              : null,
          round: 1,
          status: input.outcome === "quota_limit" ? "queued" : "done",
        })),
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

  const orchestratorLayer = Layer.succeed(
    LaptopOrchestratorPort,
    LaptopOrchestratorPort.of({
      findExistingPrByClientRequestId: () => Effect.succeed(null),
      findExistingThreadByClientRequestId: () => Effect.succeed(null),
      launchWorktreeThread: () =>
        pendingQuotaError === null
          ? Effect.succeed({ threadRef: `thread://mbt-${String(jobSeq)}` })
          : Effect.fail(
              QuotaLimitErrorSchema.make({
                message: "Quota exhausted",
                provider: pendingQuotaError.provider,
              })
            ),
      readThreadOutcome: () =>
        Effect.succeed({
          headSha: null,
          outcome: "done",
          refNumber: null,
          summary: "Done",
        }),
      verifyIssueIsTrustedOwner: () => Effect.succeed(true),
      verifyPullRequestIsInternal: () => Effect.succeed(true),
    })
  );

  let daemonFiber: Fiber.Fiber<PullDaemonResult> | null = null;

  daemonFiber = yield* Effect.acquireRelease(
    runPullDaemon({
      baseBackoffMs: BASE_BACKOFF_MS,
      drainDelayMs: DRAIN_DELAY_MS,
      fixedPollIntervalMs: POLL_INTERVAL_MS,
      maxBackoffMs: MAX_BACKOFF_MS,
      maxCycles: options.maxCycles,
      onEvent: (event) =>
        Deferred.succeed(gates.telemetry, event).pipe(Effect.asVoid),
      orchestratorName: "t3",
    }).pipe(
      Effect.provide(Layer.mergeAll(controlPlaneLayer, orchestratorLayer)),
      Effect.orDie,
      Effect.forkDetach
    ),
    (fiber) => Fiber.interrupt(fiber)
  );
  yield* Deferred.await(gates.pollReady);
  assert.deepEqual(lastClaimExhaustedProviders, []);

  const applyCycle = (directive: CycleDirective) =>
    Effect.gen(function* () {
      if (state !== "polling") {
        return;
      }
      yield* Deferred.succeed(gates.directive, directive);
      const event = yield* Deferred.await(gates.telemetry);
      completedCycles = event.cycle;
      ({ nextDelayMs, state } = event);
      if (event.type === "tick") {
        consecutiveFailures = 0;
        exhaustedProviders = [...event.exhaustedProviders];
        lastError = null;
      } else {
        ({ consecutiveFailures } = event);
        lastError = event.errorMessage;
      }
      if (state === "stopped" && daemonFiber !== null) {
        yield* Fiber.await(daemonFiber);
        daemonFiber = null;
      } else {
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;
      }
    });

  const timerElapsed = () =>
    Effect.gen(function* () {
      if (state !== "waiting" && state !== "backing_off") {
        yield* TestClock.adjust(1);
        return;
      }
      const sleepDuration = nextDelayMs;
      gates = yield* makeCycleGates();
      yield* TestClock.adjust(sleepDuration);
      yield* Deferred.await(gates.pollReady);
      assert.deepEqual(lastClaimExhaustedProviders, exhaustedProviders);
      state = "polling";
      nextDelayMs = 0;
    });

  const stop = () =>
    Effect.gen(function* () {
      if (state === "stopped") {
        return;
      }
      if (daemonFiber !== null) {
        yield* Fiber.interrupt(daemonFiber);
        daemonFiber = null;
      }
      state = "stopped";
      nextDelayMs = 0;
    });

  const read = (): Effect.Effect<ObservedDaemonState> =>
    Effect.sync(() => ({
      completedCycles,
      consecutiveFailures,
      exhaustedProviders,
      lastError,
      nextDelayMs,
      state,
    }));

  return {
    applyCycle,
    read,
    stop,
    timerElapsed,
  };
});

function createPullDaemonSut(options: DaemonHarnessOptions) {
  return createEffectSut(pullDaemonMachine, {
    create: () =>
      Effect.gen(function* () {
        const harness = yield* createPullDaemonHarness(options);
        return {
          read: () => harness.read(),
          send: (event) => {
            switch (event.type) {
              case "CYCLE_FAILED": {
                return harness.applyCycle({
                  errorMessage: event.errorMessage,
                  kind: "failed",
                });
              }
              case "CYCLE_SUCCEEDED": {
                if (event.action === "idle") {
                  return harness.applyCycle({ kind: "idle" });
                }
                if (event.action === "quota_limit") {
                  return harness.applyCycle({
                    hasFollowUpJob: event.hasFollowUpJob,
                    kind: "quota_limit",
                    provider: event.exhaustedProvider ?? "claudeAgent",
                  });
                }
                return harness.applyCycle({ kind: "dispatched" });
              }
              case "STOP": {
                return harness.stop();
              }
              case "TIMER_ELAPSED": {
                return harness.timerElapsed();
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
    layer: () => TestClock.layer(),
    projectModel: (snapshot): ObservedDaemonState => ({
      completedCycles: snapshot.context.completedCycles,
      consecutiveFailures: snapshot.context.consecutiveFailures,
      exhaustedProviders: snapshot.context.exhaustedProviders,
      lastError: snapshot.context.lastError,
      nextDelayMs: snapshot.context.nextDelayMs,
      state: decodePullDaemonState(snapshot.value),
    }),
  });
}

const DAEMON_INPUT = {
  baseBackoffMs: BASE_BACKOFF_MS,
  drainDelayMs: DRAIN_DELAY_MS,
  initialPollIntervalMs: POLL_INTERVAL_MS,
  maxBackoffMs: MAX_BACKOFF_MS,
  maxCycles: null,
};

testEffect(
  "pullDaemonMachine matches live runPullDaemon fiber across drain bursts, quota failover, exponential backoff, and stop from every state",
  () =>
    Effect.gen(function* () {
      const { coverage } = yield* runTestPaths(pullDaemonMachine, {
        cover: {
          requirements: {
            "exponential backoff caps then recovers on success": [
              ({ event, snapshot }) =>
                event.type === "CYCLE_FAILED" &&
                snapshot.context.nextDelayMs === BASE_BACKOFF_MS,
              ({ event }) => event.type === "TIMER_ELAPSED",
              ({ event, snapshot }) =>
                event.type === "CYCLE_FAILED" &&
                snapshot.context.nextDelayMs === BASE_BACKOFF_MS * 2,
              ({ event }) => event.type === "TIMER_ELAPSED",
              ({ event, snapshot }) =>
                event.type === "CYCLE_FAILED" &&
                snapshot.context.nextDelayMs === MAX_BACKOFF_MS,
              ({ event }) => event.type === "TIMER_ELAPSED",
              ({ event, snapshot }) =>
                event.type === "CYCLE_FAILED" &&
                snapshot.context.nextDelayMs === MAX_BACKOFF_MS,
              ({ event }) => event.type === "TIMER_ELAPSED",
              ({ event, snapshot }) =>
                event.type === "CYCLE_SUCCEEDED" &&
                event.action === "dispatched" &&
                snapshot.context.consecutiveFailures === 0 &&
                snapshot.context.lastError === null,
            ],
            "quota failover propagates exhausted providers then idle clears them":
              [
                ({ event, snapshot }) =>
                  event.type === "CYCLE_SUCCEEDED" &&
                  event.action === "quota_limit" &&
                  event.exhaustedProvider === "claudeAgent" &&
                  snapshot.context.nextDelayMs === DRAIN_DELAY_MS,
                ({ event }) => event.type === "TIMER_ELAPSED",
                ({ event, snapshot }) =>
                  event.type === "CYCLE_SUCCEEDED" &&
                  event.action === "quota_limit" &&
                  event.exhaustedProvider === "antigravity" &&
                  snapshot.context.exhaustedProviders.length === 2 &&
                  snapshot.context.nextDelayMs === POLL_INTERVAL_MS,
                ({ event }) => event.type === "TIMER_ELAPSED",
                ({ event, snapshot }) =>
                  event.type === "CYCLE_SUCCEEDED" &&
                  event.action === "idle" &&
                  snapshot.context.exhaustedProviders.length === 0,
              ],
            "stop while backing_off": ({ event, snapshots }) =>
              event.type === "STOP" && snapshots[0]?.value === "backing_off",
            "stop while polling": ({ event, snapshots }) =>
              event.type === "STOP" && snapshots[0]?.value === "polling",
            "stop while waiting": ({ event, snapshots }) =>
              event.type === "STOP" && snapshots[0]?.value === "waiting",
          },
        },
        events: {
          CYCLE_FAILED: () => ({
            errorMessage: "transient rpc outage",
            pollIntervalMs: POLL_INTERVAL_MS,
          }),
          CYCLE_SUCCEEDED: [
            {
              case: "idle",
              generate: () => ({
                action: "idle" as const,
                exhaustedProvider: null,
                hasFollowUpJob: false,
                pollIntervalMs: POLL_INTERVAL_MS,
              }),
            },
            {
              case: "dispatched",
              generate: () => ({
                action: "dispatched" as const,
                exhaustedProvider: null,
                hasFollowUpJob: false,
                pollIntervalMs: POLL_INTERVAL_MS,
              }),
            },
            {
              case: "quota_claude_followup",
              generate: () => ({
                action: "quota_limit" as const,
                exhaustedProvider: "claudeAgent",
                hasFollowUpJob: true,
                pollIntervalMs: POLL_INTERVAL_MS,
              }),
            },
            {
              case: "quota_antigravity_no_followup",
              generate: () => ({
                action: "quota_limit" as const,
                exhaustedProvider: "antigravity",
                hasFollowUpJob: false,
                pollIntervalMs: POLL_INTERVAL_MS,
              }),
            },
          ],
          STOP: () => ({}),
          TIMER_ELAPSED: () => ({}),
        },
        input: DAEMON_INPUT,
        invariant: ({ snapshot }) => {
          if (snapshot.value === "polling" || snapshot.value === "stopped") {
            assert.equal(snapshot.context.nextDelayMs, 0);
          } else {
            assert.ok(snapshot.context.nextDelayMs > 0);
          }
          if (snapshot.value === "backing_off") {
            assert.ok(snapshot.context.consecutiveFailures >= 1);
            const expectedBackoff = Math.min(
              BASE_BACKOFF_MS * 2 ** (snapshot.context.consecutiveFailures - 1),
              MAX_BACKOFF_MS
            );
            assert.equal(snapshot.context.nextDelayMs, expectedBackoff);
            assert.ok(snapshot.context.lastError !== null);
          }
          if (snapshot.value === "waiting") {
            assert.equal(snapshot.context.consecutiveFailures, 0);
            assert.equal(snapshot.context.lastError, null);
          }
        },
        samples: 1,
        stopWhen: (snapshot) => snapshot.context.completedCycles >= 6,
        sut: createPullDaemonSut({ maxCycles: null }),
      });

      assertTestCoverage(coverage, {
        requirements: 1,
        stateNodes: 1,
        sutComparisons: 1,
        transitions: 1,
      });
    })
);

testEffect(
  "live runPullDaemon enforces maxCycles cap and rejects unhandled events via checkUnhandled",
  () =>
    Effect.gen(function* () {
      const { coverage } = yield* runTestPaths(pullDaemonMachine, {
        cases: {
          CYCLE_FAILED: [
            {
              errorMessage: "rpc timeout",
              pollIntervalMs: POLL_INTERVAL_MS,
            },
          ],
          CYCLE_SUCCEEDED: [
            {
              action: "idle" as const,
              exhaustedProvider: null,
              hasFollowUpJob: false,
              pollIntervalMs: POLL_INTERVAL_MS,
            },
            {
              action: "quota_limit" as const,
              exhaustedProvider: "claudeAgent",
              hasFollowUpJob: true,
              pollIntervalMs: POLL_INTERVAL_MS,
            },
          ],
          STOP: [{}],
          TIMER_ELAPSED: [{}],
        },
        checkUnhandled: {
          CYCLE_FAILED: true,
          CYCLE_SUCCEEDED: true,
          TIMER_ELAPSED: true,
        },
        input: {
          ...DAEMON_INPUT,
          maxCycles: 2,
        },
        sut: createPullDaemonSut({ maxCycles: 2 }),
      });

      assertTestCoverage(coverage, {
        stateNodes: 1,
        sutComparisons: 1,
        transitions: 1,
      });
    })
);

const StopResumeContextSchema = Schema.Struct({
  consecutiveFailures: Schema.Int,
  exhaustedCount: Schema.Int,
  restarts: Schema.Int,
});

const daemonStopResumeModel = setupEffect({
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

testEffect(
  "stopping runPullDaemon from any state and resuming starts a clean polling lifecycle",
  () =>
    Effect.gen(function* () {
      const stopResumeSut = createEffectSut(daemonStopResumeModel, {
        create: () =>
          Effect.gen(function* () {
            let harness = yield* createPullDaemonHarness({ maxCycles: null });
            let restarts = 0;

            return {
              read: () =>
                Effect.map(harness.read(), (observed) => ({
                  consecutiveFailures:
                    observed.state === "stopped"
                      ? null
                      : observed.consecutiveFailures,
                  exhaustedCount:
                    observed.state === "stopped"
                      ? null
                      : observed.exhaustedProviders.length,
                  restarts,
                  state: observed.state,
                })),
              send: (event) => {
                switch (event.type) {
                  case "FAIL_CYCLE": {
                    return harness.applyCycle({
                      errorMessage: "outage",
                      kind: "failed",
                    });
                  }
                  case "QUOTA_CYCLE": {
                    return harness.applyCycle({
                      hasFollowUpJob: true,
                      kind: "quota_limit",
                      provider: "claudeAgent",
                    });
                  }
                  case "RESUME": {
                    return Effect.gen(function* () {
                      yield* harness.stop();
                      restarts += 1;
                      harness = yield* createPullDaemonHarness({
                        maxCycles: null,
                      });
                    });
                  }
                  case "STOP": {
                    return harness.stop();
                  }
                  case "SUCCEED_IDLE": {
                    return harness.applyCycle({ kind: "idle" });
                  }
                  case "TIMER_ELAPSED": {
                    return harness.timerElapsed();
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
        layer: () => TestClock.layer(),
        projectModel: (snapshot) => ({
          consecutiveFailures:
            snapshot.value === "stopped"
              ? null
              : snapshot.context.consecutiveFailures,
          exhaustedCount:
            snapshot.value === "stopped"
              ? null
              : snapshot.context.exhaustedCount,
          restarts: snapshot.context.restarts,
          state: decodePullDaemonState(snapshot.value),
        }),
      });

      const { coverage } = yield* runTestPaths(daemonStopResumeModel, {
        cover: {
          requirements: {
            "stop during backoff then resume clean": [
              ({ event }) => event.type === "FAIL_CYCLE",
              ({ event }) => event.type === "STOP",
              ({ event }) => event.type === "RESUME",
              ({ event }) => event.type === "SUCCEED_IDLE",
            ],
            "stop during quota wait then resume clean": [
              ({ event }) => event.type === "QUOTA_CYCLE",
              ({ event }) => event.type === "STOP",
              ({ event }) => event.type === "RESUME",
              ({ event }) => event.type === "SUCCEED_IDLE",
            ],
          },
        },
        input: {},
        stopWhen: (snapshot) => snapshot.context.consecutiveFailures >= 2,
        sut: stopResumeSut,
      });

      assertTestCoverage(coverage, {
        requirements: 1,
        sutComparisons: 1,
      });
    })
);

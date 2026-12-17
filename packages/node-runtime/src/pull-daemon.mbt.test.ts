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
import { Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect";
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
const MAX_SLEEP_OBSERVE_TURNS = 256;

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

interface CycleGates {
  readonly directive: Deferred.Deferred<CycleDirective>;
  readonly pollReady: Deferred.Deferred<boolean>;
  readonly telemetry: Deferred.Deferred<PullDaemonTelemetryEvent>;
}

const makeCycleGates = (): Effect.Effect<CycleGates> =>
  Effect.gen(function* () {
    return {
      directive: yield* Deferred.make<CycleDirective>(),
      pollReady: yield* Deferred.make<boolean>(),
      telemetry: yield* Deferred.make<PullDaemonTelemetryEvent>(),
    };
  });

const readClockState = () =>
  TestClock.testClockWith((clock) => Effect.sync(() => clock.stateUnsafe()));

const waitForScheduledSleep = (expectedDelayMs: number) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < MAX_SLEEP_OBSERVE_TURNS; turn += 1) {
      const clockState = yield* readClockState();
      const [firstSleep] = clockState.sleeps;
      if (firstSleep !== undefined) {
        assert.equal(firstSleep[0] - clockState.timestamp, expectedDelayMs);
        return;
      }
      yield* Effect.yieldNow;
    }
    assert.fail(
      `Expected runPullDaemon to register a ${String(expectedDelayMs)}ms sleep on TestClock`
    );
  });

interface ClaimRecord {
  readonly daemonId: number;
  readonly exhaustedProviders: readonly string[];
}

const createPullDaemonHarness = Effect.fn("createPullDaemonHarness")(function* (
  options: DaemonHarnessOptions
) {
  let jobSeq = 0;
  let activeDaemonId = 0;
  let pendingQuotaError: { readonly provider: string } | null = null;
  let pendingFollowUpJob = false;
  let pendingClaimActive = false;
  let gates = yield* makeCycleGates();
  let lastTelemetry: PullDaemonTelemetryEvent | null = null;
  let lastObservedExhausted: readonly string[] = [];
  let lastObservedFailures = 0;
  let lastObservedError: string | null = null;
  let lastObservedCycles = 0;
  const claimLog: ClaimRecord[] = [];
  let telemetryCount = 0;
  let daemonFiber: Fiber.Fiber<PullDaemonResult> | null = null;

  const makeDaemonLayers = (daemonId: number) => {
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
            const exhausted = [...(input.exhaustedProviders ?? [])];
            claimLog.push({ daemonId, exhaustedProviders: exhausted });
            pendingClaimActive = true;
            const currentGates = gates;
            yield* Deferred.succeed(currentGates.pollReady, true);
            const directive = yield* Deferred.await(currentGates.directive);
            pendingClaimActive = false;
            if (directive.kind === "failed") {
              return yield* Effect.fail(
                NestorStorageErrorSchema.make({
                  reason: directive.errorMessage,
                })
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

    return Layer.mergeAll(controlPlaneLayer, orchestratorLayer);
  };

  const launchDaemon = () =>
    Effect.gen(function* () {
      activeDaemonId += 1;
      const daemonId = activeDaemonId;
      lastTelemetry = null;
      lastObservedExhausted = [];
      lastObservedFailures = 0;
      lastObservedError = null;
      lastObservedCycles = 0;
      pendingClaimActive = false;
      gates = yield* makeCycleGates();
      daemonFiber = yield* Effect.acquireRelease(
        runPullDaemon({
          baseBackoffMs: BASE_BACKOFF_MS,
          drainDelayMs: DRAIN_DELAY_MS,
          fixedPollIntervalMs: POLL_INTERVAL_MS,
          maxBackoffMs: MAX_BACKOFF_MS,
          maxCycles: options.maxCycles,
          onEvent: (event) =>
            Effect.gen(function* () {
              telemetryCount += 1;
              yield* Deferred.succeed(gates.telemetry, event);
            }),
          orchestratorName: "t3",
        }).pipe(
          Effect.provide(makeDaemonLayers(daemonId)),
          Effect.orDie,
          Effect.forkDetach
        ),
        (fiber) => Fiber.interrupt(fiber)
      );
      yield* Deferred.await(gates.pollReady);
      const latestClaim = claimLog.at(-1);
      assert.ok(latestClaim !== undefined);
      assert.equal(latestClaim.daemonId, daemonId);
      assert.deepEqual(latestClaim.exhaustedProviders, []);
    });

  yield* launchDaemon();

  const observeRuntimeState = (): Effect.Effect<ObservedDaemonState> =>
    Effect.gen(function* () {
      const clockState = yield* readClockState();
      const [pendingSleep] = clockState.sleeps;
      const fiberDone =
        daemonFiber === null || daemonFiber.pollUnsafe() !== undefined;
      if (fiberDone) {
        return {
          completedCycles: lastObservedCycles,
          consecutiveFailures: lastObservedFailures,
          exhaustedProviders: lastObservedExhausted,
          lastError: lastObservedError,
          nextDelayMs: 0,
          state: "stopped",
        };
      }
      if (pendingClaimActive) {
        return {
          completedCycles: lastObservedCycles,
          consecutiveFailures: lastObservedFailures,
          exhaustedProviders: lastObservedExhausted,
          lastError: lastObservedError,
          nextDelayMs: 0,
          state: "polling",
        };
      }
      const scheduledDelayMs =
        pendingSleep === undefined ? 0 : pendingSleep[0] - clockState.timestamp;
      assert.ok(
        lastTelemetry !== null,
        "Daemon is sleeping without emitting telemetry"
      );
      return {
        completedCycles: lastObservedCycles,
        consecutiveFailures: lastObservedFailures,
        exhaustedProviders: lastObservedExhausted,
        lastError: lastObservedError,
        nextDelayMs: scheduledDelayMs,
        state: lastTelemetry.state,
      };
    });

  const applyCycle = (directive: CycleDirective) =>
    Effect.gen(function* () {
      if (!pendingClaimActive) {
        const claimsBefore = claimLog.length;
        const telemetryBefore = telemetryCount;
        const clockState = yield* readClockState();
        const [pendingSleep] = clockState.sleeps;
        if (pendingSleep !== undefined) {
          assert.ok(pendingSleep[0] > clockState.timestamp);
        }
        yield* Effect.yieldNow;
        assert.equal(claimLog.length, claimsBefore);
        assert.equal(telemetryCount, telemetryBefore);
        return;
      }
      yield* Deferred.succeed(gates.directive, directive);
      const event = yield* Deferred.await(gates.telemetry);
      lastTelemetry = event;
      lastObservedCycles = event.cycle;
      if (event.type === "tick") {
        lastObservedFailures = 0;
        lastObservedExhausted = [...event.exhaustedProviders];
        lastObservedError = null;
      } else {
        lastObservedFailures = event.consecutiveFailures;
        lastObservedError = event.errorMessage;
      }
      if (event.state === "stopped") {
        if (daemonFiber !== null) {
          const exit = yield* Fiber.await(daemonFiber);
          assert.equal(Exit.isSuccess(exit), true);
          daemonFiber = null;
        }
        return;
      }
      yield* waitForScheduledSleep(event.nextDelayMs);
    });

  const timerElapsed = () =>
    Effect.gen(function* () {
      const clockState = yield* readClockState();
      const [pendingSleep] = clockState.sleeps;
      if (pendingSleep === undefined) {
        const claimsBefore = claimLog.length;
        const telemetryBefore = telemetryCount;
        yield* TestClock.adjust(POLL_INTERVAL_MS);
        assert.equal(claimLog.length, claimsBefore);
        assert.equal(telemetryCount, telemetryBefore);
        return;
      }
      const remaining = pendingSleep[0] - clockState.timestamp;
      const claimsBefore = claimLog.length;
      if (remaining > 1) {
        yield* TestClock.adjust(remaining - 1);
        assert.equal(
          claimLog.length,
          claimsBefore,
          "Daemon woke up before scheduled delay elapsed"
        );
      }
      gates = yield* makeCycleGates();
      yield* TestClock.adjust(Math.min(1, remaining));
      yield* Deferred.await(gates.pollReady);
      const latestClaim = claimLog.at(-1);
      assert.ok(latestClaim !== undefined);
      assert.equal(latestClaim.daemonId, activeDaemonId);
      assert.deepEqual(latestClaim.exhaustedProviders, lastObservedExhausted);
    });

  const stop = () =>
    Effect.gen(function* () {
      if (daemonFiber !== null) {
        const fiber = daemonFiber;
        daemonFiber = null;
        yield* Fiber.interrupt(fiber);
        const exit = yield* Fiber.await(fiber);
        assert.equal(Exit.isFailure(exit), true);
        pendingClaimActive = false;
      }
      const claimsAfterStop = claimLog.length;
      yield* TestClock.adjust(POLL_INTERVAL_MS * 2);
      assert.equal(
        claimLog.length,
        claimsAfterStop,
        "Stopped daemon continued polling after interruption"
      );
    });

  const resume = () =>
    Effect.gen(function* () {
      const previousDaemonId = activeDaemonId;
      const previousClaims = claimLog.filter(
        (entry) => entry.daemonId === previousDaemonId
      ).length;
      yield* launchDaemon();
      const previousClaimsAfterRestart = claimLog.filter(
        (entry) => entry.daemonId === previousDaemonId
      ).length;
      assert.equal(previousClaimsAfterRestart, previousClaims);
      const replacementClaims = claimLog.filter(
        (entry) => entry.daemonId === activeDaemonId
      ).length;
      assert.equal(replacementClaims, 1);
    });

  return {
    applyCycle,
    read: observeRuntimeState,
    resume,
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
  "stopping runPullDaemon halts polling on the shared control plane and resuming starts a clean replacement daemon",
  () =>
    Effect.gen(function* () {
      const stopResumeSut = createEffectSut(daemonStopResumeModel, {
        create: () =>
          Effect.gen(function* () {
            const harness = yield* createPullDaemonHarness({ maxCycles: null });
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
                      restarts += 1;
                      yield* harness.resume();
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

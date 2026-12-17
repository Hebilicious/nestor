import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { setupEffect } from "@xstate/effect";
import { assertTestCoverage } from "@xstate/test/paths";
import { Effect, Layer, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import {
  createEffectSut,
  runTestPaths,
  testEffect,
} from "../../../features/support/vitest-adapter.ts";
import type { JobOutcome, JobStatus } from "./contracts.ts";
import {
  JobStatusSchema,
  NestorInvariantErrorSchema,
  NestorValidationErrorSchema,
} from "./contracts.ts";
import { jobLeaseMachine } from "./job-lease.machine.ts";
import {
  DEFAULT_LEASE_DURATION_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_ROUNDS,
  approveExternalIssueJob,
  claimNextJob,
  deterministicTokenGeneratorLayer,
  noopAlarmSchedulerLayer,
  reportJobOutcome,
  runScheduledLeaseReaper,
} from "./queue.ts";
import { NestorStore, durableObjectStoreLayer } from "./store.ts";
import type { DurableObjectSqlStorage } from "./store.ts";

const JOB_ID = "job-mbt";
const INITIAL_TIME_MS = Date.parse("2026-12-08T00:00:00.000Z");
const INITIAL_ISO = "2026-12-08T00:00:00.000Z";

const PageSizeRowSchema = Schema.Struct({ size: Schema.Number });
// BOUNDARY: Decode SQLite page-size pragma row in the DO storage test adapter.
const decodePageSize = Schema.decodeUnknownSync(PageSizeRowSchema);
// BOUNDARY: Validate machine snapshot state value against JobStatus schema.
const decodeJobStatus = Schema.decodeUnknownSync(JobStatusSchema);

function createDurableObjectStorageAdapter(
  db: DatabaseSync
): DurableObjectSqlStorage {
  return {
    sql: {
      get databaseSize(): number {
        const [row] = db
          .prepare(
            "SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()"
          )
          .all();
        return row === undefined ? 0 : decodePageSize(row).size;
      },
      exec(query: string, ...bindings: readonly (string | number | null)[]) {
        if (bindings.length === 0) {
          const upper = query.trimStart().toUpperCase();
          if (upper.startsWith("SELECT") || upper.includes("RETURNING")) {
            const rows = db.prepare(query).all();
            return { toArray: () => rows };
          }
          db.exec(query);
          return { toArray: () => [] };
        }
        const rows = db.prepare(query).all(...bindings);
        return { toArray: () => rows };
      },
    },
    transactionSync<T>(closure: () => T): T {
      db.exec("BEGIN IMMEDIATE");
      let committed = false;
      try {
        const value = closure();
        db.exec("COMMIT");
        committed = true;
        return value;
      } finally {
        if (!committed) {
          db.exec("ROLLBACK");
        }
      }
    },
  };
}

interface ObservedLedgerState {
  readonly attempts: number;
  readonly hasClaimToken: boolean;
  readonly hasDistinctFamilies: boolean;
  readonly round: number;
  readonly status: JobStatus;
}

interface QueueSessionOptions {
  readonly externalUnapproved?: boolean;
  readonly initialStatus: JobStatus;
}

function makeQueueHarnessLayer() {
  const dbLayer = Layer.unwrap(
    Effect.acquireRelease(
      Effect.sync(() => new DatabaseSync(":memory:")),
      (db) =>
        Effect.sync(() => {
          db.close();
        })
    ).pipe(
      Effect.map((db) =>
        durableObjectStoreLayer(createDurableObjectStorageAdapter(db))
      )
    )
  );
  return Layer.mergeAll(
    dbLayer,
    TestClock.layer(),
    deterministicTokenGeneratorLayer("mbt"),
    noopAlarmSchedulerLayer
  );
}

const readLedgerJob = (): Effect.Effect<
  ObservedLedgerState,
  never,
  NestorStore
> =>
  Effect.gen(function* () {
    const currentStore = yield* NestorStore;
    const row = yield* currentStore
      .withSyncTx((tx) => tx.getLedgerJob(JOB_ID))
      .pipe(Effect.orDie);
    assert.ok(row !== null, "Expected job row to exist in SQLite store");
    return {
      attempts: row.attempts,
      hasClaimToken: row.claimToken !== null,
      hasDistinctFamilies:
        row.implFamily === null || row.reviewFamily === null
          ? true
          : row.implFamily !== row.reviewFamily,
      round: row.round,
      status: row.status,
    };
  });

const approveLedgerJob = () =>
  Effect.gen(function* () {
    const result = yield* Effect.result(
      approveExternalIssueJob({ id: JOB_ID })
    );
    if (Result.isFailure(result)) {
      const validRejection =
        Schema.is(NestorValidationErrorSchema)(result.failure) ||
        Schema.is(NestorInvariantErrorSchema)(result.failure);
      assert.equal(validRejection, true);
    }
  });

const createQueueHarness = Effect.fn("createQueueHarness")(function* (
  options: QueueSessionOptions
) {
  let activeClaimToken: string | null = null;
  let lastRetiredClaimToken: string | null = null;
  let lastImplFamily: string | null = null;
  const seenClaimTokens = new Set<string>();

  yield* TestClock.setTime(INITIAL_TIME_MS);
  const store = yield* NestorStore;
  yield* store.withSyncTx((tx) => {
    tx.enqueueLedgerJob({
      attempts: 0,
      claimToken: null,
      claimedUntil: null,
      classifierJson:
        options.externalUnapproved === true
          ? {
              authorAssociation: "NONE",
              authorLogin: "contributor",
              authorTrust: "external",
              executionProfile: "restricted_untrusted",
              gateStatus: "awaiting_owner_approval",
              ownerApproved: false,
            }
          : null,
      createdAt: INITIAL_ISO,
      digestSeenAt: null,
      headSha: "sha-mbt-initial",
      id: JOB_ID,
      idempotencyKey: "Hebilicious/gommage:issue:42:sha-mbt-initial",
      implFamily: null,
      implModel: null,
      kind: "issue",
      orchestrator: null,
      orchestratorRef: null,
      refNumber: 42,
      repo: "Hebilicious/gommage",
      reviewFamily: null,
      reviewModel: null,
      round: 1,
      shadowDecision: null,
      status: options.initialStatus,
      summary: "Model-based lease test job",
      updatedAt: INITIAL_ISO,
    });
  });

  const claim = () =>
    Effect.gen(function* () {
      const claimed = yield* claimNextJob({
        jobId: JOB_ID,
        orchestrator: "t3",
      }).pipe(Effect.orDie);
      if (claimed.job !== null) {
        assert.equal(
          seenClaimTokens.has(claimed.job.claimToken),
          false,
          `Reclaimed job reused claimToken ${claimed.job.claimToken}`
        );
        seenClaimTokens.add(claimed.job.claimToken);
        if (activeClaimToken !== null) {
          lastRetiredClaimToken = activeClaimToken;
        }
        activeClaimToken = claimed.job.claimToken;
        lastImplFamily = claimed.job.implFamily;
        assert.notEqual(claimed.job.implFamily, claimed.job.reviewFamily);
      }
    });

  const startRunning = () =>
    Effect.gen(function* () {
      const outcome = yield* Effect.result(
        reportJobOutcome({
          claimToken: activeClaimToken ?? lastRetiredClaimToken ?? "no-token",
          id: JOB_ID,
          orchestratorRef: "t3://mbt-thread",
          outcome: "running",
        })
      );
      if (Result.isFailure(outcome)) {
        assert.equal(
          Schema.is(NestorValidationErrorSchema)(outcome.failure),
          true
        );
      }
    });

  const expireLease = () =>
    Effect.gen(function* () {
      yield* TestClock.adjust(DEFAULT_LEASE_DURATION_MS + 60_000);
      yield* runScheduledLeaseReaper().pipe(Effect.orDie);
      if (activeClaimToken !== null) {
        lastRetiredClaimToken = activeClaimToken;
        activeClaimToken = null;
      }
    });

  const report = (outcome: JobOutcome) =>
    Effect.gen(function* () {
      const result = yield* Effect.result(
        reportJobOutcome({
          claimToken: activeClaimToken ?? lastRetiredClaimToken ?? "stale-tok",
          headSha: "sha-mbt-pr",
          id: JOB_ID,
          outcome,
          refNumber: 42,
        })
      );
      if (Result.isFailure(result)) {
        assert.equal(
          Schema.is(NestorValidationErrorSchema)(result.failure),
          true
        );
        return;
      }
      if (outcome !== "running" && activeClaimToken !== null) {
        lastRetiredClaimToken = activeClaimToken;
        activeClaimToken = null;
      }
      if (outcome === "pr_opened" || outcome === "needs_review") {
        const { nextJobId } = result.success;
        assert.ok(
          nextJobId !== null,
          `Expected follow-up review job for ${outcome}`
        );
        const currentStore = yield* NestorStore;
        const reviewJob = yield* currentStore
          .withSyncTx((tx) => tx.getLedgerJob(nextJobId))
          .pipe(Effect.orDie);
        assert.ok(reviewJob !== null);
        assert.equal(reviewJob.kind, "review");
        assert.equal(reviewJob.status, "queued");
        assert.notEqual(reviewJob.implFamily, reviewJob.reviewFamily);
      }
    });

  const reportWithStaleToken = () =>
    Effect.gen(function* () {
      const staleToken = lastRetiredClaimToken ?? "never-issued-token";
      assert.notEqual(staleToken, activeClaimToken);
      const result = yield* Effect.result(
        reportJobOutcome({
          claimToken: staleToken,
          id: JOB_ID,
          outcome: "done",
        })
      );
      assert.equal(Result.isFailure(result), true);
      if (Result.isFailure(result)) {
        assert.equal(
          Schema.is(NestorValidationErrorSchema)(result.failure),
          true
        );
      }
    });

  const reportWithSameFamily = () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(
        reportJobOutcome({
          claimToken: activeClaimToken ?? lastRetiredClaimToken ?? "stale-tok",
          id: JOB_ID,
          outcome: "needs_review",
          reviewFamily: lastImplFamily ?? "anthropic",
        })
      );
      assert.equal(Result.isFailure(result), true);
      if (Result.isFailure(result)) {
        const validRejection =
          Schema.is(NestorInvariantErrorSchema)(result.failure) ||
          Schema.is(NestorValidationErrorSchema)(result.failure);
        assert.equal(validRejection, true);
      }
    });

  return {
    approve: approveLedgerJob,
    claim,
    expireLease,
    read: readLedgerJob,
    report,
    reportWithSameFamily,
    reportWithStaleToken,
    startRunning,
  };
});

function projectJobLeaseSnapshot(snapshot: {
  readonly context: {
    readonly attempts: number;
    readonly claimToken: string | null;
    readonly implFamily: string | null;
    readonly reviewFamily: string | null;
    readonly round: number;
  };
  readonly value: unknown;
}): ObservedLedgerState {
  const status = decodeJobStatus(snapshot.value);
  return {
    attempts: snapshot.context.attempts,
    hasClaimToken: snapshot.context.claimToken !== null,
    hasDistinctFamilies:
      snapshot.context.implFamily === null ||
      snapshot.context.reviewFamily === null
        ? true
        : snapshot.context.implFamily !== snapshot.context.reviewFamily,
    round: snapshot.context.round,
    status,
  };
}

function createJobLeaseSut(options: QueueSessionOptions) {
  return createEffectSut(jobLeaseMachine, {
    create: () =>
      Effect.gen(function* () {
        const harness = yield* createQueueHarness(options).pipe(Effect.orDie);
        return {
          read: () => harness.read(),
          send: (event) => {
            switch (event.type) {
              case "APPROVE": {
                return harness.approve();
              }
              case "CLAIM": {
                return harness.claim();
              }
              case "EXPIRE_LEASE": {
                return harness.expireLease();
              }
              case "REPORT": {
                return harness.report(event.outcome);
              }
              case "START": {
                return harness.startRunning();
              }
              case "HYDRATE_STATUS":
              case "RETRY_SKILLS": {
                return Effect.void;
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
    layer: makeQueueHarnessLayer,
    projectModel: projectJobLeaseSnapshot,
  });
}

const QUEUED_INPUT = {
  attempts: 0,
  claimToken: null,
  implFamily: null,
  maxAttempts: DEFAULT_MAX_ATTEMPTS,
  maxRounds: DEFAULT_MAX_ROUNDS,
  reviewFamily: null,
  round: 1,
  status: "queued" as const,
};

const COVER_EVENTS = {
  APPROVE: { generate: () => ({}), when: () => false },
  CLAIM: () => ({
    claimToken: "model-tok",
    implFamily: "anthropic",
    reviewFamily: "openai",
  }),
  EXPIRE_LEASE: () => ({}),
  HYDRATE_STATUS: {
    generate: () => ({ target: "queued" as const }),
    when: () => false,
  },
  REPORT: (
    [
      "quota_limit",
      "changes_requested",
      "pr_opened",
      "approved",
      "done",
    ] as const
  ).map((outcome) => ({
    case: outcome,
    generate: () => ({ outcome }),
  })),
  RETRY_SKILLS: { generate: () => ({}), when: () => false },
  START: () => ({}),
};

const ALL_EDGE_CASES = {
  APPROVE: [],
  CLAIM: [
    {
      claimToken: "model-tok",
      implFamily: "anthropic",
      reviewFamily: "openai",
    },
  ],
  EXPIRE_LEASE: [{}],
  HYDRATE_STATUS: [],
  REPORT: [
    { outcome: "running" as const },
    { outcome: "quota_limit" as const },
    { outcome: "changes_requested" as const },
    { outcome: "pr_opened" as const },
    { outcome: "needs_review" as const },
    { outcome: "automerged" as const },
    { outcome: "released" as const },
    { outcome: "approved" as const },
    { outcome: "done" as const },
    { outcome: "blocked" as const },
    { outcome: "failed" as const },
  ],
  RETRY_SKILLS: [],
  START: [{}],
};

function assertJobLeaseInvariants({
  snapshot,
}: {
  readonly snapshot: {
    readonly context: {
      readonly attempts: number;
      readonly claimToken: string | null;
      readonly implFamily: string | null;
      readonly maxAttempts: number;
      readonly maxRounds: number;
      readonly reviewFamily: string | null;
      readonly round: number;
    };
    readonly value: unknown;
  };
}) {
  assert.ok(
    snapshot.context.attempts >= 0 &&
      snapshot.context.attempts <= snapshot.context.maxAttempts
  );
  assert.ok(
    snapshot.context.round >= 1 &&
      snapshot.context.round <= snapshot.context.maxRounds
  );
  const isActive = snapshot.value === "claimed" || snapshot.value === "running";
  assert.equal(snapshot.context.claimToken !== null, isActive);
  if (
    snapshot.context.implFamily !== null &&
    snapshot.context.reviewFamily !== null
  ) {
    assert.notEqual(snapshot.context.implFamily, snapshot.context.reviewFamily);
  }
}

testEffect(
  "jobLeaseMachine matches real DO/SQLite queue across lease expiry, reclaim, review rounds, and maxAttempts/maxRounds invariants",
  () =>
    Effect.gen(function* () {
      const { coverage: coverCoverage } = yield* runTestPaths(jobLeaseMachine, {
        cover: {
          requirements: {
            "advance review round then block at maxRounds": [
              ({ event }) => event.type === "CLAIM",
              ({ event }) => event.type === "START",
              ({ event, snapshot }) =>
                event.type === "REPORT" &&
                event.outcome === "changes_requested" &&
                snapshot.context.round === 2 &&
                snapshot.value === "queued",
              ({ event }) => event.type === "CLAIM",
              ({ event, snapshot }) =>
                event.type === "REPORT" &&
                event.outcome === "changes_requested" &&
                snapshot.value === "blocked",
            ],
            "claim start and finish": [
              ({ event }) => event.type === "CLAIM",
              ({ event }) => event.type === "START",
              ({ event }) =>
                event.type === "REPORT" && event.outcome === "done",
            ],
            "exhaust maxAttempts via quota_limit": [
              ({ event }) => event.type === "CLAIM",
              ({ event }) =>
                event.type === "REPORT" && event.outcome === "quota_limit",
              ({ event }) => event.type === "CLAIM",
              ({ event }) =>
                event.type === "REPORT" && event.outcome === "quota_limit",
              ({ event }) => event.type === "CLAIM",
              ({ event, snapshot }) =>
                event.type === "REPORT" &&
                event.outcome === "quota_limit" &&
                snapshot.value === "failed",
            ],
            "exhaust maxAttempts via running lease expiry": [
              ({ event }) => event.type === "CLAIM",
              ({ event }) => event.type === "START",
              ({ event }) => event.type === "EXPIRE_LEASE",
              ({ event }) => event.type === "CLAIM",
              ({ event }) => event.type === "EXPIRE_LEASE",
              ({ event }) => event.type === "CLAIM",
              ({ event, snapshot }) =>
                event.type === "EXPIRE_LEASE" && snapshot.value === "failed",
            ],
            "expire handshake lease then reclaim and open PR": [
              ({ event }) => event.type === "CLAIM",
              ({ event }) => event.type === "EXPIRE_LEASE",
              ({ event }) => event.type === "CLAIM",
              ({ event }) =>
                event.type === "REPORT" && event.outcome === "pr_opened",
            ],
            "recover after expiry and review round increment": [
              ({ event }) => event.type === "CLAIM",
              ({ event }) => event.type === "EXPIRE_LEASE",
              ({ event }) => event.type === "CLAIM",
              ({ event }) =>
                event.type === "REPORT" &&
                event.outcome === "changes_requested",
              ({ event }) => event.type === "CLAIM",
              ({ event, snapshot }) =>
                event.type === "REPORT" &&
                event.outcome === "approved" &&
                snapshot.value === "done",
            ],
          },
        },
        events: COVER_EVENTS,
        input: QUEUED_INPUT,
        invariant: assertJobLeaseInvariants,
        samples: 1,
        sut: createJobLeaseSut({ initialStatus: "queued" }),
      });

      assertTestCoverage(coverCoverage, {
        requirements: 1,
        sutComparisons: 1,
      });

      const { coverage: edgeCoverage } = yield* runTestPaths(jobLeaseMachine, {
        cases: ALL_EDGE_CASES,
        input: QUEUED_INPUT,
        invariant: assertJobLeaseInvariants,
        sut: createJobLeaseSut({ initialStatus: "queued" }),
      });

      assertTestCoverage(edgeCoverage, {
        states: 1,
        sutComparisons: 1,
      });
    })
);

testEffect(
  "real DO/SQLite queue rejects unhandled claim, expire, report, and approve operations as no-ops",
  () =>
    Effect.gen(function* () {
      const { coverage } = yield* runTestPaths(jobLeaseMachine, {
        cases: {
          APPROVE: [{}],
          CLAIM: [
            {
              claimToken: "model-tok",
              implFamily: "anthropic",
              reviewFamily: "openai",
            },
          ],
          EXPIRE_LEASE: [{}],
          HYDRATE_STATUS: [],
          REPORT: [
            { outcome: "quota_limit" as const },
            { outcome: "changes_requested" as const },
            { outcome: "pr_opened" as const },
            { outcome: "done" as const },
            { outcome: "failed" as const },
          ],
          RETRY_SKILLS: [],
          START: [{}],
        },
        checkUnhandled: {
          APPROVE: true,
          CLAIM: true,
          EXPIRE_LEASE: true,
          REPORT: true,
        },
        input: QUEUED_INPUT,
        sut: createJobLeaseSut({ initialStatus: "queued" }),
      });

      assertTestCoverage(coverage, { sutComparisons: 1 });
    })
);

const LeaseProtocolContextSchema = Schema.Struct({
  attempts: Schema.Int,
  hasClaimToken: Schema.Boolean,
  round: Schema.Int,
});

const leaseAdversarialProtocolModel = setupEffect({
  schemas: {
    context: LeaseProtocolContextSchema,
    events: {
      CLAIM: Schema.Struct({ type: Schema.Literal("CLAIM") }),
      EXPIRE_LEASE: Schema.Struct({ type: Schema.Literal("EXPIRE_LEASE") }),
      REPORT_CHANGES: Schema.Struct({ type: Schema.Literal("REPORT_CHANGES") }),
      REPORT_DONE: Schema.Struct({ type: Schema.Literal("REPORT_DONE") }),
      REPORT_SAME_FAMILY: Schema.Struct({
        type: Schema.Literal("REPORT_SAME_FAMILY"),
      }),
      REPORT_STALE_TOKEN: Schema.Struct({
        type: Schema.Literal("REPORT_STALE_TOKEN"),
      }),
      START: Schema.Struct({ type: Schema.Literal("START") }),
    },
    input: Schema.Struct({}),
  },
}).createMachine({
  context: () => ({
    attempts: 0,
    hasClaimToken: false,
    round: 1,
  }),
  id: "leaseAdversarialProtocol",
  initial: "queued",
  states: {
    blocked: { type: "final" },
    claimed: {
      on: {
        EXPIRE_LEASE: ({ context }) => ({
          context: { ...context, hasClaimToken: false },
          target: context.attempts < DEFAULT_MAX_ATTEMPTS ? "queued" : "failed",
        }),
        REPORT_CHANGES: ({ context }) => {
          if (context.round >= DEFAULT_MAX_ROUNDS) {
            return {
              context: { ...context, hasClaimToken: false },
              target: "blocked",
            };
          }
          if (context.attempts >= DEFAULT_MAX_ATTEMPTS) {
            return {
              context: { ...context, hasClaimToken: false },
              target: "failed",
            };
          }
          return {
            context: {
              ...context,
              hasClaimToken: false,
              round: context.round + 1,
            },
            target: "queued",
          };
        },
        REPORT_DONE: ({ context }) => ({
          context: { ...context, hasClaimToken: false },
          target: "done",
        }),
        START: { target: "running" },
      },
    },
    done: { type: "final" },
    failed: { type: "final" },
    queued: {
      on: {
        CLAIM: ({ context }) =>
          context.attempts < DEFAULT_MAX_ATTEMPTS
            ? {
                context: {
                  ...context,
                  attempts: context.attempts + 1,
                  hasClaimToken: true,
                },
                target: "claimed",
              }
            : undefined,
      },
    },
    running: {
      on: {
        EXPIRE_LEASE: ({ context }) => ({
          context: { ...context, hasClaimToken: false },
          target: context.attempts < DEFAULT_MAX_ATTEMPTS ? "queued" : "failed",
        }),
        REPORT_DONE: ({ context }) => ({
          context: { ...context, hasClaimToken: false },
          target: "done",
        }),
      },
    },
  },
});

testEffect(
  "stale claimToken and same-family reports are rejected via checkUnhandled in every active and reclaimed state",
  () =>
    Effect.gen(function* () {
      const protocolSut = createEffectSut(leaseAdversarialProtocolModel, {
        create: () =>
          Effect.gen(function* () {
            const harness = yield* createQueueHarness({
              initialStatus: "queued",
            }).pipe(Effect.orDie);
            return {
              read: () => harness.read(),
              send: (event) => {
                switch (event.type) {
                  case "CLAIM": {
                    return harness.claim();
                  }
                  case "EXPIRE_LEASE": {
                    return harness.expireLease();
                  }
                  case "REPORT_CHANGES": {
                    return harness.report("changes_requested");
                  }
                  case "REPORT_DONE": {
                    return harness.report("done");
                  }
                  case "REPORT_SAME_FAMILY": {
                    return harness.reportWithSameFamily();
                  }
                  case "REPORT_STALE_TOKEN": {
                    return harness.reportWithStaleToken();
                  }
                  case "START": {
                    return harness.startRunning();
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
        layer: makeQueueHarnessLayer,
        projectModel: (snapshot): ObservedLedgerState => ({
          attempts: snapshot.context.attempts,
          hasClaimToken: snapshot.context.hasClaimToken,
          hasDistinctFamilies: true,
          round: snapshot.context.round,
          status: decodeJobStatus(snapshot.value),
        }),
      });

      const { coverage } = yield* runTestPaths(leaseAdversarialProtocolModel, {
        checkUnhandled: {
          CLAIM: true,
          REPORT_DONE: true,
          REPORT_SAME_FAMILY: true,
          REPORT_STALE_TOKEN: true,
        },
        input: {},
        sut: protocolSut,
      });

      assertTestCoverage(coverage, { sutComparisons: 1 });
    })
);

const externalApprovalGateModel = setupEffect({
  schemas: {
    context: LeaseProtocolContextSchema,
    events: {
      APPROVE: Schema.Struct({ type: Schema.Literal("APPROVE") }),
      CLAIM: Schema.Struct({ type: Schema.Literal("CLAIM") }),
      REPORT_PR_OPENED: Schema.Struct({
        type: Schema.Literal("REPORT_PR_OPENED"),
      }),
    },
    input: Schema.Struct({}),
  },
}).createMachine({
  context: () => ({
    attempts: 0,
    hasClaimToken: false,
    round: 1,
  }),
  id: "externalApprovalGate",
  initial: "awaiting_approval",
  states: {
    awaiting_approval: {
      on: {
        APPROVE: { target: "queued" },
      },
    },
    claimed: {
      on: {
        REPORT_PR_OPENED: ({ context }) => ({
          context: { ...context, hasClaimToken: false },
          target: "post_run_review",
        }),
      },
    },
    post_run_review: {
      on: {},
    },
    queued: {
      on: {
        CLAIM: ({ context }) => ({
          context: {
            ...context,
            attempts: context.attempts + 1,
            hasClaimToken: true,
          },
          target: "claimed",
        }),
      },
    },
  },
});

const GateStateSchema = Schema.Literals([
  "awaiting_approval",
  "queued",
  "claimed",
  "post_run_review",
]);
// BOUNDARY: Validate gate machine state value against GateStateSchema.
const decodeGateState = Schema.decodeUnknownSync(GateStateSchema);

function gateStatusFromState(
  stateValue: typeof GateStateSchema.Type
): JobStatus {
  if (stateValue === "awaiting_approval" || stateValue === "post_run_review") {
    return "needs_review";
  }
  if (stateValue === "claimed") {
    return "claimed";
  }
  return "queued";
}

testEffect(
  "external issue approval gate blocks claims before approval and refuses re-approval once attempts > 0",
  () =>
    Effect.gen(function* () {
      const gateSut = createEffectSut(externalApprovalGateModel, {
        create: () =>
          Effect.gen(function* () {
            const harness = yield* createQueueHarness({
              externalUnapproved: true,
              initialStatus: "needs_review",
            }).pipe(Effect.orDie);
            return {
              read: () => harness.read(),
              send: (event) => {
                switch (event.type) {
                  case "APPROVE": {
                    return harness.approve();
                  }
                  case "CLAIM": {
                    return harness.claim();
                  }
                  case "REPORT_PR_OPENED": {
                    return harness.report("pr_opened");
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
        layer: makeQueueHarnessLayer,
        projectModel: (snapshot): ObservedLedgerState => ({
          attempts: snapshot.context.attempts,
          hasClaimToken: snapshot.context.hasClaimToken,
          hasDistinctFamilies: true,
          round: snapshot.context.round,
          status: gateStatusFromState(decodeGateState(snapshot.value)),
        }),
      });

      const { coverage } = yield* runTestPaths(externalApprovalGateModel, {
        checkUnhandled: {
          APPROVE: true,
          CLAIM: true,
          REPORT_PR_OPENED: true,
        },
        input: {},
        sut: gateSut,
      });

      assertTestCoverage(coverage, {
        stateNodes: 1,
        sutComparisons: 1,
        transitions: 1,
      });
    })
);

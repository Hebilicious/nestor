import { setupEffect } from "@xstate/effect";
import { Schema } from "effect";

import type { JobStatus } from "./contracts.ts";
import { JobStatusSchema } from "./contracts.ts";
import { DEFAULT_MAX_ATTEMPTS, DEFAULT_MAX_ROUNDS } from "./queue.ts";

// BOUNDARY: Validate machine snapshot state value against JobStatus schema.
export const decodeJobStatus = Schema.decodeUnknownSync(JobStatusSchema);

export interface ObservedLedgerState {
  readonly attempts: number;
  readonly hasClaimToken: boolean;
  readonly hasDistinctFamilies: boolean;
  readonly round: number;
  readonly status: JobStatus;
}

export function projectJobLeaseSnapshot(snapshot: {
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

export const QUEUED_INPUT = {
  attempts: 0,
  claimToken: null,
  implFamily: null,
  maxAttempts: DEFAULT_MAX_ATTEMPTS,
  maxRounds: DEFAULT_MAX_ROUNDS,
  reviewFamily: null,
  round: 1,
  status: "queued" as const,
};

export const COVER_EVENTS = {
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

export const ALL_EDGE_CASES = {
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

export const LeaseProtocolContextSchema = Schema.Struct({
  attempts: Schema.Int,
  hasClaimToken: Schema.Boolean,
  round: Schema.Int,
});

export const leaseAdversarialProtocolModel = setupEffect({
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

export const externalApprovalGateModel = setupEffect({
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

export const GateStateSchema = Schema.Literals([
  "awaiting_approval",
  "queued",
  "claimed",
  "post_run_review",
]);
// BOUNDARY: Validate gate machine state value against GateStateSchema.
export const decodeGateState = Schema.decodeUnknownSync(GateStateSchema);

export function gateStatusFromState(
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

import { setupEffect } from "@xstate/effect";
import { Schema } from "effect";
import { initialTransition, transition } from "xstate";

import type { JobOutcome, JobStatus } from "./contracts.ts";
import { JobOutcomeSchema, JobStatusSchema } from "./contracts.ts";

export interface JobLeaseContext {
  readonly attempts: number;
  readonly claimToken: string | null;
  readonly implFamily: string | null;
  readonly maxAttempts: number;
  readonly maxRounds: number;
  readonly reviewFamily: string | null;
  readonly round: number;
}

export interface JobTransitionResult {
  readonly attempts: number;
  readonly claimToken: string | null;
  readonly implFamily: string | null;
  readonly reviewFamily: string | null;
  readonly round: number;
  readonly status: JobStatus;
}

const JobLeaseInputSchema = Schema.Struct({
  attempts: Schema.Int,
  claimToken: Schema.NullOr(Schema.String),
  implFamily: Schema.NullOr(Schema.String),
  maxAttempts: Schema.Int,
  maxRounds: Schema.Int,
  reviewFamily: Schema.NullOr(Schema.String),
  round: Schema.Int,
  status: JobStatusSchema,
});

const JobLeaseContextSchema = Schema.Struct({
  attempts: Schema.Int,
  claimToken: Schema.NullOr(Schema.String),
  implFamily: Schema.NullOr(Schema.String),
  maxAttempts: Schema.Int,
  maxRounds: Schema.Int,
  reviewFamily: Schema.NullOr(Schema.String),
  round: Schema.Int,
});

const ClaimEventSchema = Schema.Struct({
  claimToken: Schema.String,
  implFamily: Schema.String,
  reviewFamily: Schema.String,
  type: Schema.Literal("CLAIM"),
});

const HydrateStatusEventSchema = Schema.Struct({
  target: JobStatusSchema,
  type: Schema.Literal("HYDRATE_STATUS"),
});

const StartEventSchema = Schema.Struct({
  type: Schema.Literal("START"),
});

const ExpireLeaseEventSchema = Schema.Struct({
  type: Schema.Literal("EXPIRE_LEASE"),
});

const ReportEventSchema = Schema.Struct({
  outcome: JobOutcomeSchema,
  type: Schema.Literal("REPORT"),
});

const ApproveEventSchema = Schema.Struct({
  type: Schema.Literal("APPROVE"),
});

const ApproveRejectedSchema = Schema.Struct({});

const ClaimRejectedSchema = Schema.Struct({});

// BOUNDARY: Convert machine state value into validated JobStatus literal.
const decodeJobStatus = Schema.decodeUnknownSync(JobStatusSchema);

const ACTIVE_LEASE_HANDLERS = {
  EXPIRE_LEASE: ({ context }: { readonly context: JobLeaseContext }) => ({
    context: {
      ...context,
      claimToken: null,
    },
    target: context.attempts < context.maxAttempts ? "queued" : "failed",
  }),
  REPORT: ({
    context,
    event,
  }: {
    readonly context: JobLeaseContext;
    readonly event: { readonly outcome: JobOutcome };
  }) => {
    switch (event.outcome) {
      case "running": {
        return {
          context,
          target: "running",
        };
      }
      case "quota_limit": {
        if (context.attempts >= context.maxAttempts) {
          return {
            context: {
              ...context,
              claimToken: null,
            },
            target: "failed",
          };
        }
        return {
          context: {
            ...context,
            claimToken: null,
          },
          target: "queued",
        };
      }
      case "changes_requested": {
        if (context.round >= context.maxRounds) {
          return {
            context: {
              ...context,
              claimToken: null,
            },
            target: "blocked",
          };
        }
        if (context.attempts >= context.maxAttempts) {
          return {
            context: {
              ...context,
              claimToken: null,
            },
            target: "failed",
          };
        }
        return {
          context: {
            ...context,
            claimToken: null,
            round: context.round + 1,
          },
          target: "queued",
        };
      }
      case "pr_opened":
      case "needs_review": {
        return {
          context: {
            ...context,
            claimToken: null,
          },
          target: "needs_review",
        };
      }
      case "automerged": {
        return {
          context: {
            ...context,
            claimToken: null,
          },
          target: "automerged",
        };
      }
      case "released": {
        return {
          context: {
            ...context,
            claimToken: null,
          },
          target: "released",
        };
      }
      case "approved":
      case "done": {
        return {
          context: {
            ...context,
            claimToken: null,
          },
          target: "done",
        };
      }
      case "blocked": {
        return {
          context: {
            ...context,
            claimToken: null,
          },
          target: "blocked",
        };
      }
      case "failed": {
        return {
          context: {
            ...context,
            claimToken: null,
          },
          target: "failed",
        };
      }
      default: {
        const unreachable: never = event.outcome;
        throw new Error(`Unknown job outcome: ${String(unreachable)}`);
      }
    }
  },
};

export const jobLeaseMachine = setupEffect({
  guards: {
    canApprove: ({ context }: { readonly context: JobLeaseContext }) =>
      context.attempts === 0,
    canClaim: ({
      context,
      event,
    }: {
      readonly context: JobLeaseContext;
      readonly event: {
        readonly implFamily: string;
        readonly reviewFamily: string;
      };
    }) =>
      context.attempts < context.maxAttempts &&
      context.round <= context.maxRounds &&
      event.implFamily !== event.reviewFamily,
  },
  schemas: {
    context: JobLeaseContextSchema,
    events: {
      APPROVE: ApproveEventSchema,
      CLAIM: ClaimEventSchema,
      EXPIRE_LEASE: ExpireLeaseEventSchema,
      HYDRATE_STATUS: HydrateStatusEventSchema,
      REPORT: ReportEventSchema,
      RETRY_SKILLS: Schema.Struct({ type: Schema.Literal("RETRY_SKILLS") }),
      START: StartEventSchema,
    },
    input: JobLeaseInputSchema,
    rejections: {
      APPROVE_REJECTED: ApproveRejectedSchema,
      CLAIM_REJECTED: ClaimRejectedSchema,
    },
  },
}).createMachine({
  context: ({ input }) => ({
    attempts: input.attempts,
    claimToken: input.claimToken,
    implFamily: input.implFamily,
    maxAttempts: input.maxAttempts,
    maxRounds: input.maxRounds,
    reviewFamily: input.reviewFamily,
    round: input.round,
  }),
  id: "nestorJobLease",
  initial: "queued",
  states: {
    automerged: { type: "final" },
    blocked: { type: "final" },
    claimed: {
      on: {
        ...ACTIVE_LEASE_HANDLERS,
        START: { target: "running" },
      },
    },
    done: { type: "final" },
    failed: {
      on: {
        RETRY_SKILLS: ({ context }) => ({
          target:
            context.attempts < context.maxAttempts &&
            context.round <= context.maxRounds
              ? "queued"
              : "failed",
        }),
      },
    },
    needs_review: {
      on: {
        APPROVE: ({ context, guards, reject }) => {
          if (!guards.canApprove({ context })) {
            return reject([{ type: "APPROVE_REJECTED" }]);
          }
          return {
            context,
            target: "queued",
          };
        },
        HYDRATE_STATUS: ({ event }) => ({ target: event.target }),
      },
    },
    queued: {
      on: {
        CLAIM: ({ context, event, guards, reject }) => {
          if (!guards.canClaim({ context, event })) {
            return reject([{ type: "CLAIM_REJECTED" }]);
          }
          return {
            context: {
              ...context,
              attempts: context.attempts + 1,
              claimToken: event.claimToken,
              implFamily: event.implFamily,
              reviewFamily: event.reviewFamily,
            },
            target: "claimed",
          };
        },
        HYDRATE_STATUS: ({ event }) => ({ target: event.target }),
      },
    },
    released: { type: "final" },
    running: {
      on: ACTIVE_LEASE_HANDLERS,
    },
  },
});

export interface EvaluateClaimInput {
  readonly attempts: number;
  readonly claimToken: string;
  readonly currentStatus: JobStatus;
  readonly implFamily: string;
  readonly maxAttempts: number;
  readonly maxRounds: number;
  readonly reviewFamily: string;
  readonly round: number;
}

export interface JobClaimEvaluation {
  readonly accepted: boolean;
  readonly result: JobTransitionResult;
}

/** Evaluate whether claiming a job satisfies attempts, round, and cross-model guards. */
export function evaluateJobClaimTransition(
  input: EvaluateClaimInput
): JobClaimEvaluation {
  const [initialSnapshot] = initialTransition(jobLeaseMachine, {
    attempts: input.attempts,
    claimToken: null,
    implFamily: null,
    maxAttempts: input.maxAttempts,
    maxRounds: input.maxRounds,
    reviewFamily: null,
    round: input.round,
    status: input.currentStatus,
  });

  const [hydratedSnapshot] =
    input.currentStatus === "queued"
      ? [initialSnapshot, []]
      : transition(jobLeaseMachine, initialSnapshot, {
          target: input.currentStatus,
          type: "HYDRATE_STATUS",
        });

  const [nextSnapshot] = transition(jobLeaseMachine, hydratedSnapshot, {
    claimToken: input.claimToken,
    implFamily: input.implFamily,
    reviewFamily: input.reviewFamily,
    type: "CLAIM",
  });

  const status = decodeJobStatus(nextSnapshot.value);
  return {
    accepted: status === "claimed",
    result: {
      attempts: nextSnapshot.context.attempts,
      claimToken: nextSnapshot.context.claimToken,
      implFamily: nextSnapshot.context.implFamily,
      reviewFamily: nextSnapshot.context.reviewFamily,
      round: nextSnapshot.context.round,
      status,
    },
  };
}

export interface EvaluateReportInput {
  readonly attempts: number;
  readonly claimToken: string | null;
  readonly currentStatus: JobStatus;
  readonly implFamily: string | null;
  readonly maxAttempts: number;
  readonly maxRounds: number;
  readonly outcome: JobOutcome;
  readonly reviewFamily: string | null;
  readonly round: number;
}

/** Evaluate deterministic job lease transition through XState 6 without side effects. */
export function evaluateJobReportTransition(
  input: EvaluateReportInput
): JobTransitionResult {
  const [initialSnapshot] = initialTransition(jobLeaseMachine, {
    attempts: input.attempts,
    claimToken: input.claimToken,
    implFamily: input.implFamily,
    maxAttempts: input.maxAttempts,
    maxRounds: input.maxRounds,
    reviewFamily: input.reviewFamily,
    round: input.round,
    status: input.currentStatus,
  });

  const [hydratedSnapshot] =
    input.currentStatus === "queued"
      ? [initialSnapshot, []]
      : transition(jobLeaseMachine, initialSnapshot, {
          target: input.currentStatus,
          type: "HYDRATE_STATUS",
        });

  const [nextSnapshot] = transition(jobLeaseMachine, hydratedSnapshot, {
    outcome: input.outcome,
    type: "REPORT",
  });

  return {
    attempts: nextSnapshot.context.attempts,
    claimToken: nextSnapshot.context.claimToken,
    implFamily: nextSnapshot.context.implFamily,
    reviewFamily: nextSnapshot.context.reviewFamily,
    round: nextSnapshot.context.round,
    status: decodeJobStatus(nextSnapshot.value),
  };
}

export interface EvaluateApproveInput {
  readonly attempts: number;
  readonly currentStatus: JobStatus;
  readonly maxAttempts: number;
  readonly maxRounds: number;
  readonly round: number;
}

export interface JobApproveEvaluation {
  readonly accepted: boolean;
  readonly status: JobStatus;
}

/** Evaluate whether owner approval transitions a `needs_review` issue job to `queued`. */
export function evaluateJobApproveTransition(
  input: EvaluateApproveInput
): JobApproveEvaluation {
  const [initialSnapshot] = initialTransition(jobLeaseMachine, {
    attempts: input.attempts,
    claimToken: null,
    implFamily: null,
    maxAttempts: input.maxAttempts,
    maxRounds: input.maxRounds,
    reviewFamily: null,
    round: input.round,
    status: input.currentStatus,
  });

  const [hydratedSnapshot] =
    input.currentStatus === "queued"
      ? [initialSnapshot, []]
      : transition(jobLeaseMachine, initialSnapshot, {
          target: input.currentStatus,
          type: "HYDRATE_STATUS",
        });

  const [nextSnapshot] = transition(jobLeaseMachine, hydratedSnapshot, {
    type: "APPROVE",
  });

  const status = decodeJobStatus(nextSnapshot.value);
  return {
    accepted: status === "queued" && input.currentStatus === "needs_review",
    status,
  };
}

export function canRetrySkillsJob(input: EvaluateApproveInput): boolean {
  const [initial] = initialTransition(jobLeaseMachine, {
    ...input,
    claimToken: null,
    implFamily: null,
    reviewFamily: null,
    status: input.currentStatus,
  });
  const [current] = transition(jobLeaseMachine, initial, {
    type: "HYDRATE_STATUS",
    target: input.currentStatus,
  });
  const [next] = transition(jobLeaseMachine, current, { type: "RETRY_SKILLS" });
  return input.currentStatus === "failed" && next.value === "queued";
}

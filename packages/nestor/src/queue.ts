import { Clock, Context, DateTime, Effect, Layer, Result } from "effect";

import type {
  AgentLedgerRecord,
  ClaimedJob,
  ConfigGetInput,
  ConfigGetOutput,
  ConfigSetInput,
  ConfigSetOutput,
  IssueTrustContext,
  JobsApproveInput,
  JobsApproveOutput,
  JobsClaimInput,
  JobsClaimOutput,
  JobsReportInput,
  JobsReportOutput,
  JobStatus,
  NestorInvariantError,
  NestorNotFoundError,
  NestorStorageError,
  NestorValidationError,
  RenovateBatchContext,
} from "./contracts.ts";
import {
  NestorInvariantErrorSchema,
  NestorNotFoundErrorSchema,
  NestorStorageErrorSchema,
  NestorValidationErrorSchema,
} from "./contracts.ts";
import { parseConventionsConfig } from "./conventions.ts";
import {
  buildApprovedIssueClassifierJson,
  parseIssueTrustMetadata,
} from "./issue-policy.ts";
import {
  evaluateJobApproveTransition,
  evaluateJobClaimTransition,
  evaluateJobReportTransition,
} from "./job-lease.machine.ts";
import type { AssignedModels, ModelsConfig } from "./model-routing.ts";
import { parseModelsConfig, selectModelsForJob } from "./model-routing.ts";
import { parseRenovateBatchMetadata } from "./renovate-batch.ts";
import {
  NestorAlarmScheduler,
  computeNextAlarmMillis,
  parseSchedulesConfig,
} from "./schedule.ts";
import type { ScheduleCursorState, SchedulesConfig } from "./schedule.ts";
import { NestorControlPlane } from "./service.ts";
import { NestorStore } from "./store.ts";
import type { SyncStoreTx } from "./store.ts";

export {
  evaluateJobApproveTransition,
  evaluateJobClaimTransition,
  evaluateJobReportTransition,
  jobLeaseMachine,
} from "./job-lease.machine.ts";
export type {
  EvaluateApproveInput,
  EvaluateClaimInput,
  EvaluateReportInput,
  EvaluateReportInput as JobReportEvaluationInput,
  JobApproveEvaluation,
  JobClaimEvaluation,
  JobLeaseContext,
  JobTransitionResult,
} from "./job-lease.machine.ts";
export {
  DEFAULT_MODELS_CONFIG,
  parseModelsConfig,
  selectModelsForJob,
} from "./model-routing.ts";
export type {
  AssignedModels,
  ModelSelectionInput,
  ModelsConfig,
} from "./model-routing.ts";
export {
  DEFAULT_SCHEDULES_CONFIG,
  NestorAlarmScheduler,
  computeNextAlarmMillis,
  noopAlarmSchedulerLayer,
  runDueMaintenance,
  parseSchedulesConfig,
} from "./schedule.ts";
export type { ScheduleCursorState, SchedulesConfig } from "./schedule.ts";

export const DEFAULT_CLAIM_HANDSHAKE_MS = 2 * 60 * 1000;
export const DEFAULT_LEASE_DURATION_MS = 45 * 60 * 1000;
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_MAX_ROUNDS = 2;

export interface LeaseRecoveryResult {
  readonly failedIds: readonly string[];
  readonly requeuedIds: readonly string[];
}

export interface ClaimOptions {
  readonly leaseDurationMs?: number;
  readonly maxAttempts?: number;
  readonly maxRounds?: number;
}

export interface ReportOptions {
  readonly maxAttempts?: number;
  readonly maxRounds?: number;
}

/** Platform/test generator for claim tokens, idempotency IDs, and client request IDs. */
export class ClaimTokenGenerator extends Context.Service<
  ClaimTokenGenerator,
  {
    readonly nextToken: () => Effect.Effect<string>;
  }
>()("nestor/ClaimTokenGenerator") {}

/** Deterministic token generator layer for reproducible tests. */
export function deterministicTokenGeneratorLayer(
  prefix = "tok"
): Layer.Layer<ClaimTokenGenerator> {
  let counter = 0;
  return Layer.succeed(
    ClaimTokenGenerator,
    ClaimTokenGenerator.of({
      nextToken: () =>
        Effect.sync(() => {
          counter += 1;
          return `${prefix}-${counter}`;
        }),
    })
  );
}

function isoFromMillis(millis: number): string {
  return DateTime.formatIso(DateTime.makeUnsafe(millis));
}

/**
 * Synchronously transition expired `claimed`/`running` leases inside an open SQLite
 * transaction: `attempts < maxAttempts` -> `queued`, `attempts >= maxAttempts` -> `failed`.
 */
export function reapExpiredLeasesSync(
  tx: SyncStoreTx,
  nowMs: number,
  maxAttempts = DEFAULT_MAX_ATTEMPTS
): LeaseRecoveryResult {
  const nowIso = isoFromMillis(nowMs);
  const requeuedIds = tx.requeueExpiredLeases(nowIso, maxAttempts, nowIso);
  const failedIds = tx.failExpiredLeases(nowIso, maxAttempts, nowIso);
  return { failedIds, requeuedIds };
}

function resolveCandidateForJob(
  config: ModelsConfig,
  modelName: string | null,
  family: string | null
) {
  if (modelName === null || family === null) {
    return null;
  }
  return (
    config.review.find(
      (candidate) =>
        candidate.model === modelName && candidate.family === family
    ) ?? null
  );
}

interface ResolvedClaimContexts {
  readonly issueTrust: IssueTrustContext | null;
  readonly renovateBatch: RenovateBatchContext | null;
}

function resolveClaimContexts(
  nextJob: AgentLedgerRecord
): Result.Result<ResolvedClaimContexts, NestorInvariantError> {
  const issueTrust =
    nextJob.kind === "issue"
      ? parseIssueTrustMetadata(nextJob.classifierJson)
      : null;
  if (
    nextJob.kind === "issue" &&
    ((issueTrust === null && nextJob.classifierJson !== null) ||
      (issueTrust !== null &&
        issueTrust.authorTrust === "external" &&
        !issueTrust.ownerApproved))
  ) {
    return Result.fail(
      NestorInvariantErrorSchema.make({
        message: `Refusing claim for unapproved external-author issue "${nextJob.id}".`,
      })
    );
  }
  const renovateBatch =
    nextJob.kind === "renovate"
      ? parseRenovateBatchMetadata(nextJob.classifierJson)
      : null;
  return Result.succeed({ issueTrust, renovateBatch });
}

function toClaimedJob(
  record: AgentLedgerRecord,
  assignment: AssignedModels,
  claimToken: string,
  claimedUntil: string,
  clientRequestId: string,
  issueTrust: IssueTrustContext | null,
  renovateBatch: RenovateBatchContext | null
): ClaimedJob {
  const base: ClaimedJob = {
    assignedModel: assignment.assignedModel,
    attempts: record.attempts,
    claimToken,
    claimedUntil,
    clientRequestId,
    headSha: record.headSha,
    id: record.id,
    idempotencyKey: record.idempotencyKey,
    implFamily: record.implFamily,
    kind: record.kind,
    refNumber: record.refNumber,
    repo: record.repo,
    reviewFamily: record.reviewFamily,
    reviewModel: assignment.reviewModel,
    round: record.round,
    summary: record.summary,
  };
  const withTrust = issueTrust === null ? base : { ...base, issueTrust };
  return renovateBatch === null ? withTrust : { ...withTrust, renovateBatch };
}

/**
 * Atomically claim the next queued job inside a single synchronous SQLite transaction
 * before any external await, recovering expired leases first and enforcing `review_family !== impl_family`.
 */
export function claimNextJob(
  input: JobsClaimInput,
  options: ClaimOptions = {}
): Effect.Effect<
  JobsClaimOutput,
  NestorStorageError | NestorInvariantError | NestorValidationError,
  NestorStore | ClaimTokenGenerator
> {
  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const maxRounds = options.maxRounds ?? DEFAULT_MAX_ROUNDS;

  return Effect.gen(function* () {
    if (input.orchestrator.trim().length === 0) {
      return yield* Effect.fail(
        NestorValidationErrorSchema.make({
          message: "jobs.claim requires a non-empty orchestrator identifier.",
        })
      );
    }

    const store = yield* NestorStore;
    const tokenGen = yield* ClaimTokenGenerator;
    const nowMs = yield* Clock.currentTimeMillis;
    const claimToken = yield* tokenGen.nextToken();

    const result = yield* store.withSyncTx(
      (
        tx
      ): Result.Result<
        JobsClaimOutput,
        NestorInvariantError | NestorValidationError
      > => {
        reapExpiredLeasesSync(tx, nowMs, maxAttempts);

        const nextJob =
          input.jobId === undefined
            ? tx.findNextQueuedJob(input.repo)
            : tx.getLedgerJob(input.jobId);
        if (
          nextJob === null ||
          nextJob.status !== "queued" ||
          (input.repo !== undefined && nextJob.repo !== input.repo)
        ) {
          return Result.succeed({ job: null });
        }

        const contexts = resolveClaimContexts(nextJob);
        if (Result.isFailure(contexts)) {
          return Result.fail(contexts.failure);
        }
        const { issueTrust, renovateBatch } = contexts.success;

        const modelsEntry = tx.getRuntimeConfig("models");
        const modelsConfig = parseModelsConfig(modelsEntry?.value ?? null);
        const schedulesEntry = tx.getRuntimeConfig("schedules");
        const schedulesConfig = parseSchedulesConfig(
          schedulesEntry?.value ?? null
        );
        const configuredExecutionLeaseMs =
          schedulesConfig.leaseDurationSeconds === undefined
            ? leaseDurationMs
            : schedulesConfig.leaseDurationSeconds * 1000;
        const effectiveLeaseMs =
          options.leaseDurationMs ??
          Math.min(configuredExecutionLeaseMs, DEFAULT_CLAIM_HANDSHAKE_MS);
        const clientRequestId = `${nextJob.id}:r${String(nextJob.round)}`;
        const assignmentResult = selectModelsForJob({
          config: modelsConfig,
          exhaustedProviders: input.exhaustedProviders ?? [],
          existingImplFamily: nextJob.implFamily,
          existingImplModel: nextJob.implModel,
          kind: nextJob.kind,
        });

        if (Result.isFailure(assignmentResult)) {
          return Result.fail(assignmentResult.failure);
        }

        const assignment = assignmentResult.success;
        const claimEvaluation = evaluateJobClaimTransition({
          attempts: nextJob.attempts,
          claimToken,
          currentStatus: nextJob.status,
          implFamily: assignment.implFamily,
          maxAttempts,
          maxRounds,
          reviewFamily: assignment.reviewFamily,
          round: nextJob.round,
        });

        if (
          !claimEvaluation.accepted ||
          assignment.reviewFamily === assignment.implFamily
        ) {
          return Result.fail(
            NestorInvariantErrorSchema.make({
              message: `Refusing claim for job "${nextJob.id}": attempts=${nextJob.attempts}/${maxAttempts}, round=${nextJob.round}/${maxRounds}, impl="${assignment.implFamily}", review="${assignment.reviewFamily}".`,
            })
          );
        }

        const nowIso = isoFromMillis(nowMs);
        const claimedUntil = isoFromMillis(nowMs + effectiveLeaseMs);

        const claimed = tx.markJobClaimed({
          claimToken,
          claimedUntil,
          id: nextJob.id,
          implFamily: assignment.implFamily,
          implModel: assignment.implModel,
          orchestrator: input.orchestrator,
          reviewFamily: assignment.reviewFamily,
          reviewModel: assignment.reviewModel.model,
          updatedAt: nowIso,
        });

        if (claimed === null) {
          return Result.succeed({ job: null });
        }

        return Result.succeed({
          job: toClaimedJob(
            claimed,
            assignment,
            claimToken,
            claimedUntil,
            clientRequestId,
            issueTrust,
            renovateBatch
          ),
        });
      }
    );

    if (Result.isFailure(result)) {
      return yield* Effect.fail(result.failure);
    }
    return result.success;
  });
}

function buildReviewJobKey(
  job: AgentLedgerRecord,
  refNumber: number | null,
  headSha: string | null,
  round: number
): string {
  return `${job.repo}:review:${refNumber ?? 0}:${headSha ?? job.id}:r${round}`;
}

function shouldEnqueueFollowupReview(
  outcome: JobsReportInput["outcome"],
  jobKind: AgentLedgerRecord["kind"]
): boolean {
  return (
    (outcome === "pr_opened" || outcome === "needs_review") &&
    jobKind !== "review"
  );
}

function enqueueFollowupReviewSync(params: {
  readonly existing: AgentLedgerRecord;
  readonly generatedReviewId: string;
  readonly input: JobsReportInput;
  readonly modelsConfig: ModelsConfig;
  readonly nowIso: string;
  readonly resolvedRef: number | null;
  readonly resolvedSha: string | null;
  readonly round: number;
  readonly tx: SyncStoreTx;
}): Result.Result<string | null, NestorInvariantError> {
  if (
    !shouldEnqueueFollowupReview(params.input.outcome, params.existing.kind)
  ) {
    return Result.succeed(null);
  }

  const reviewSelection = selectModelsForJob({
    config: params.modelsConfig,
    exhaustedProviders:
      params.input.exhaustedProvider === undefined
        ? []
        : [params.input.exhaustedProvider],
    existingImplFamily: params.existing.implFamily,
    existingImplModel: params.existing.implModel,
    kind: "review",
  });
  if (Result.isFailure(reviewSelection)) {
    return Result.fail(reviewSelection.failure);
  }

  const reviewKey = buildReviewJobKey(
    params.existing,
    params.resolvedRef,
    params.resolvedSha,
    params.round
  );
  const existingReview = params.tx.getLedgerJobByKey(reviewKey);
  if (existingReview === null) {
    const createdReview = params.tx.enqueueLedgerJob({
      attempts: 0,
      claimToken: null,
      claimedUntil: null,
      classifierJson: null,
      createdAt: params.nowIso,
      digestSeenAt: null,
      headSha: params.resolvedSha,
      id: `job-${params.generatedReviewId}`,
      idempotencyKey: reviewKey,
      implFamily: reviewSelection.success.implFamily,
      implModel: reviewSelection.success.implModel,
      kind: "review",
      orchestrator: null,
      orchestratorRef: null,
      refNumber: params.resolvedRef,
      repo: params.existing.repo,
      reviewFamily: reviewSelection.success.reviewFamily,
      reviewModel: reviewSelection.success.reviewModel.model,
      round: params.round,
      shadowDecision: null,
      status: "queued",
      summary: `Review PR #${params.resolvedRef ?? 0} for ${params.existing.repo}`,
      updatedAt: params.nowIso,
    });
    return Result.succeed(createdReview.id);
  }

  return Result.succeed(existingReview.id);
}

function validateReportTarget(
  existing: AgentLedgerRecord | null,
  input: JobsReportInput
): Result.Result<
  AgentLedgerRecord,
  NestorNotFoundError | NestorValidationError | NestorInvariantError
> {
  if (existing === null) {
    return Result.fail(
      NestorNotFoundErrorSchema.make({
        id: input.id,
        resource: "agent_ledger",
      })
    );
  }

  if (existing.status !== "claimed" && existing.status !== "running") {
    return Result.fail(
      NestorValidationErrorSchema.make({
        message: `Job "${input.id}" is in non-active status "${existing.status}" and cannot accept a report.`,
      })
    );
  }

  if (
    existing.claimToken === null ||
    existing.claimToken !== input.claimToken
  ) {
    return Result.fail(
      NestorValidationErrorSchema.make({
        message: `Invalid or expired claim token for job "${input.id}".`,
      })
    );
  }

  const nextReviewFamily = input.reviewFamily ?? existing.reviewFamily;
  if (
    existing.implFamily !== null &&
    nextReviewFamily !== null &&
    nextReviewFamily === existing.implFamily
  ) {
    return Result.fail(
      NestorInvariantErrorSchema.make({
        message: `Refusing report: review family "${nextReviewFamily}" matches impl family "${existing.implFamily}".`,
      })
    );
  }

  return Result.succeed(existing);
}

function buildReportUpdatePayload(params: {
  readonly existing: AgentLedgerRecord;
  readonly finalStatus: JobStatus;
  readonly input: JobsReportInput;
  readonly modelsConfig: ModelsConfig;
  readonly nextReviewFamily: string | null;
  readonly nowIso: string;
  readonly resolvedRef: number | null;
  readonly resolvedSha: string | null;
  readonly round: number;
  readonly runningLeaseUntilIso: string;
}) {
  const keepLease = params.finalStatus === "running";
  const preferredReview =
    params.input.reviewModel === undefined && params.nextReviewFamily === null
      ? resolveCandidateForJob(
          params.modelsConfig,
          params.existing.reviewModel,
          params.existing.reviewFamily
        )
      : null;

  return {
    claimToken: keepLease ? params.existing.claimToken : null,
    claimedUntil: keepLease ? params.runningLeaseUntilIso : null,
    classifierJson:
      params.input.classifierJson ?? params.existing.classifierJson,
    expectedClaimToken: params.input.claimToken,
    headSha: params.resolvedSha,
    id: params.existing.id,
    orchestratorRef:
      params.input.orchestratorRef ?? params.existing.orchestratorRef,
    refNumber: params.resolvedRef,
    reviewFamily:
      params.nextReviewFamily ??
      preferredReview?.family ??
      params.existing.reviewFamily,
    reviewModel:
      params.input.reviewModel ??
      preferredReview?.model ??
      params.existing.reviewModel,
    round: params.round,
    shadowDecision:
      params.input.shadowDecision ?? params.existing.shadowDecision,
    status: params.finalStatus,
    summary:
      params.existing.kind === "skills" &&
      (params.finalStatus === "running" || params.finalStatus === "queued")
        ? params.existing.summary
        : (params.input.summary ?? params.existing.summary),
    updatedAt: params.nowIso,
  };
}

function resolveSkillsReport(
  tx: SyncStoreTx,
  job: AgentLedgerRecord,
  input: JobsReportInput
): JobsReportInput {
  if (
    job.kind !== "skills" ||
    input.outcome !== "pr_opened" ||
    input.refNumber === undefined ||
    input.headSha === undefined
  ) {
    return input;
  }
  const prior = tx
    .listLedgerJobs()
    .find(
      (row) =>
        row.id !== job.id &&
        row.repo === job.repo &&
        row.kind === job.kind &&
        row.refNumber === input.refNumber &&
        row.headSha === input.headSha &&
        (row.status === "needs_review" || row.status === "done")
    );
  if (prior === undefined) {
    return input;
  }
  return {
    claimToken: input.claimToken,
    id: job.id,
    outcome: "done",
    summary: `Reused PR #${String(input.refNumber)} at ${input.headSha}, tracked by ${prior.id}`,
  };
}

function applyJobReportSync(params: {
  readonly generatedReviewId: string;
  readonly input: JobsReportInput;
  readonly maxAttempts: number;
  readonly maxRounds: number;
  readonly nowMs: number;
  readonly tx: SyncStoreTx;
}): Result.Result<
  JobsReportOutput,
  NestorNotFoundError | NestorValidationError | NestorInvariantError
> {
  const existingResult = validateReportTarget(
    params.tx.getLedgerJob(params.input.id),
    params.input
  );
  if (Result.isFailure(existingResult)) {
    return Result.fail(existingResult.failure);
  }

  const existing = existingResult.success;
  const input = resolveSkillsReport(params.tx, existing, params.input);
  const nextReviewFamily = input.reviewFamily ?? existing.reviewFamily;
  const transitioned = evaluateJobReportTransition({
    attempts: existing.attempts,
    claimToken: existing.claimToken,
    currentStatus: existing.status,
    implFamily: existing.implFamily,
    maxAttempts: params.maxAttempts,
    maxRounds: params.maxRounds,
    outcome: input.outcome,
    reviewFamily: nextReviewFamily,
    round: existing.round,
  });

  const finalStatus: JobStatus =
    input.outcome === "changes_requested" &&
    existing.round > params.maxRounds &&
    transitioned.status === "queued"
      ? "blocked"
      : transitioned.status;

  const nowIso = isoFromMillis(params.nowMs);
  const resolvedRef = input.refNumber ?? existing.refNumber;
  const resolvedSha = input.headSha ?? existing.headSha;
  const modelsConfig = parseModelsConfig(
    params.tx.getRuntimeConfig("models")?.value ?? null
  );
  const schedulesConfig = parseSchedulesConfig(
    params.tx.getRuntimeConfig("schedules")?.value ?? null
  );
  const runningLeaseDurationMs =
    schedulesConfig.leaseDurationSeconds === undefined
      ? DEFAULT_LEASE_DURATION_MS
      : schedulesConfig.leaseDurationSeconds * 1000;
  const runningLeaseUntilIso = isoFromMillis(
    params.nowMs + runningLeaseDurationMs
  );

  const updated = params.tx.updateLedgerJobReport(
    buildReportUpdatePayload({
      existing,
      finalStatus,
      input,
      modelsConfig,
      nextReviewFamily,
      nowIso,
      resolvedRef,
      resolvedSha,
      round: transitioned.round,
      runningLeaseUntilIso,
    })
  );

  if (updated === null) {
    return Result.fail(
      NestorValidationErrorSchema.make({
        message: `Concurrent lease change invalidated report for job "${input.id}".`,
      })
    );
  }

  const nextJobResult = enqueueFollowupReviewSync({
    existing,
    generatedReviewId: params.generatedReviewId,
    input,
    modelsConfig,
    nowIso,
    resolvedRef,
    resolvedSha,
    round: updated.round,
    tx: params.tx,
  });
  if (Result.isFailure(nextJobResult)) {
    return Result.fail(nextJobResult.failure);
  }

  return Result.succeed({
    id: updated.id,
    nextJobId:
      input.outcome === "quota_limit" && updated.status === "queued"
        ? updated.id
        : nextJobResult.success,
    round: updated.round,
    status: updated.status,
  });
}

/**
 * Report progress or terminal outcome for a claimed job, verifying `claimToken`,
 * enforcing `max_rounds = 2 -> blocked` and `review_family !== impl_family`,
 * and enqueueing cross-model review jobs when PRs enter `needs_review`.
 */
export function reportJobOutcome(
  input: JobsReportInput,
  options: ReportOptions = {}
): Effect.Effect<
  JobsReportOutput,
  | NestorStorageError
  | NestorNotFoundError
  | NestorValidationError
  | NestorInvariantError,
  NestorStore | ClaimTokenGenerator
> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const maxRounds = options.maxRounds ?? DEFAULT_MAX_ROUNDS;

  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const tokenGen = yield* ClaimTokenGenerator;
    const nowMs = yield* Clock.currentTimeMillis;
    const generatedReviewId = yield* tokenGen.nextToken();

    const txOutcome = yield* store.withSyncTx((tx) =>
      applyJobReportSync({
        generatedReviewId,
        input,
        maxAttempts,
        maxRounds,
        nowMs,
        tx,
      })
    );

    if (Result.isFailure(txOutcome)) {
      return yield* Effect.fail(txOutcome.failure);
    }
    return txOutcome.success;
  });
}

/**
 * Approve an untrusted external-author issue waiting in `needs_review`, moving it to
 * `queued` with an explicit execution profile (`restricted_untrusted` by default).
 */
export function approveExternalIssueJob(
  input: JobsApproveInput,
  options: ReportOptions = {}
): Effect.Effect<
  JobsApproveOutput,
  | NestorStorageError
  | NestorNotFoundError
  | NestorValidationError
  | NestorInvariantError,
  NestorStore
> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const maxRounds = options.maxRounds ?? DEFAULT_MAX_ROUNDS;

  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const nowMs = yield* Clock.currentTimeMillis;
    const nowIso = isoFromMillis(nowMs);
    const executionProfile = input.executionProfile ?? "restricted_untrusted";

    const txOutcome = yield* store.withSyncTx(
      (
        tx
      ): Result.Result<
        JobsApproveOutput,
        NestorNotFoundError | NestorValidationError | NestorInvariantError
      > => {
        const existing = tx.getLedgerJob(input.id);
        if (existing === null) {
          return Result.fail(
            NestorNotFoundErrorSchema.make({
              id: input.id,
              resource: "agent_ledger",
            })
          );
        }
        if (existing.kind !== "issue") {
          return Result.fail(
            NestorValidationErrorSchema.make({
              message: `Refusing approval for job "${input.id}": only external issue jobs can be approved via jobs.approve (got kind="${existing.kind}").`,
            })
          );
        }
        if (existing.status !== "needs_review") {
          return Result.fail(
            NestorValidationErrorSchema.make({
              message: `Job "${input.id}" has status "${existing.status}" and cannot be approved (expected "needs_review").`,
            })
          );
        }
        const issueTrust = parseIssueTrustMetadata(existing.classifierJson);
        if (issueTrust === null || issueTrust.authorTrust !== "external") {
          return Result.fail(
            NestorValidationErrorSchema.make({
              message: `Job "${input.id}" does not carry external-author issue trust metadata.`,
            })
          );
        }

        const transitionEval = evaluateJobApproveTransition({
          attempts: existing.attempts,
          currentStatus: existing.status,
          maxAttempts,
          maxRounds,
          round: existing.round,
        });
        if (!transitionEval.accepted) {
          return Result.fail(
            NestorInvariantErrorSchema.make({
              message: `Refusing approval for job "${input.id}": attempts=${String(existing.attempts)}/${String(maxAttempts)}, round=${String(existing.round)}/${String(maxRounds)}.`,
            })
          );
        }

        const classifierJson = buildApprovedIssueClassifierJson({
          approvedAt: nowIso,
          executionProfile,
          existingJson: existing.classifierJson,
          note: input.note,
          trust: issueTrust,
        });
        const baseSummary =
          existing.summary ?? `Issue #${existing.refNumber ?? 0}`;
        const updatedSummary = `${baseSummary} [owner-approved: ${executionProfile}]`;

        const updated = tx.approveExternalIssueJob({
          classifierJson,
          digestSeenAt: nowIso,
          id: existing.id,
          summary: updatedSummary,
          updatedAt: nowIso,
        });
        if (updated === null) {
          return Result.fail(
            NestorValidationErrorSchema.make({
              message: `Concurrent status change invalidated approval for job "${input.id}".`,
            })
          );
        }
        return Result.succeed({
          approvedAt: nowIso,
          executionProfile,
          id: updated.id,
          status: updated.status,
        });
      }
    );

    if (Result.isFailure(txOutcome)) {
      return yield* Effect.fail(txOutcome.failure);
    }
    return txOutcome.success;
  });
}

export function getRuntimeConfig(
  input: ConfigGetInput
): Effect.Effect<ConfigGetOutput, NestorStorageError, NestorStore> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const entries = yield* store.withSyncTx((tx) => {
      if (input.key !== undefined) {
        const entry = tx.getRuntimeConfig(input.key);
        return entry === null ? [] : [entry];
      }
      return tx.listRuntimeConfig();
    });
    return { entries };
  });
}

/**
 * Update `runtime_config[key]` inside SQLite and immediately reschedule the Durable Object
 * `alarm()` without redeploy whenever `key === "schedules"`.
 */
export function setRuntimeConfig(
  input: ConfigSetInput
): Effect.Effect<
  ConfigSetOutput,
  NestorStorageError | NestorValidationError,
  NestorStore | NestorAlarmScheduler
> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const scheduler = yield* NestorAlarmScheduler;
    const nowMs = yield* Clock.currentTimeMillis;

    const validatedSchedules = yield* Effect.try({
      catch: (cause) =>
        NestorValidationErrorSchema.make({
          message: `Invalid ${input.key} config payload: ${cause instanceof Error ? cause.message : String(cause)}`,
        }),
      try: () =>
        input.key === "schedules" ? parseSchedulesConfig(input.value) : null,
    });

    if (input.key === "models") {
      yield* Effect.try({
        catch: (cause) =>
          NestorValidationErrorSchema.make({
            message: `Invalid models config payload: ${cause instanceof Error ? cause.message : String(cause)}`,
          }),
        try: () => parseModelsConfig(input.value),
      });
    }

    if (input.key === "conventions") {
      yield* Effect.try({
        catch: (cause) =>
          NestorValidationErrorSchema.make({
            message: `Invalid conventions config payload: ${cause instanceof Error ? cause.message : String(cause)}`,
          }),
        try: () => parseConventionsConfig(input.value),
      });
    }

    const updatedAt = isoFromMillis(nowMs);
    const saved = yield* store.withSyncTx((tx) =>
      tx.upsertRuntimeConfig({
        key: input.key,
        updatedAt,
        value: input.value,
      })
    );

    if (validatedSchedules !== null) {
      const nextAlarmAt = computeNextAlarmMillis(nowMs, validatedSchedules);
      yield* scheduler.scheduleAlarm(nextAlarmAt);
    }

    return {
      key: saved.key,
      updatedAt: saved.updatedAt,
      value: saved.value,
    };
  });
}

/**
 * Execute the Durable Object's scheduled alarm handler step: recover expired leases
 * synchronously and reschedule the next `alarm()` from `runtime_config['schedules']`.
 */
export function runScheduledLeaseReaper(
  options: {
    readonly maxAttempts?: number;
    readonly cursor?: ScheduleCursorState;
  } = {}
): Effect.Effect<
  {
    readonly nextAlarmMillis: number;
    readonly recovery: LeaseRecoveryResult;
    readonly schedules: SchedulesConfig;
    readonly nowMs: number;
  },
  NestorStorageError,
  NestorStore | NestorAlarmScheduler
> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const scheduler = yield* NestorAlarmScheduler;
    const nowMs = yield* Clock.currentTimeMillis;

    const outcome = yield* store.withSyncTx((tx) => {
      const recovery = reapExpiredLeasesSync(tx, nowMs, maxAttempts);
      const schedulesEntry = tx.getRuntimeConfig("schedules");
      const schedules = parseSchedulesConfig(schedulesEntry?.value ?? null);
      const nextAlarmMillis = computeNextAlarmMillis(
        nowMs,
        schedules,
        options.cursor
      );
      return { nextAlarmMillis, recovery, schedules, nowMs };
    });

    yield* scheduler.scheduleAlarm(outcome.nextAlarmMillis);
    return outcome;
  });
}

function unconfiguredOperation(
  method: string
): Effect.Effect<never, NestorStorageError> {
  return Effect.fail(
    NestorStorageErrorSchema.make({
      reason: `NestorControlPlane.${method} is wired in a later stack layer.`,
    })
  );
}

/** Control-plane layer wiring jobs.claim, jobs.report, config.get, and config.set to DO storage. */
export const queueControlPlaneLayer: Layer.Layer<
  NestorControlPlane,
  never,
  NestorStore | NestorAlarmScheduler | ClaimTokenGenerator
> = Layer.effect(
  NestorControlPlane,
  Effect.gen(function* () {
    const store = yield* NestorStore;
    const alarmScheduler = yield* NestorAlarmScheduler;
    const tokenGenerator = yield* ClaimTokenGenerator;
    const depsLayer = Layer.mergeAll(
      Layer.succeed(NestorStore, store),
      Layer.succeed(NestorAlarmScheduler, alarmScheduler),
      Layer.succeed(ClaimTokenGenerator, tokenGenerator)
    );

    return NestorControlPlane.of({
      complianceAudit: () => Effect.succeed({ items: [] }),
      configGet: (input) =>
        getRuntimeConfig(input).pipe(Effect.provide(depsLayer)),
      configSet: (input) =>
        setRuntimeConfig(input).pipe(Effect.provide(depsLayer)),
      digestAck: () => unconfiguredOperation("digestAck"),
      digestGet: () => Effect.succeed({ projects: [], totalItems: 0 }),
      inventoryList: () => Effect.succeed({ items: [] }),
      inventorySync: () => unconfiguredOperation("inventorySync"),
      jobsApprove: (input) =>
        approveExternalIssueJob(input).pipe(Effect.provide(depsLayer)),
      jobsClaim: (input) => claimNextJob(input).pipe(Effect.provide(depsLayer)),
      jobsReport: (input) =>
        reportJobOutcome(input).pipe(Effect.provide(depsLayer)),
      metricsCollect: () => unconfiguredOperation("metricsCollect"),
      metricsOverview: () =>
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
      policySet: () => unconfiguredOperation("policySet"),
      sweepRun: () => unconfiguredOperation("sweepRun"),
    });
  })
);

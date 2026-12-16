import { Option, Schema } from "effect";

import {
  checkReadyPreconditions,
  isSensitiveFilePath,
} from "./automerge-policy.ts";
import type { DeterministicPrPolicyOutcome } from "./automerge-policy.ts";
import { RenovateBatchContextSchema } from "./contracts.ts";
import type {
  AgentLedgerRecord,
  RenovateBatchContext,
  RenovateBatchItem,
} from "./contracts.ts";
import type { GitHubPullRequestSummary } from "./github.ts";

export interface RenovateBatchSpec {
  readonly context: RenovateBatchContext;
  readonly fingerprint: string;
  readonly idempotencyKey: string;
  readonly summary: string;
}

const ACTIVE_LEDGER_STATUSES = new Set<AgentLedgerRecord["status"]>([
  "queued",
  "claimed",
  "running",
]);

const IN_FLIGHT_LEDGER_STATUSES = new Set<AgentLedgerRecord["status"]>([
  "claimed",
  "running",
]);

const PENDING_CHECKS_STATES = new Set(["PENDING", "EXPECTED"]);

const RenovateBatchEnvelopeSchema = Schema.Struct({
  renovateBatch: RenovateBatchContextSchema,
});

// BOUNDARY: Decode persisted classifier_json Renovate batch payload before dispatching laptop jobs.
const decodeRenovateBatchEnvelope = Schema.decodeUnknownOption(
  RenovateBatchEnvelopeSchema
);

// BOUNDARY: Encode { renovateBatch } envelope and decode as Schema.JsonObject for SQLite persistence.
const encodeRenovateBatchEnvelopeJson = Schema.encodeUnknownSync(
  Schema.fromJsonString(RenovateBatchEnvelopeSchema)
);
const decodeJsonObjectFromString = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.JsonObject)
);

function buildBatchKeyPrefix(repo: string): string {
  return `${repo}:renovate-batch:`;
}

export function isPendingRoutineRenovatePr(
  pr: GitHubPullRequestSummary,
  policyOutcome: DeterministicPrPolicyOutcome
): boolean {
  return (
    policyOutcome.kind === "renovate" &&
    policyOutcome.prClass === "renovate_routine" &&
    policyOutcome.outcome === "needs_review" &&
    !pr.isDraft &&
    pr.checksState !== null &&
    PENDING_CHECKS_STATES.has(pr.checksState) &&
    pr.mergeable !== "CONFLICTING" &&
    !pr.hasUnresolvedReviewThreads &&
    !pr.files.some(isSensitiveFilePath)
  );
}

export function isBlockedRenovatePr(
  pr: GitHubPullRequestSummary,
  policyOutcome: DeterministicPrPolicyOutcome
): boolean {
  if (
    policyOutcome.kind !== "renovate" ||
    policyOutcome.outcome !== "needs_review" ||
    checkReadyPreconditions(pr) === null
  ) {
    return false;
  }
  return !isPendingRoutineRenovatePr(pr, policyOutcome);
}

/** Project a blocked Renovate PR summary and policy outcome into a batch item. */
export function toRenovateBatchItem(
  pr: GitHubPullRequestSummary,
  policyOutcome: DeterministicPrPolicyOutcome
): RenovateBatchItem {
  return {
    checksState: pr.checksState,
    headRefName: pr.headRefName,
    headRefOid: pr.headRefOid,
    isMajor: policyOutcome.prClass === "renovate_major",
    mergeable: pr.mergeable,
    number: pr.number,
    reason: policyOutcome.reason,
    title: pr.title,
  };
}

/**
 * Build a deterministic, idempotent Renovate batch spec sorted by PR number so
 * duplicate sweeps over the same blocked PR/head set produce the same key.
 */
export function buildRenovateBatchSpec(
  repo: string,
  items: readonly RenovateBatchItem[]
): RenovateBatchSpec {
  const sorted = [...items].toSorted(
    (left, right) => left.number - right.number
  );
  const fingerprint = sorted
    .map((item) => `${String(item.number)}@${item.headRefOid}`)
    .join(",");
  const prRefs = sorted.map((item) => `#${String(item.number)}`).join(", ");
  const idempotencyKey = `${buildBatchKeyPrefix(repo)}${fingerprint}`;
  const countLabel =
    sorted.length === 1
      ? "1 blocked Renovate PR"
      : `${String(sorted.length)} blocked Renovate PRs`;
  return {
    context: {
      fingerprint,
      prs: sorted,
    },
    fingerprint,
    idempotencyKey,
    summary: `Resolve ${countLabel} (${prRefs}) in one dedicated Renovate session`,
  };
}

/** Serialize a RenovateBatchContext into `agent_ledger.classifier_json`. */
export function encodeRenovateBatchMetadata(
  context: RenovateBatchContext
): Schema.JsonObject {
  const serialized = encodeRenovateBatchEnvelopeJson({
    renovateBatch: context,
  });
  return decodeJsonObjectFromString(serialized);
}

/** Decode persisted `agent_ledger.classifier_json` back into RenovateBatchContext when present. */
export function parseRenovateBatchMetadata(
  classifierJson: Schema.JsonObject | null
): RenovateBatchContext | null {
  if (classifierJson === null) {
    return null;
  }
  const decoded = decodeRenovateBatchEnvelope(classifierJson);
  return Option.isSome(decoded) ? decoded.value.renovateBatch : null;
}

export const SUPERSEDED_RENOVATE_BATCH_PREFIX =
  "Superseded stale Renovate batch";

/**
 * Enforce at most one active (`queued`, `claimed`, or `running`) dedicated
 * Renovate batch session per repository.
 */
export function hasActiveRenovateBatchJob(
  ledgerRows: readonly AgentLedgerRecord[],
  repo: string
): boolean {
  const prefix = buildBatchKeyPrefix(repo);
  return ledgerRows.some(
    (row) =>
      row.repo === repo &&
      row.kind === "renovate" &&
      row.idempotencyKey.startsWith(prefix) &&
      ACTIVE_LEDGER_STATUSES.has(row.status)
  );
}

/** Return true when a Renovate batch session is already claimed or running for the repository. */
export function hasInFlightRenovateBatchJob(
  ledgerRows: readonly AgentLedgerRecord[],
  repo: string
): boolean {
  const prefix = buildBatchKeyPrefix(repo);
  return ledgerRows.some(
    (row) =>
      row.repo === repo &&
      row.kind === "renovate" &&
      row.idempotencyKey.startsWith(prefix) &&
      IN_FLIGHT_LEDGER_STATUSES.has(row.status)
  );
}

/** Return all unclaimed queued Renovate batch jobs for the repository. */
export function findQueuedRenovateBatchJobs(
  ledgerRows: readonly AgentLedgerRecord[],
  repo: string
): readonly AgentLedgerRecord[] {
  const prefix = buildBatchKeyPrefix(repo);
  return ledgerRows.filter(
    (row) =>
      row.repo === repo &&
      row.kind === "renovate" &&
      row.idempotencyKey.startsWith(prefix) &&
      row.status === "queued"
  );
}

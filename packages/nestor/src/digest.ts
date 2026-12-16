import { Clock, DateTime, Effect } from "effect";

import type {
  AgentLedgerRecord,
  DigestAckInput,
  DigestAckOutput,
  DigestGetInput,
  DigestGetOutput,
  DigestItem,
  NestorStorageError,
  ProjectDigestGroup,
} from "./contracts.ts";
import {
  SUPERSEDED_RENOVATE_BATCH_PREFIX,
  parseRenovateBatchMetadata,
} from "./renovate-batch.ts";
import { NestorStore } from "./store.ts";

type DigestBucket = "pending" | "shipped" | "worthReview" | "blocked";

function toDigestItem(record: AgentLedgerRecord): DigestItem {
  const item = {
    headSha: record.headSha,
    id: record.id,
    implModel: record.implModel,
    kind: record.kind,
    orchestratorRef: record.orchestratorRef,
    refNumber: record.refNumber,
    repo: record.repo,
    reviewModel: record.reviewModel,
    shadowDecision: record.shadowDecision,
    status: record.status,
    summary: record.summary,
    updatedAt: record.updatedAt,
  };
  const batch =
    record.kind === "renovate"
      ? parseRenovateBatchMetadata(record.classifierJson)
      : null;
  return batch === null
    ? item
    : {
        ...item,
        batchRefs: batch.prs.map(({ number, headRefOid }) => ({
          number,
          headRefOid,
        })),
      };
}

const DIGEST_BUCKET_BY_STATUS: Readonly<
  Record<AgentLedgerRecord["status"], DigestBucket>
> = {
  automerged: "shipped",
  blocked: "blocked",
  claimed: "pending",
  done: "shipped",
  failed: "blocked",
  needs_review: "worthReview",
  queued: "pending",
  released: "shipped",
  running: "pending",
};

function classifyDigestBucket(
  status: AgentLedgerRecord["status"]
): DigestBucket {
  return DIGEST_BUCKET_BY_STATUS[status];
}

function isInternalDocsCheckObservation(row: AgentLedgerRecord): boolean {
  return (
    row.kind === "docs" &&
    row.idempotencyKey.startsWith(`${row.repo}:docs-check:`)
  );
}

function isSupersededRenovateBatch(row: AgentLedgerRecord): boolean {
  return (
    row.kind === "renovate" &&
    row.status === "done" &&
    row.idempotencyKey.startsWith(`${row.repo}:renovate-batch:`) &&
    (row.summary ?? "").startsWith(SUPERSEDED_RENOVATE_BATCH_PREFIX)
  );
}

export function getProjectDigest(
  input: DigestGetInput
): Effect.Effect<DigestGetOutput, NestorStorageError, NestorStore> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const rows = yield* store.withSyncTx((tx) =>
      input.includeSeen === true
        ? tx.listLedgerJobs()
        : tx.listUnseenDigestJobs()
    );

    const grouped = new Map<
      string,
      {
        readonly blocked: DigestItem[];
        readonly pending: DigestItem[];
        readonly shipped: DigestItem[];
        readonly worthReview: DigestItem[];
      }
    >();

    for (const row of rows) {
      if (input.repo !== undefined && row.repo !== input.repo) {
        continue;
      }
      if (
        isInternalDocsCheckObservation(row) ||
        isSupersededRenovateBatch(row)
      ) {
        continue;
      }
      const bucket = classifyDigestBucket(row.status);
      if (bucket === "pending" && input.includePending !== true) {
        continue;
      }
      let projectGroup = grouped.get(row.repo);
      if (projectGroup === undefined) {
        projectGroup = {
          pending: [],
          blocked: [],
          shipped: [],
          worthReview: [],
        };
        grouped.set(row.repo, projectGroup);
      }
      projectGroup[bucket].push(toDigestItem(row));
    }

    const projects: ProjectDigestGroup[] = [...grouped.entries()]
      .toSorted(([leftRepo], [rightRepo]) => leftRepo.localeCompare(rightRepo))
      .map(([repo, buckets]) => {
        const group = {
          blocked: buckets.blocked,
          repo,
          shipped: buckets.shipped,
          worthReview: buckets.worthReview,
        };
        return input.includePending === true
          ? { ...group, pending: buckets.pending }
          : group;
      });

    const totalItems = projects.reduce(
      (sum, project) =>
        sum +
        project.shipped.length +
        (project.pending?.length ?? 0) +
        project.worthReview.length +
        project.blocked.length,
      0
    );

    return { projects, totalItems };
  });
}

/** Acknowledge per-project digest items by ID list, repo slug, or all unseen items. */
export function ackProjectDigest(
  input: DigestAckInput
): Effect.Effect<DigestAckOutput, NestorStorageError, NestorStore> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const nowMs = yield* Clock.currentTimeMillis;
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

    const acknowledged = yield* store.withSyncTx((tx) => {
      if (input.ids !== undefined && input.ids.length > 0) {
        const updatedIds = new Set<string>();
        for (const id of input.ids) {
          for (const acked of tx.ackDigestJob(id, nowIso, nowIso)) {
            updatedIds.add(acked);
          }
        }
        return updatedIds.size;
      }
      if (input.repo !== undefined) {
        return tx.ackDigestJobsByRepo(input.repo, nowIso, nowIso).length;
      }
      return tx.ackAllDigestJobs(nowIso, nowIso).length;
    });

    return { acknowledged };
  });
}

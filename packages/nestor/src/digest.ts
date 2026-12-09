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
import { NestorStore } from "./store.ts";

type DigestBucket = "shipped" | "worthReview" | "blocked";

function toDigestItem(record: AgentLedgerRecord): DigestItem {
  return {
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
}

const DIGEST_BUCKET_BY_STATUS: Readonly<
  Record<AgentLedgerRecord["status"], DigestBucket | null>
> = {
  automerged: "shipped",
  blocked: "blocked",
  claimed: null,
  done: "shipped",
  failed: "blocked",
  needs_review: "worthReview",
  queued: null,
  released: "shipped",
  running: null,
};

function classifyDigestBucket(
  status: AgentLedgerRecord["status"]
): DigestBucket | null {
  return DIGEST_BUCKET_BY_STATUS[status];
}

function isInternalDocsCheckObservation(row: AgentLedgerRecord): boolean {
  return (
    row.kind === "docs" &&
    row.idempotencyKey.startsWith(`${row.repo}:docs-check:`)
  );
}

/**
 * Build per-project digest grouped into `shipped`, `worthReview`, and `blocked`,
 * strictly omitting silent projects with zero reportable items.
 */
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
        readonly shipped: DigestItem[];
        readonly worthReview: DigestItem[];
      }
    >();

    for (const row of rows) {
      if (input.repo !== undefined && row.repo !== input.repo) {
        continue;
      }
      if (isInternalDocsCheckObservation(row)) {
        continue;
      }
      const bucket = classifyDigestBucket(row.status);
      if (bucket === null) {
        continue;
      }
      let projectGroup = grouped.get(row.repo);
      if (projectGroup === undefined) {
        projectGroup = { blocked: [], shipped: [], worthReview: [] };
        grouped.set(row.repo, projectGroup);
      }
      projectGroup[bucket].push(toDigestItem(row));
    }

    const projects: ProjectDigestGroup[] = [...grouped.entries()]
      .filter(
        ([, buckets]) =>
          buckets.shipped.length > 0 ||
          buckets.worthReview.length > 0 ||
          buckets.blocked.length > 0
      )
      .toSorted(([leftRepo], [rightRepo]) => leftRepo.localeCompare(rightRepo))
      .map(([repo, buckets]) => ({
        blocked: buckets.blocked,
        repo,
        shipped: buckets.shipped,
        worthReview: buckets.worthReview,
      }));

    const totalItems = projects.reduce(
      (sum, project) =>
        sum +
        project.shipped.length +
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

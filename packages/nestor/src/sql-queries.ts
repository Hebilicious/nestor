import type { SyncClientFor } from "reylo";

import ackAllDigestJobsQuery from "./sql/ack_all_digest_jobs.sql";
import ackDigestJobQuery from "./sql/ack_digest_job.sql";
import ackDigestJobsByRepoQuery from "./sql/ack_digest_jobs_by_repo.sql";
import enqueueLedgerJobQuery from "./sql/enqueue_ledger_job.sql";
import failExpiredLeasesQuery from "./sql/fail_expired_leases.sql";
import findNextQueuedJobQuery from "./sql/find_next_queued_job.sql";
import findNextQueuedJobByRepoQuery from "./sql/find_next_queued_job_by_repo.sql";
import getLedgerJobQuery from "./sql/get_ledger_job.sql";
import getLedgerJobByKeyQuery from "./sql/get_ledger_job_by_key.sql";
import getRepoPolicyQuery from "./sql/get_repo_policy.sql";
import getRepoSnapshotQuery from "./sql/get_repo_snapshot.sql";
import getRuntimeConfigQuery from "./sql/get_runtime_config.sql";
import listLedgerJobsQuery from "./sql/list_ledger_jobs.sql";
import listMetricSnapshotsQuery from "./sql/list_metric_snapshots.sql";
import listMetricSnapshotsByRepoQuery from "./sql/list_metric_snapshots_by_repo.sql";
import listRepoPoliciesQuery from "./sql/list_repo_policies.sql";
import listRepoPoliciesByTierQuery from "./sql/list_repo_policies_by_tier.sql";
import listRepoSnapshotsQuery from "./sql/list_repo_snapshots.sql";
import listRuntimeConfigQuery from "./sql/list_runtime_config.sql";
import listUnseenDigestJobsQuery from "./sql/list_unseen_digest_jobs.sql";
import markJobClaimedQuery from "./sql/mark_job_claimed.sql";
import requeueExpiredLeasesQuery from "./sql/requeue_expired_leases.sql";
import updateLedgerJobReportQuery from "./sql/update_ledger_job_report.sql";
import upsertLedgerObservationQuery from "./sql/upsert_ledger_observation.sql";
import upsertMetricSnapshotQuery from "./sql/upsert_metric_snapshot.sql";
import upsertRepoPolicyQuery from "./sql/upsert_repo_policy.sql";
import upsertRepoSnapshotQuery from "./sql/upsert_repo_snapshot.sql";
import upsertRuntimeConfigQuery from "./sql/upsert_runtime_config.sql";

export interface RepoPolicyRow {
  readonly blueprint: string | null;
  readonly docs_repo: string | null;
  readonly enabled: number;
  readonly overrides_json: string;
  readonly readme_template: string | null;
  readonly repo: string;
  readonly tier: string;
  readonly updated_at: string;
}

export interface RepoSnapshotRow {
  readonly compliance_json: string;
  readonly default_branch: string;
  readonly is_archived: number;
  readonly is_moonrepo: number;
  readonly latest_release: string | null;
  readonly open_issues: number;
  readonly open_prs: number;
  readonly packages_json: string;
  readonly repo: string;
  readonly stars: number;
  readonly synced_at: string;
}

export interface MetricSnapshotRow {
  readonly breakdown_json: string;
  readonly clones_1d: number;
  readonly downloads_1d: number;
  readonly downloads_30d: number;
  readonly open_issues: number;
  readonly open_prs: number;
  readonly repo: string;
  readonly snapshot_date: string;
  readonly stars: number;
  readonly views_1d: number;
}

export interface AgentLedgerRow {
  readonly attempts: number;
  readonly claim_token: string | null;
  readonly claimed_until: string | null;
  readonly classifier_json: string | null;
  readonly created_at: string;
  readonly digest_seen_at: string | null;
  readonly head_sha: string | null;
  readonly id: string;
  readonly idempotency_key: string;
  readonly impl_family: string | null;
  readonly impl_model: string | null;
  readonly kind: string;
  readonly orchestrator: string | null;
  readonly orchestrator_ref: string | null;
  readonly ref_number: number | null;
  readonly repo: string;
  readonly review_family: string | null;
  readonly review_model: string | null;
  readonly round: number;
  readonly shadow_decision: string | null;
  readonly status: string;
  readonly summary: string | null;
  readonly updated_at: string;
}

export interface RuntimeConfigRow {
  readonly key: string;
  readonly updated_at: string;
  readonly value_json: string;
}

export interface IdRow {
  readonly id: string;
}

export interface UpsertRepoPolicySqlParams {
  readonly blueprint: string | null;
  readonly docs_repo: string | null;
  readonly enabled: number;
  readonly overrides_json: string;
  readonly readme_template: string | null;
  readonly repo: string;
  readonly tier: string;
  readonly updated_at: string;
}

export interface UpsertRepoSnapshotSqlParams {
  readonly compliance_json: string;
  readonly default_branch: string;
  readonly is_archived: number;
  readonly is_moonrepo: number;
  readonly latest_release: string | null;
  readonly open_issues: number;
  readonly open_prs: number;
  readonly packages_json: string;
  readonly repo: string;
  readonly stars: number;
  readonly synced_at: string;
}

export interface UpsertMetricSnapshotSqlParams {
  readonly breakdown_json: string;
  readonly clones_1d: number;
  readonly downloads_1d: number;
  readonly downloads_30d: number;
  readonly open_issues: number;
  readonly open_prs: number;
  readonly repo: string;
  readonly snapshot_date: string;
  readonly stars: number;
  readonly views_1d: number;
}

export interface EnqueueLedgerJobSqlParams {
  readonly attempts: number;
  readonly claim_token: string | null;
  readonly claimed_until: string | null;
  readonly classifier_json: string | null;
  readonly created_at: string;
  readonly digest_seen_at: string | null;
  readonly head_sha: string | null;
  readonly id: string;
  readonly idempotency_key: string;
  readonly impl_family: string | null;
  readonly impl_model: string | null;
  readonly kind: string;
  readonly orchestrator: string | null;
  readonly orchestrator_ref: string | null;
  readonly ref_number: number | null;
  readonly repo: string;
  readonly review_family: string | null;
  readonly review_model: string | null;
  readonly round: number;
  readonly shadow_decision: string | null;
  readonly status: string;
  readonly summary: string | null;
  readonly updated_at: string;
}

export interface MarkJobClaimedSqlParams {
  readonly claim_token: string;
  readonly claimed_until: string;
  readonly id: string;
  readonly impl_family: string;
  readonly impl_model: string;
  readonly orchestrator: string;
  readonly review_family: string;
  readonly review_model: string;
  readonly updated_at: string;
}

export interface ExpiredLeaseSqlParams {
  readonly max_attempts: number;
  readonly now_iso: string;
  readonly updated_at: string;
}

export interface UpdateLedgerJobReportSqlParams {
  readonly claim_token: string | null;
  readonly claimed_until: string | null;
  readonly classifier_json: string | null;
  readonly expected_claim_token: string;
  readonly head_sha: string | null;
  readonly id: string;
  readonly orchestrator_ref: string | null;
  readonly ref_number: number | null;
  readonly review_family: string | null;
  readonly review_model: string | null;
  readonly round: number;
  readonly shadow_decision: string | null;
  readonly status: string;
  readonly summary: string | null;
  readonly updated_at: string;
}

export interface UpsertRuntimeConfigSqlParams {
  readonly key: string;
  readonly updated_at: string;
  readonly value_json: string;
}

export function runUpsertRepoPolicy(
  client: SyncClientFor<"sqlite">,
  params: UpsertRepoPolicySqlParams
): RepoPolicyRow {
  return upsertRepoPolicyQuery.runSync(client, params);
}

export function runGetRepoPolicy(
  client: SyncClientFor<"sqlite">,
  repo: string
): RepoPolicyRow | null {
  return getRepoPolicyQuery.runSync(client, { repo });
}

export function runListRepoPolicies(
  client: SyncClientFor<"sqlite">
): readonly RepoPolicyRow[] {
  return listRepoPoliciesQuery.runSync(client);
}

export function runListRepoPoliciesByTier(
  client: SyncClientFor<"sqlite">,
  tier: string
): readonly RepoPolicyRow[] {
  return listRepoPoliciesByTierQuery.runSync(client, { tier });
}

export function runUpsertRepoSnapshot(
  client: SyncClientFor<"sqlite">,
  params: UpsertRepoSnapshotSqlParams
): RepoSnapshotRow {
  return upsertRepoSnapshotQuery.runSync(client, params);
}

export function runGetRepoSnapshot(
  client: SyncClientFor<"sqlite">,
  repo: string
): RepoSnapshotRow | null {
  return getRepoSnapshotQuery.runSync(client, { repo });
}

export function runListRepoSnapshots(
  client: SyncClientFor<"sqlite">
): readonly RepoSnapshotRow[] {
  return listRepoSnapshotsQuery.runSync(client);
}

export function runUpsertMetricSnapshot(
  client: SyncClientFor<"sqlite">,
  params: UpsertMetricSnapshotSqlParams
): MetricSnapshotRow {
  return upsertMetricSnapshotQuery.runSync(client, params);
}

export function runListMetricSnapshots(
  client: SyncClientFor<"sqlite">
): readonly MetricSnapshotRow[] {
  return listMetricSnapshotsQuery.runSync(client);
}

export function runListMetricSnapshotsByRepo(
  client: SyncClientFor<"sqlite">,
  repo: string
): readonly MetricSnapshotRow[] {
  return listMetricSnapshotsByRepoQuery.runSync(client, { repo });
}

export function runEnqueueLedgerJob(
  client: SyncClientFor<"sqlite">,
  params: EnqueueLedgerJobSqlParams
): AgentLedgerRow {
  return enqueueLedgerJobQuery.runSync(client, params);
}

export function runUpsertLedgerObservation(
  client: SyncClientFor<"sqlite">,
  params: EnqueueLedgerJobSqlParams
): AgentLedgerRow {
  return upsertLedgerObservationQuery.runSync(client, params);
}

export function runGetLedgerJob(
  client: SyncClientFor<"sqlite">,
  id: string
): AgentLedgerRow | null {
  return getLedgerJobQuery.runSync(client, { id });
}

export function runGetLedgerJobByKey(
  client: SyncClientFor<"sqlite">,
  idempotencyKey: string
): AgentLedgerRow | null {
  return getLedgerJobByKeyQuery.runSync(client, {
    idempotency_key: idempotencyKey,
  });
}

export function runListLedgerJobs(
  client: SyncClientFor<"sqlite">
): readonly AgentLedgerRow[] {
  return listLedgerJobsQuery.runSync(client);
}

export function runListUnseenDigestJobs(
  client: SyncClientFor<"sqlite">
): readonly AgentLedgerRow[] {
  return listUnseenDigestJobsQuery.runSync(client);
}

export function runFindNextQueuedJob(
  client: SyncClientFor<"sqlite">
): AgentLedgerRow | null {
  return findNextQueuedJobQuery.runSync(client);
}

export function runFindNextQueuedJobByRepo(
  client: SyncClientFor<"sqlite">,
  repo: string
): AgentLedgerRow | null {
  return findNextQueuedJobByRepoQuery.runSync(client, { repo });
}

export function runMarkJobClaimed(
  client: SyncClientFor<"sqlite">,
  params: MarkJobClaimedSqlParams
): AgentLedgerRow | null {
  return markJobClaimedQuery.runSync(client, params);
}

export function runRequeueExpiredLeases(
  client: SyncClientFor<"sqlite">,
  params: ExpiredLeaseSqlParams
): readonly IdRow[] {
  return requeueExpiredLeasesQuery.runSync(client, params);
}

export function runFailExpiredLeases(
  client: SyncClientFor<"sqlite">,
  params: ExpiredLeaseSqlParams
): readonly IdRow[] {
  return failExpiredLeasesQuery.runSync(client, params);
}

export function runUpdateLedgerJobReport(
  client: SyncClientFor<"sqlite">,
  params: UpdateLedgerJobReportSqlParams
): AgentLedgerRow | null {
  return updateLedgerJobReportQuery.runSync(client, params);
}

export function runAckDigestJob(
  client: SyncClientFor<"sqlite">,
  id: string,
  digestSeenAt: string,
  updatedAt: string
): IdRow | null {
  return ackDigestJobQuery.runSync(client, {
    digest_seen_at: digestSeenAt,
    id,
    updated_at: updatedAt,
  });
}

export function runAckDigestJobsByRepo(
  client: SyncClientFor<"sqlite">,
  repo: string,
  digestSeenAt: string,
  updatedAt: string
): readonly IdRow[] {
  return ackDigestJobsByRepoQuery.runSync(client, {
    digest_seen_at: digestSeenAt,
    repo,
    updated_at: updatedAt,
  });
}

export function runAckAllDigestJobs(
  client: SyncClientFor<"sqlite">,
  digestSeenAt: string,
  updatedAt: string
): readonly IdRow[] {
  return ackAllDigestJobsQuery.runSync(client, {
    digest_seen_at: digestSeenAt,
    updated_at: updatedAt,
  });
}

export function runUpsertRuntimeConfig(
  client: SyncClientFor<"sqlite">,
  params: UpsertRuntimeConfigSqlParams
): RuntimeConfigRow {
  return upsertRuntimeConfigQuery.runSync(client, params);
}

export function runGetRuntimeConfig(
  client: SyncClientFor<"sqlite">,
  key: string
): RuntimeConfigRow | null {
  return getRuntimeConfigQuery.runSync(client, { key });
}

export function runListRuntimeConfig(
  client: SyncClientFor<"sqlite">
): readonly RuntimeConfigRow[] {
  return listRuntimeConfigQuery.runSync(client);
}

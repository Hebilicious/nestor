import { Context, Effect, Layer, Schema } from "effect";
import { migrate } from "reylo";
import type { MigrationStorage, SyncClientFor } from "reylo";

import type {
  AgentLedgerRecord,
  BlueprintKind,
  ComplianceFlags,
  JobKind,
  JobStatus,
  MaintenanceTier,
  MetricSnapshotRecord,
  NestorStorageError,
  PackageSnapshot,
  RepoPolicyRecord,
  RepoSnapshotRecord,
  RuntimeConfigEntry,
  RuntimeConfigKey,
} from "./contracts.ts";
import {
  BlueprintKindSchema,
  ComplianceFlagsSchema,
  JobKindSchema,
  JobStatusSchema,
  MaintenanceTierSchema,
  NestorStorageErrorSchema,
  PackageSnapshotSchema,
  RuntimeConfigKeySchema,
} from "./contracts.ts";
import { INITIAL_SCHEMA_SQL } from "./schema-sql.ts";
import {
  runAckAllDigestJobs,
  runAckDigestJob,
  runAckDigestJobsByRepo,
  runApproveExternalIssueJob,
  runEnqueueLedgerJob,
  runFailExpiredLeases,
  runFindNextQueuedJob,
  runFindNextQueuedJobByRepo,
  runGetLedgerJob,
  runGetLedgerJobByKey,
  runGetRepoPolicy,
  runGetRepoSnapshot,
  runGetRuntimeConfig,
  runListLedgerJobs,
  runListMetricSnapshots,
  runListMetricSnapshotsByRepo,
  runListRepoPolicies,
  runListRepoPoliciesByTier,
  runListRepoSnapshots,
  runListRuntimeConfig,
  runListUnseenDigestJobs,
  runMarkJobClaimed,
  runRequeueExpiredLeases,
  runUpdateLedgerJobReport,
  runUpsertLedgerObservation,
  runUpsertMetricSnapshot,
  runUpsertRepoPolicy,
  runUpsertRepoSnapshot,
  runUpsertRuntimeConfig,
} from "./sql-queries.ts";
import type {
  AgentLedgerRow,
  EnqueueLedgerJobSqlParams,
  MetricSnapshotRow,
  RepoPolicyRow,
  RepoSnapshotRow,
  RuntimeConfigRow,
} from "./sql-queries.ts";

export type JsonRecord = Schema.JsonObject;

export interface SqlitePreparedStatement {
  // BOUNDARY: Node SQLite StatementSync.all() returns untyped row objects decoded by Reylo.
  readonly all: (...params: readonly (string | number | null)[]) => unknown[];
}

export interface SqliteSyncDatabase {
  readonly exec: (sql: string) => void;
  readonly prepare: (sql: string) => SqlitePreparedStatement;
}

export interface SqliteCursor {
  // BOUNDARY: Durable Object SqlStorageCursor.toArray() returns untyped row objects decoded by Reylo.
  readonly toArray: () => unknown[];
}

export interface DurableObjectSqlClient {
  readonly databaseSize: number;
  readonly exec: (
    query: string,
    ...bindings: readonly (string | number | null)[]
  ) => SqliteCursor;
}

export interface DurableObjectSqlStorage extends MigrationStorage {
  readonly sql: DurableObjectSqlClient;
}

export interface DurableObjectStoreOptions {
  readonly useBundledMigrations?: boolean;
}

export interface UpsertRepoPolicyInput {
  readonly blueprint: BlueprintKind | null;
  readonly docsRepo: string | null;
  readonly enabled: boolean;
  readonly overrides: JsonRecord;
  readonly readmeTemplate: string | null;
  readonly repo: string;
  readonly tier: MaintenanceTier;
  readonly updatedAt: string;
}

export interface UpsertRepoSnapshotInput {
  readonly compliance: ComplianceFlags;
  readonly defaultBranch: string;
  readonly isArchived: boolean;
  readonly isMoonrepo: boolean;
  readonly latestRelease: string | null;
  readonly openIssues: number;
  readonly openPrs: number;
  readonly packages: readonly PackageSnapshot[];
  readonly repo: string;
  readonly stars: number;
  readonly syncedAt: string;
}

export interface UpsertMetricSnapshotInput {
  readonly breakdown: JsonRecord;
  readonly clones1d: number;
  readonly downloads1d: number;
  readonly downloads30d: number;
  readonly openIssues: number;
  readonly openPrs: number;
  readonly repo: string;
  readonly snapshotDate: string;
  readonly stars: number;
  readonly views1d: number;
}

export interface EnqueueLedgerJobInput {
  readonly attempts: number;
  readonly claimToken: string | null;
  readonly claimedUntil: string | null;
  readonly classifierJson: JsonRecord | null;
  readonly createdAt: string;
  readonly digestSeenAt: string | null;
  readonly headSha: string | null;
  readonly id: string;
  readonly idempotencyKey: string;
  readonly implFamily: string | null;
  readonly implModel: string | null;
  readonly kind: JobKind;
  readonly orchestrator: string | null;
  readonly orchestratorRef: string | null;
  readonly refNumber: number | null;
  readonly repo: string;
  readonly reviewFamily: string | null;
  readonly reviewModel: string | null;
  readonly round: number;
  readonly shadowDecision: string | null;
  readonly status: JobStatus;
  readonly summary: string | null;
  readonly updatedAt: string;
}

export type UpsertLedgerObservationInput = EnqueueLedgerJobInput;

export interface MarkJobClaimedInput {
  readonly claimToken: string;
  readonly claimedUntil: string;
  readonly id: string;
  readonly implFamily: string;
  readonly implModel: string;
  readonly orchestrator: string;
  readonly reviewFamily: string;
  readonly reviewModel: string;
  readonly updatedAt: string;
}

export interface UpdateLedgerJobReportInput {
  readonly claimToken: string | null;
  readonly claimedUntil: string | null;
  readonly classifierJson: JsonRecord | null;
  readonly expectedClaimToken: string;
  readonly headSha: string | null;
  readonly id: string;
  readonly orchestratorRef: string | null;
  readonly refNumber: number | null;
  readonly reviewFamily: string | null;
  readonly reviewModel: string | null;
  readonly round: number;
  readonly shadowDecision: string | null;
  readonly status: JobStatus;
  readonly summary: string | null;
  readonly updatedAt: string;
}

export interface ApproveExternalIssueJobInput {
  readonly classifierJson: JsonRecord;
  readonly digestSeenAt: string;
  readonly id: string;
  readonly summary: string | null;
  readonly updatedAt: string;
}

export interface UpsertRuntimeConfigInput {
  readonly key: RuntimeConfigKey;
  readonly updatedAt: string;
  readonly value: JsonRecord;
}

/** Synchronous SQLite store facade executed inside DO or node:sqlite transactions. */
export interface SyncStoreTx {
  readonly ackAllDigestJobs: (
    digestSeenAt: string,
    updatedAt: string
  ) => readonly string[];
  readonly ackDigestJob: (
    id: string,
    digestSeenAt: string,
    updatedAt: string
  ) => readonly string[];
  readonly ackDigestJobsByRepo: (
    repo: string,
    digestSeenAt: string,
    updatedAt: string
  ) => readonly string[];
  readonly approveExternalIssueJob: (
    input: ApproveExternalIssueJobInput
  ) => AgentLedgerRecord | null;
  readonly enqueueLedgerJob: (
    input: EnqueueLedgerJobInput
  ) => AgentLedgerRecord;
  readonly failExpiredLeases: (
    nowIso: string,
    maxAttempts: number,
    updatedAt: string
  ) => readonly string[];
  readonly findNextQueuedJob: (repo?: string) => AgentLedgerRecord | null;
  readonly getLedgerJob: (id: string) => AgentLedgerRecord | null;
  readonly getLedgerJobByKey: (
    idempotencyKey: string
  ) => AgentLedgerRecord | null;
  readonly getRepoPolicy: (repo: string) => RepoPolicyRecord | null;
  readonly getRepoSnapshot: (repo: string) => RepoSnapshotRecord | null;
  readonly getRuntimeConfig: (
    key: RuntimeConfigKey
  ) => RuntimeConfigEntry | null;
  readonly listLedgerJobs: () => readonly AgentLedgerRecord[];
  readonly listMetricSnapshots: () => readonly MetricSnapshotRecord[];
  readonly listMetricSnapshotsByRepo: (
    repo: string
  ) => readonly MetricSnapshotRecord[];
  readonly listRepoPolicies: () => readonly RepoPolicyRecord[];
  readonly listRepoPoliciesByTier: (
    tier: MaintenanceTier
  ) => readonly RepoPolicyRecord[];
  readonly listRepoSnapshots: () => readonly RepoSnapshotRecord[];
  readonly listRuntimeConfig: () => readonly RuntimeConfigEntry[];
  readonly listUnseenDigestJobs: () => readonly AgentLedgerRecord[];
  readonly markJobClaimed: (
    input: MarkJobClaimedInput
  ) => AgentLedgerRecord | null;
  readonly requeueExpiredLeases: (
    nowIso: string,
    maxAttempts: number,
    updatedAt: string
  ) => readonly string[];
  readonly updateLedgerJobReport: (
    input: UpdateLedgerJobReportInput
  ) => AgentLedgerRecord | null;
  readonly upsertLedgerObservation: (
    input: UpsertLedgerObservationInput
  ) => AgentLedgerRecord;
  readonly upsertMetricSnapshot: (
    input: UpsertMetricSnapshotInput
  ) => MetricSnapshotRecord;
  readonly upsertRepoPolicy: (input: UpsertRepoPolicyInput) => RepoPolicyRecord;
  readonly upsertRepoSnapshot: (
    input: UpsertRepoSnapshotInput
  ) => RepoSnapshotRecord;
  readonly upsertRuntimeConfig: (
    input: UpsertRuntimeConfigInput
  ) => RuntimeConfigEntry;
}

const JsonObjectFromStringSchema = Schema.fromJsonString(Schema.JsonObject);
const PackagesFromStringSchema = Schema.fromJsonString(
  Schema.Array(PackageSnapshotSchema)
);
const ComplianceFromStringSchema = Schema.fromJsonString(ComplianceFlagsSchema);

// BOUNDARY: Decode SQLite strings into validated Effect Schema types.
const decodeJsonObject = Schema.decodeUnknownSync(JsonObjectFromStringSchema);
// BOUNDARY: Decode SQLite JSON array into PackageSnapshot items.
const decodePackages = Schema.decodeUnknownSync(PackagesFromStringSchema);
// BOUNDARY: Decode SQLite compliance JSON into ComplianceFlags.
const decodeCompliance = Schema.decodeUnknownSync(ComplianceFromStringSchema);
// BOUNDARY: Validate SQLite CHECK-constrained enums on read.
const decodeMaintenanceTier = Schema.decodeUnknownSync(MaintenanceTierSchema);
// BOUNDARY: Validate SQLite blueprint values on read.
const decodeBlueprint = Schema.decodeUnknownSync(
  Schema.NullOr(BlueprintKindSchema)
);
// BOUNDARY: Validate SQLite job kind values on read.
const decodeJobKind = Schema.decodeUnknownSync(JobKindSchema);
// BOUNDARY: Validate SQLite job status values on read.
const decodeJobStatus = Schema.decodeUnknownSync(JobStatusSchema);
// BOUNDARY: Validate SQLite runtime config keys on read.
const decodeConfigKey = Schema.decodeUnknownSync(RuntimeConfigKeySchema);

function mapRepoPolicyRow(row: RepoPolicyRow): RepoPolicyRecord {
  return {
    blueprint: decodeBlueprint(row.blueprint),
    docsRepo: row.docs_repo,
    enabled: row.enabled !== 0,
    overrides: decodeJsonObject(row.overrides_json),
    readmeTemplate: row.readme_template,
    repo: row.repo,
    tier: decodeMaintenanceTier(row.tier),
    updatedAt: row.updated_at,
  };
}

function mapRepoSnapshotRow(row: RepoSnapshotRow): RepoSnapshotRecord {
  return {
    compliance: decodeCompliance(row.compliance_json),
    defaultBranch: row.default_branch,
    isArchived: row.is_archived !== 0,
    isMoonrepo: row.is_moonrepo !== 0,
    latestRelease: row.latest_release,
    openIssues: row.open_issues,
    openPrs: row.open_prs,
    packages: decodePackages(row.packages_json),
    repo: row.repo,
    stars: row.stars,
    syncedAt: row.synced_at,
  };
}

function mapMetricSnapshotRow(row: MetricSnapshotRow): MetricSnapshotRecord {
  return {
    breakdown: decodeJsonObject(row.breakdown_json),
    clones1d: row.clones_1d,
    downloads1d: row.downloads_1d,
    downloads30d: row.downloads_30d,
    openIssues: row.open_issues,
    openPrs: row.open_prs,
    repo: row.repo,
    snapshotDate: row.snapshot_date,
    stars: row.stars,
    views1d: row.views_1d,
  };
}

function mapAgentLedgerRow(row: AgentLedgerRow): AgentLedgerRecord {
  return {
    attempts: row.attempts,
    claimToken: row.claim_token,
    claimedUntil: row.claimed_until,
    classifierJson:
      row.classifier_json === null
        ? null
        : decodeJsonObject(row.classifier_json),
    createdAt: row.created_at,
    digestSeenAt: row.digest_seen_at,
    headSha: row.head_sha,
    id: row.id,
    idempotencyKey: row.idempotency_key,
    implFamily: row.impl_family,
    implModel: row.impl_model,
    kind: decodeJobKind(row.kind),
    orchestrator: row.orchestrator,
    orchestratorRef: row.orchestrator_ref,
    refNumber: row.ref_number,
    repo: row.repo,
    reviewFamily: row.review_family,
    reviewModel: row.review_model,
    round: row.round,
    shadowDecision: row.shadow_decision,
    status: decodeJobStatus(row.status),
    summary: row.summary,
    updatedAt: row.updated_at,
  };
}

function mapRuntimeConfigRow(row: RuntimeConfigRow): RuntimeConfigEntry {
  return {
    key: decodeConfigKey(row.key),
    updatedAt: row.updated_at,
    value: decodeJsonObject(row.value_json),
  };
}

function toLedgerParams(
  input: EnqueueLedgerJobInput
): EnqueueLedgerJobSqlParams {
  return {
    attempts: input.attempts,
    claim_token: input.claimToken,
    claimed_until: input.claimedUntil,
    classifier_json:
      input.classifierJson === null
        ? null
        : JSON.stringify(input.classifierJson),
    created_at: input.createdAt,
    digest_seen_at: input.digestSeenAt,
    head_sha: input.headSha,
    id: input.id,
    idempotency_key: input.idempotencyKey,
    impl_family: input.implFamily,
    impl_model: input.implModel,
    kind: input.kind,
    orchestrator: input.orchestrator,
    orchestrator_ref: input.orchestratorRef,
    ref_number: input.refNumber,
    repo: input.repo,
    review_family: input.reviewFamily,
    review_model: input.reviewModel,
    round: input.round,
    shadow_decision: input.shadowDecision,
    status: input.status,
    summary: input.summary,
    updated_at: input.updatedAt,
  };
}

/** Create a synchronous store facade bound to an active SQLite transaction client. */
export function createSyncStoreTx(
  client: SyncClientFor<"sqlite">
): SyncStoreTx {
  return {
    ackAllDigestJobs: (digestSeenAt, updatedAt) =>
      runAckAllDigestJobs(client, digestSeenAt, updatedAt).map((row) => row.id),
    ackDigestJob: (id, digestSeenAt, updatedAt) => {
      const row = runAckDigestJob(client, id, digestSeenAt, updatedAt);
      return row === null ? [] : [row.id];
    },
    ackDigestJobsByRepo: (repo, digestSeenAt, updatedAt) =>
      runAckDigestJobsByRepo(client, repo, digestSeenAt, updatedAt).map(
        (row) => row.id
      ),
    approveExternalIssueJob: (input) => {
      const row = runApproveExternalIssueJob(client, {
        classifier_json: JSON.stringify(input.classifierJson),
        digest_seen_at: input.digestSeenAt,
        id: input.id,
        summary: input.summary,
        updated_at: input.updatedAt,
      });
      return row === null ? null : mapAgentLedgerRow(row);
    },
    enqueueLedgerJob: (input) =>
      mapAgentLedgerRow(runEnqueueLedgerJob(client, toLedgerParams(input))),
    failExpiredLeases: (nowIso, maxAttempts, updatedAt) =>
      runFailExpiredLeases(client, {
        max_attempts: maxAttempts,
        now_iso: nowIso,
        updated_at: updatedAt,
      }).map((row) => row.id),
    findNextQueuedJob: (repo) => {
      const row =
        repo === undefined
          ? runFindNextQueuedJob(client)
          : runFindNextQueuedJobByRepo(client, repo);
      return row === null ? null : mapAgentLedgerRow(row);
    },
    getLedgerJob: (id) => {
      const row = runGetLedgerJob(client, id);
      return row === null ? null : mapAgentLedgerRow(row);
    },
    getLedgerJobByKey: (idempotencyKey) => {
      const row = runGetLedgerJobByKey(client, idempotencyKey);
      return row === null ? null : mapAgentLedgerRow(row);
    },
    getRepoPolicy: (repo) => {
      const row = runGetRepoPolicy(client, repo);
      return row === null ? null : mapRepoPolicyRow(row);
    },
    getRepoSnapshot: (repo) => {
      const row = runGetRepoSnapshot(client, repo);
      return row === null ? null : mapRepoSnapshotRow(row);
    },
    getRuntimeConfig: (key) => {
      const row = runGetRuntimeConfig(client, key);
      return row === null ? null : mapRuntimeConfigRow(row);
    },
    listLedgerJobs: () => runListLedgerJobs(client).map(mapAgentLedgerRow),
    listMetricSnapshots: () =>
      runListMetricSnapshots(client).map(mapMetricSnapshotRow),
    listMetricSnapshotsByRepo: (repo) =>
      runListMetricSnapshotsByRepo(client, repo).map(mapMetricSnapshotRow),
    listRepoPolicies: () => runListRepoPolicies(client).map(mapRepoPolicyRow),
    listRepoPoliciesByTier: (tier) =>
      runListRepoPoliciesByTier(client, tier).map(mapRepoPolicyRow),
    listRepoSnapshots: () =>
      runListRepoSnapshots(client).map(mapRepoSnapshotRow),
    listRuntimeConfig: () =>
      runListRuntimeConfig(client).map(mapRuntimeConfigRow),
    listUnseenDigestJobs: () =>
      runListUnseenDigestJobs(client).map(mapAgentLedgerRow),
    markJobClaimed: (input) => {
      const row = runMarkJobClaimed(client, {
        claim_token: input.claimToken,
        claimed_until: input.claimedUntil,
        id: input.id,
        impl_family: input.implFamily,
        impl_model: input.implModel,
        orchestrator: input.orchestrator,
        review_family: input.reviewFamily,
        review_model: input.reviewModel,
        updated_at: input.updatedAt,
      });
      return row === null ? null : mapAgentLedgerRow(row);
    },
    requeueExpiredLeases: (nowIso, maxAttempts, updatedAt) =>
      runRequeueExpiredLeases(client, {
        max_attempts: maxAttempts,
        now_iso: nowIso,
        updated_at: updatedAt,
      }).map((row) => row.id),
    updateLedgerJobReport: (input) => {
      const row = runUpdateLedgerJobReport(client, {
        claim_token: input.claimToken,
        claimed_until: input.claimedUntil,
        classifier_json:
          input.classifierJson === null
            ? null
            : JSON.stringify(input.classifierJson),
        expected_claim_token: input.expectedClaimToken,
        head_sha: input.headSha,
        id: input.id,
        orchestrator_ref: input.orchestratorRef,
        ref_number: input.refNumber,
        review_family: input.reviewFamily,
        review_model: input.reviewModel,
        round: input.round,
        shadow_decision: input.shadowDecision,
        status: input.status,
        summary: input.summary,
        updated_at: input.updatedAt,
      });
      return row === null ? null : mapAgentLedgerRow(row);
    },
    upsertLedgerObservation: (input) =>
      mapAgentLedgerRow(
        runUpsertLedgerObservation(client, toLedgerParams(input))
      ),
    upsertMetricSnapshot: (input) =>
      mapMetricSnapshotRow(
        runUpsertMetricSnapshot(client, {
          breakdown_json: JSON.stringify(input.breakdown),
          clones_1d: input.clones1d,
          downloads_1d: input.downloads1d,
          downloads_30d: input.downloads30d,
          open_issues: input.openIssues,
          open_prs: input.openPrs,
          repo: input.repo,
          snapshot_date: input.snapshotDate,
          stars: input.stars,
          views_1d: input.views1d,
        })
      ),
    upsertRepoPolicy: (input) =>
      mapRepoPolicyRow(
        runUpsertRepoPolicy(client, {
          blueprint: input.blueprint,
          docs_repo: input.docsRepo,
          enabled: input.enabled ? 1 : 0,
          overrides_json: JSON.stringify(input.overrides),
          readme_template: input.readmeTemplate,
          repo: input.repo,
          tier: input.tier,
          updated_at: input.updatedAt,
        })
      ),
    upsertRepoSnapshot: (input) =>
      mapRepoSnapshotRow(
        runUpsertRepoSnapshot(client, {
          compliance_json: JSON.stringify(input.compliance),
          default_branch: input.defaultBranch,
          is_archived: input.isArchived ? 1 : 0,
          is_moonrepo: input.isMoonrepo ? 1 : 0,
          latest_release: input.latestRelease,
          open_issues: input.openIssues,
          open_prs: input.openPrs,
          packages_json: JSON.stringify(input.packages),
          repo: input.repo,
          stars: input.stars,
          synced_at: input.syncedAt,
        })
      ),
    upsertRuntimeConfig: (input) =>
      mapRuntimeConfigRow(
        runUpsertRuntimeConfig(client, {
          key: input.key,
          updated_at: input.updatedAt,
          value_json: JSON.stringify(input.value),
        })
      ),
  };
}

/** Effect service providing atomic synchronous SQLite store access. */
export class NestorStore extends Context.Service<
  NestorStore,
  {
    readonly withSyncTx: <A>(
      run: (tx: SyncStoreTx) => A
    ) => Effect.Effect<A, NestorStorageError>;
  }
>()("nestor/NestorStore") {}

// BOUNDARY: Convert thrown SQLite/decode failures into typed NestorStorageError.
function toStorageError(cause: unknown): NestorStorageError {
  return NestorStorageErrorSchema.make({
    reason: cause instanceof Error ? cause.message : String(cause),
  });
}

function hasAgentLedgerTableNode(db: SqliteSyncDatabase): boolean {
  const rows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'agent_ledger'"
    )
    .all();
  return rows.length > 0;
}

function hasAgentLedgerTableDo(sql: DurableObjectSqlClient): boolean {
  return (
    sql
      .exec(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'agent_ledger'"
      )
      .toArray().length > 0
  );
}

/** Ensure schema tables and foreign-key enforcement on a Node SQLite database. */
export function ensureNodeSqliteSchema(db: SqliteSyncDatabase): void {
  db.exec("PRAGMA foreign_keys = ON;");
  if (!hasAgentLedgerTableNode(db)) {
    db.exec(INITIAL_SCHEMA_SQL);
  }
}

function runNodeImmediateTx<A>(
  db: SqliteSyncDatabase,
  run: (tx: SyncStoreTx) => A
): A {
  const tx = createSyncStoreTx(db);
  db.exec("BEGIN IMMEDIATE");
  let committed = false;
  try {
    const result = run(tx);
    db.exec("COMMIT");
    committed = true;
    return result;
  } finally {
    if (!committed) {
      db.exec("ROLLBACK");
    }
  }
}

/** Create a NestorStore layer backed by Node's synchronous SQLite database. */
export function nodeSqliteStoreLayer(
  db: SqliteSyncDatabase
): Layer.Layer<NestorStore> {
  ensureNodeSqliteSchema(db);
  return Layer.succeed(NestorStore, {
    withSyncTx: <A>(run: (tx: SyncStoreTx) => A) =>
      Effect.try({
        catch: toStorageError,
        try: () => runNodeImmediateTx(db, run),
      }),
  });
}

/** Run bundled Reylo migrations on a Durable Object storage handle. */
export function migrateDurableObjectStorage(
  storage: DurableObjectSqlStorage
): readonly string[] {
  return migrate(storage);
}

/** Ensure schema tables exist on Durable Object SQL storage inside transactionSync. */
export function ensureDurableObjectSchema(
  storage: DurableObjectSqlStorage
): void {
  storage.sql.exec("PRAGMA foreign_keys = ON;");
  storage.transactionSync(() => {
    if (!hasAgentLedgerTableDo(storage.sql)) {
      storage.sql.exec(INITIAL_SCHEMA_SQL);
    }
  });
}

/** Create a NestorStore layer backed by Cloudflare Durable Object SQL storage. */
export function durableObjectStoreLayer(
  storage: DurableObjectSqlStorage,
  options: DurableObjectStoreOptions = {}
): Layer.Layer<NestorStore> {
  storage.sql.exec("PRAGMA foreign_keys = ON;");
  if (options.useBundledMigrations === true) {
    migrateDurableObjectStorage(storage);
  } else {
    ensureDurableObjectSchema(storage);
  }
  return Layer.succeed(NestorStore, {
    withSyncTx: <A>(run: (tx: SyncStoreTx) => A) =>
      Effect.try({
        catch: toStorageError,
        try: () =>
          storage.transactionSync(() => run(createSyncStoreTx(storage.sql))),
      }),
  });
}

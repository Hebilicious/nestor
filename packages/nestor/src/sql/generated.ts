// Written by `reylo generate typescript` from its own directory: edit the queries and run it again, never this file.
import * as reylo from "reylo/module";
import type { Query } from "reylo";

/**
 * ```sql
 * UPDATE agent_ledger
 * SET
 *   digest_seen_at = :digest_seen_at,
 *   updated_at = :updated_at
 * WHERE digest_seen_at IS NULL
 * RETURNING id;
 * ```
 */
export const ackAllDigestJobs = reylo.defineSqliteQuery({
  sql: "UPDATE agent_ledger\nSET\n  digest_seen_at = :digest_seen_at,\n  updated_at = :updated_at\nWHERE digest_seen_at IS NULL\nRETURNING id;\n",
  params: ["digest_seen_at","updated_at"],
  cardinality: "many",
  text: "UPDATE agent_ledger\nSET\n  digest_seen_at = ?,\n  updated_at = ?\nWHERE digest_seen_at IS NULL\nRETURNING id;",
  order: ["digest_seen_at","updated_at"],
  marks: [[43,44],[61,62]],
  inputs: {"digest_seen_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"updated_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["id","text"]],
  row: (v) => ({ "id": v[0] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/ack_all_digest_jobs.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ digest_seen_at?: string | null; updated_at: string }, { id: string }, "many", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace ackAllDigestJobs {
  type Params = { digest_seen_at?: string | null; updated_at: string };
  type Row = { id: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
  }>;
}

/**
 * ```sql
 * UPDATE agent_ledger
 * SET
 *   digest_seen_at = :digest_seen_at,
 *   updated_at = :updated_at
 * WHERE id = :id AND digest_seen_at IS NULL
 * RETURNING id;
 * ```
 */
export const ackDigestJob = reylo.defineSqliteQuery({
  sql: "UPDATE agent_ledger\nSET\n  digest_seen_at = :digest_seen_at,\n  updated_at = :updated_at\nWHERE id = :id AND digest_seen_at IS NULL\nRETURNING id;\n",
  params: ["digest_seen_at","updated_at","id"],
  cardinality: "maybeOne",
  text: "UPDATE agent_ledger\nSET\n  digest_seen_at = ?,\n  updated_at = ?\nWHERE id = ? AND digest_seen_at IS NULL\nRETURNING id;",
  order: ["digest_seen_at","updated_at","id"],
  marks: [[43,44],[61,62],[74,75]],
  inputs: {"digest_seen_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"updated_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"id":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["id","text"]],
  row: (v) => ({ "id": v[0] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/ack_digest_job.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ digest_seen_at?: string | null; updated_at: string; id: string }, { id: string }, "maybeOne", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace ackDigestJob {
  type Params = { digest_seen_at?: string | null; updated_at: string; id: string };
  type Row = { id: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
  }>;
}

/**
 * ```sql
 * UPDATE agent_ledger
 * SET
 *   digest_seen_at = :digest_seen_at,
 *   updated_at = :updated_at
 * WHERE repo = :repo AND digest_seen_at IS NULL
 * RETURNING id;
 * ```
 */
export const ackDigestJobsByRepo = reylo.defineSqliteQuery({
  sql: "UPDATE agent_ledger\nSET\n  digest_seen_at = :digest_seen_at,\n  updated_at = :updated_at\nWHERE repo = :repo AND digest_seen_at IS NULL\nRETURNING id;\n",
  params: ["digest_seen_at","updated_at","repo"],
  cardinality: "many",
  text: "UPDATE agent_ledger\nSET\n  digest_seen_at = ?,\n  updated_at = ?\nWHERE repo = ? AND digest_seen_at IS NULL\nRETURNING id;",
  order: ["digest_seen_at","updated_at","repo"],
  marks: [[43,44],[61,62],[76,77]],
  inputs: {"digest_seen_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"updated_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"repo":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["id","text"]],
  row: (v) => ({ "id": v[0] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/ack_digest_jobs_by_repo.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ digest_seen_at?: string | null; updated_at: string; repo: string }, { id: string }, "many", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace ackDigestJobsByRepo {
  type Params = { digest_seen_at?: string | null; updated_at: string; repo: string };
  type Row = { id: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
  }>;
}

/**
 * ```sql
 * UPDATE agent_ledger
 * SET
 *   status = 'queued',
 *   classifier_json = :classifier_json,
 *   digest_seen_at = :digest_seen_at,
 *   summary = :summary,
 *   updated_at = :updated_at
 * WHERE id = :id AND status = 'needs_review' AND kind = 'issue'
 * RETURNING
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at;
 * ```
 */
export const approveExternalIssueJob = reylo.defineSqliteQuery({
  sql: "UPDATE agent_ledger\nSET\n  status = 'queued',\n  classifier_json = :classifier_json,\n  digest_seen_at = :digest_seen_at,\n  summary = :summary,\n  updated_at = :updated_at\nWHERE id = :id AND status = 'needs_review' AND kind = 'issue'\nRETURNING\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at;\n",
  params: ["classifier_json","digest_seen_at","summary","updated_at","id"],
  cardinality: "maybeOne",
  text: "UPDATE agent_ledger\nSET\n  status = 'queued',\n  classifier_json = ?,\n  digest_seen_at = ?,\n  summary = ?,\n  updated_at = ?\nWHERE id = ? AND status = 'needs_review' AND kind = 'issue'\nRETURNING\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at;",
  order: ["classifier_json","digest_seen_at","summary","updated_at","id"],
  marks: [[65,66],[87,88],[102,103],[120,121],[133,134]],
  inputs: {"classifier_json":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"digest_seen_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"summary":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"updated_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"id":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["id","text"],["idempotency_key","text"],["repo","text"],["kind","text"],["ref_number","int"],["head_sha","text"],["status","text"],["claim_token","text"],["claimed_until","text"],["attempts","int"],["round","int"],["impl_model","text"],["impl_family","text"],["review_model","text"],["review_family","text"],["orchestrator","text"],["orchestrator_ref","text"],["classifier_json","text"],["shadow_decision","text"],["summary","text"],["digest_seen_at","text"],["created_at","text"],["updated_at","text"]],
  row: (v) => ({ "id": v[0], "idempotency_key": v[1], "repo": v[2], "kind": v[3], "ref_number": v[4], "head_sha": v[5], "status": v[6], "claim_token": v[7], "claimed_until": v[8], "attempts": v[9], "round": v[10], "impl_model": v[11], "impl_family": v[12], "review_model": v[13], "review_family": v[14], "orchestrator": v[15], "orchestrator_ref": v[16], "classifier_json": v[17], "shadow_decision": v[18], "summary": v[19], "digest_seen_at": v[20], "created_at": v[21], "updated_at": v[22] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/approve_external_issue_job.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ classifier_json?: string | null; digest_seen_at?: string | null; summary?: string | null; updated_at: string; id: string }, { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string }, "maybeOne", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "idempotency_key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "kind"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "ref_number"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "head_sha"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "status"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claim_token"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claimed_until"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "attempts"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "round"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "impl_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "impl_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator_ref"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "classifier_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "shadow_decision"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "summary"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "digest_seen_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "created_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace approveExternalIssueJob {
  type Params = { classifier_json?: string | null; digest_seen_at?: string | null; summary?: string | null; updated_at: string; id: string };
  type Row = { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
  }>;
}

/**
 * ```sql
 * INSERT INTO agent_ledger (
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at
 * ) VALUES (
 *   :id,
 *   :idempotency_key,
 *   :repo,
 *   :kind,
 *   :ref_number,
 *   :head_sha,
 *   :status,
 *   :claim_token,
 *   :claimed_until,
 *   :attempts,
 *   :round,
 *   :impl_model,
 *   :impl_family,
 *   :review_model,
 *   :review_family,
 *   :orchestrator,
 *   :orchestrator_ref,
 *   :classifier_json,
 *   :shadow_decision,
 *   :summary,
 *   :digest_seen_at,
 *   :created_at,
 *   :updated_at
 * )
 * RETURNING
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at;
 * ```
 */
export const enqueueLedgerJob = reylo.defineSqliteQuery({
  sql: "INSERT INTO agent_ledger (\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\n) VALUES (\n  :id,\n  :idempotency_key,\n  :repo,\n  :kind,\n  :ref_number,\n  :head_sha,\n  :status,\n  :claim_token,\n  :claimed_until,\n  :attempts,\n  :round,\n  :impl_model,\n  :impl_family,\n  :review_model,\n  :review_family,\n  :orchestrator,\n  :orchestrator_ref,\n  :classifier_json,\n  :shadow_decision,\n  :summary,\n  :digest_seen_at,\n  :created_at,\n  :updated_at\n)\nRETURNING\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at;\n",
  params: ["id","idempotency_key","repo","kind","ref_number","head_sha","status","claim_token","claimed_until","attempts","round","impl_model","impl_family","review_model","review_family","orchestrator","orchestrator_ref","classifier_json","shadow_decision","summary","digest_seen_at","created_at","updated_at"],
  cardinality: "one",
  text: "INSERT INTO agent_ledger (\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\n) VALUES (\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?\n)\nRETURNING\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at;",
  order: ["id","idempotency_key","repo","kind","ref_number","head_sha","status","claim_token","claimed_until","attempts","round","impl_model","impl_family","review_model","review_family","orchestrator","orchestrator_ref","classifier_json","shadow_decision","summary","digest_seen_at","created_at","updated_at"],
  marks: [[362,363],[367,368],[372,373],[377,378],[382,383],[387,388],[392,393],[397,398],[402,403],[407,408],[412,413],[417,418],[422,423],[427,428],[432,433],[437,438],[442,443],[447,448],[452,453],[457,458],[462,463],[467,468],[472,473]],
  inputs: {"id":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"idempotency_key":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"repo":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"kind":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"ref_number":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":true},"head_sha":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"status":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"claim_token":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"claimed_until":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"attempts":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"round":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"impl_model":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"impl_family":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"review_model":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"review_family":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"orchestrator":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"orchestrator_ref":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"classifier_json":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"shadow_decision":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"summary":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"digest_seen_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"created_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"updated_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["id","text"],["idempotency_key","text"],["repo","text"],["kind","text"],["ref_number","int"],["head_sha","text"],["status","text"],["claim_token","text"],["claimed_until","text"],["attempts","int"],["round","int"],["impl_model","text"],["impl_family","text"],["review_model","text"],["review_family","text"],["orchestrator","text"],["orchestrator_ref","text"],["classifier_json","text"],["shadow_decision","text"],["summary","text"],["digest_seen_at","text"],["created_at","text"],["updated_at","text"]],
  row: (v) => ({ "id": v[0], "idempotency_key": v[1], "repo": v[2], "kind": v[3], "ref_number": v[4], "head_sha": v[5], "status": v[6], "claim_token": v[7], "claimed_until": v[8], "attempts": v[9], "round": v[10], "impl_model": v[11], "impl_family": v[12], "review_model": v[13], "review_family": v[14], "orchestrator": v[15], "orchestrator_ref": v[16], "classifier_json": v[17], "shadow_decision": v[18], "summary": v[19], "digest_seen_at": v[20], "created_at": v[21], "updated_at": v[22] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/enqueue_ledger_job.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ id: string; idempotency_key: string; repo: string; kind: string; ref_number?: number | null; head_sha?: string | null; status: string; claim_token?: string | null; claimed_until?: string | null; attempts: number; round: number; impl_model?: string | null; impl_family?: string | null; review_model?: string | null; review_family?: string | null; orchestrator?: string | null; orchestrator_ref?: string | null; classifier_json?: string | null; shadow_decision?: string | null; summary?: string | null; digest_seen_at?: string | null; created_at: string; updated_at: string }, { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string }, "one", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "idempotency_key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "kind"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "ref_number"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "head_sha"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "status"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claim_token"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claimed_until"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "attempts"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "round"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "impl_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "impl_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator_ref"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "classifier_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "shadow_decision"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "summary"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "digest_seen_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "created_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace enqueueLedgerJob {
  type Params = { id: string; idempotency_key: string; repo: string; kind: string; ref_number?: number | null; head_sha?: string | null; status: string; claim_token?: string | null; claimed_until?: string | null; attempts: number; round: number; impl_model?: string | null; impl_family?: string | null; review_model?: string | null; review_family?: string | null; orchestrator?: string | null; orchestrator_ref?: string | null; classifier_json?: string | null; shadow_decision?: string | null; summary?: string | null; digest_seen_at?: string | null; created_at: string; updated_at: string };
  type Row = { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
  }>;
}

/**
 * ```sql
 * UPDATE agent_ledger
 * SET
 *   status = 'failed',
 *   claim_token = NULL,
 *   claimed_until = NULL,
 *   updated_at = :updated_at
 * WHERE
 *   status IN ('claimed', 'running')
 *   AND claimed_until IS NOT NULL
 *   AND claimed_until < :now_iso
 *   AND attempts >= :max_attempts
 * RETURNING id;
 * ```
 */
export const failExpiredLeases = reylo.defineSqliteQuery({
  sql: "UPDATE agent_ledger\nSET\n  status = 'failed',\n  claim_token = NULL,\n  claimed_until = NULL,\n  updated_at = :updated_at\nWHERE\n  status IN ('claimed', 'running')\n  AND claimed_until IS NOT NULL\n  AND claimed_until < :now_iso\n  AND attempts >= :max_attempts\nRETURNING id;\n",
  params: ["updated_at","now_iso","max_attempts"],
  cardinality: "many",
  text: "UPDATE agent_ledger\nSET\n  status = 'failed',\n  claim_token = NULL,\n  claimed_until = NULL,\n  updated_at = ?\nWHERE\n  status IN ('claimed', 'running')\n  AND claimed_until IS NOT NULL\n  AND claimed_until < ?\n  AND attempts >= ?\nRETURNING id;",
  order: ["updated_at","now_iso","max_attempts"],
  marks: [[106,107],[203,204],[223,224]],
  inputs: {"updated_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"now_iso":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"max_attempts":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false}},
  columns: [["id","text"]],
  row: (v) => ({ "id": v[0] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/fail_expired_leases.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ updated_at: string; now_iso: string; max_attempts: number }, { id: string }, "many", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace failExpiredLeases {
  type Params = { updated_at: string; now_iso: string; max_attempts: number };
  type Row = { id: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
  }>;
}

/**
 * ```sql
 * SELECT
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at
 * FROM agent_ledger
 * WHERE status = 'queued'
 * ORDER BY created_at ASC, id ASC
 * LIMIT 1;
 * ```
 */
export const findNextQueuedJob = reylo.defineSqliteQuery({
  sql: "SELECT\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\nFROM agent_ledger\nWHERE status = 'queued'\nORDER BY created_at ASC, id ASC\nLIMIT 1;\n",
  params: [],
  cardinality: "maybeOne",
  readOnly: true,
  text: "SELECT\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\nFROM agent_ledger\nWHERE status = 'queued'\nORDER BY created_at ASC, id ASC\nLIMIT 1;",
  order: [],
  marks: [],
  inputs: {},
  columns: [["id","text"],["idempotency_key","text"],["repo","text"],["kind","text"],["ref_number","int"],["head_sha","text"],["status","text"],["claim_token","text"],["claimed_until","text"],["attempts","int"],["round","int"],["impl_model","text"],["impl_family","text"],["review_model","text"],["review_family","text"],["orchestrator","text"],["orchestrator_ref","text"],["classifier_json","text"],["shadow_decision","text"],["summary","text"],["digest_seen_at","text"],["created_at","text"],["updated_at","text"]],
  row: (v) => ({ "id": v[0], "idempotency_key": v[1], "repo": v[2], "kind": v[3], "ref_number": v[4], "head_sha": v[5], "status": v[6], "claim_token": v[7], "claimed_until": v[8], "attempts": v[9], "round": v[10], "impl_model": v[11], "impl_family": v[12], "review_model": v[13], "review_family": v[14], "orchestrator": v[15], "orchestrator_ref": v[16], "classifier_json": v[17], "shadow_decision": v[18], "summary": v[19], "digest_seen_at": v[20], "created_at": v[21], "updated_at": v[22] }),
  source: "src/sql/find_next_queued_job.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<Record<never, never>, { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string }, "maybeOne", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "idempotency_key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "kind"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "ref_number"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "head_sha"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "status"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claim_token"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claimed_until"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "attempts"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "round"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "impl_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "impl_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator_ref"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "classifier_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "shadow_decision"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "summary"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "digest_seen_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "created_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace findNextQueuedJob {
  type Params = Record<never, never>;
  type Row = { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at
 * FROM agent_ledger
 * WHERE status = 'queued' AND repo = :repo
 * ORDER BY created_at ASC, id ASC
 * LIMIT 1;
 * ```
 */
export const findNextQueuedJobByRepo = reylo.defineSqliteQuery({
  sql: "SELECT\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\nFROM agent_ledger\nWHERE status = 'queued' AND repo = :repo\nORDER BY created_at ASC, id ASC\nLIMIT 1;\n",
  params: ["repo"],
  cardinality: "maybeOne",
  readOnly: true,
  text: "SELECT\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\nFROM agent_ledger\nWHERE status = 'queued' AND repo = ?\nORDER BY created_at ASC, id ASC\nLIMIT 1;",
  order: ["repo"],
  marks: [[382,383]],
  inputs: {"repo":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["id","text"],["idempotency_key","text"],["repo","text"],["kind","text"],["ref_number","int"],["head_sha","text"],["status","text"],["claim_token","text"],["claimed_until","text"],["attempts","int"],["round","int"],["impl_model","text"],["impl_family","text"],["review_model","text"],["review_family","text"],["orchestrator","text"],["orchestrator_ref","text"],["classifier_json","text"],["shadow_decision","text"],["summary","text"],["digest_seen_at","text"],["created_at","text"],["updated_at","text"]],
  row: (v) => ({ "id": v[0], "idempotency_key": v[1], "repo": v[2], "kind": v[3], "ref_number": v[4], "head_sha": v[5], "status": v[6], "claim_token": v[7], "claimed_until": v[8], "attempts": v[9], "round": v[10], "impl_model": v[11], "impl_family": v[12], "review_model": v[13], "review_family": v[14], "orchestrator": v[15], "orchestrator_ref": v[16], "classifier_json": v[17], "shadow_decision": v[18], "summary": v[19], "digest_seen_at": v[20], "created_at": v[21], "updated_at": v[22] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/find_next_queued_job_by_repo.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ repo: string }, { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string }, "maybeOne", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "idempotency_key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "kind"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "ref_number"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "head_sha"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "status"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claim_token"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claimed_until"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "attempts"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "round"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "impl_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "impl_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator_ref"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "classifier_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "shadow_decision"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "summary"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "digest_seen_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "created_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace findNextQueuedJobByRepo {
  type Params = { repo: string };
  type Row = { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at
 * FROM agent_ledger
 * WHERE id = :id
 * LIMIT 1;
 * ```
 */
export const getLedgerJob = reylo.defineSqliteQuery({
  sql: "SELECT\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\nFROM agent_ledger\nWHERE id = :id\nLIMIT 1;\n",
  params: ["id"],
  cardinality: "maybeOne",
  readOnly: true,
  text: "SELECT\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\nFROM agent_ledger\nWHERE id = ?\nLIMIT 1;",
  order: ["id"],
  marks: [[358,359]],
  inputs: {"id":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["id","text"],["idempotency_key","text"],["repo","text"],["kind","text"],["ref_number","int"],["head_sha","text"],["status","text"],["claim_token","text"],["claimed_until","text"],["attempts","int"],["round","int"],["impl_model","text"],["impl_family","text"],["review_model","text"],["review_family","text"],["orchestrator","text"],["orchestrator_ref","text"],["classifier_json","text"],["shadow_decision","text"],["summary","text"],["digest_seen_at","text"],["created_at","text"],["updated_at","text"]],
  row: (v) => ({ "id": v[0], "idempotency_key": v[1], "repo": v[2], "kind": v[3], "ref_number": v[4], "head_sha": v[5], "status": v[6], "claim_token": v[7], "claimed_until": v[8], "attempts": v[9], "round": v[10], "impl_model": v[11], "impl_family": v[12], "review_model": v[13], "review_family": v[14], "orchestrator": v[15], "orchestrator_ref": v[16], "classifier_json": v[17], "shadow_decision": v[18], "summary": v[19], "digest_seen_at": v[20], "created_at": v[21], "updated_at": v[22] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/get_ledger_job.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ id: string }, { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string }, "maybeOne", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "idempotency_key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "kind"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "ref_number"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "head_sha"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "status"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claim_token"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claimed_until"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "attempts"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "round"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "impl_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "impl_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator_ref"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "classifier_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "shadow_decision"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "summary"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "digest_seen_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "created_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace getLedgerJob {
  type Params = { id: string };
  type Row = { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at
 * FROM agent_ledger
 * WHERE idempotency_key = :idempotency_key
 * LIMIT 1;
 * ```
 */
export const getLedgerJobByKey = reylo.defineSqliteQuery({
  sql: "SELECT\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\nFROM agent_ledger\nWHERE idempotency_key = :idempotency_key\nLIMIT 1;\n",
  params: ["idempotency_key"],
  cardinality: "maybeOne",
  readOnly: true,
  text: "SELECT\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\nFROM agent_ledger\nWHERE idempotency_key = ?\nLIMIT 1;",
  order: ["idempotency_key"],
  marks: [[371,372]],
  inputs: {"idempotency_key":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["id","text"],["idempotency_key","text"],["repo","text"],["kind","text"],["ref_number","int"],["head_sha","text"],["status","text"],["claim_token","text"],["claimed_until","text"],["attempts","int"],["round","int"],["impl_model","text"],["impl_family","text"],["review_model","text"],["review_family","text"],["orchestrator","text"],["orchestrator_ref","text"],["classifier_json","text"],["shadow_decision","text"],["summary","text"],["digest_seen_at","text"],["created_at","text"],["updated_at","text"]],
  row: (v) => ({ "id": v[0], "idempotency_key": v[1], "repo": v[2], "kind": v[3], "ref_number": v[4], "head_sha": v[5], "status": v[6], "claim_token": v[7], "claimed_until": v[8], "attempts": v[9], "round": v[10], "impl_model": v[11], "impl_family": v[12], "review_model": v[13], "review_family": v[14], "orchestrator": v[15], "orchestrator_ref": v[16], "classifier_json": v[17], "shadow_decision": v[18], "summary": v[19], "digest_seen_at": v[20], "created_at": v[21], "updated_at": v[22] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/get_ledger_job_by_key.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ idempotency_key: string }, { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string }, "maybeOne", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "idempotency_key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "kind"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "ref_number"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "head_sha"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "status"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claim_token"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claimed_until"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "attempts"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "round"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "impl_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "impl_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator_ref"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "classifier_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "shadow_decision"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "summary"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "digest_seen_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "created_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace getLedgerJobByKey {
  type Params = { idempotency_key: string };
  type Row = { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   repo,
 *   tier,
 *   enabled,
 *   blueprint,
 *   docs_repo,
 *   readme_template,
 *   overrides_json,
 *   updated_at
 * FROM repo_policies
 * WHERE repo = :repo
 * LIMIT 1;
 * ```
 */
export const getRepoPolicy = reylo.defineSqliteQuery({
  sql: "SELECT\n  repo,\n  tier,\n  enabled,\n  blueprint,\n  docs_repo,\n  readme_template,\n  overrides_json,\n  updated_at\nFROM repo_policies\nWHERE repo = :repo\nLIMIT 1;\n",
  params: ["repo"],
  cardinality: "maybeOne",
  readOnly: true,
  text: "SELECT\n  repo,\n  tier,\n  enabled,\n  blueprint,\n  docs_repo,\n  readme_template,\n  overrides_json,\n  updated_at\nFROM repo_policies\nWHERE repo = ?\nLIMIT 1;",
  order: ["repo"],
  marks: [[142,143]],
  inputs: {"repo":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["repo","text"],["tier","text"],["enabled","int"],["blueprint","text"],["docs_repo","text"],["readme_template","text"],["overrides_json","text"],["updated_at","text"]],
  row: (v) => ({ "repo": v[0], "tier": v[1], "enabled": v[2], "blueprint": v[3], "docs_repo": v[4], "readme_template": v[5], "overrides_json": v[6], "updated_at": v[7] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/get_repo_policy.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ repo: string }, { repo: string; tier: string; enabled: number; blueprint: string | null; docs_repo: string | null; readme_template: string | null; overrides_json: string; updated_at: string }, "maybeOne", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "tier"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "enabled"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "blueprint"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "docs_repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "readme_template"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "overrides_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace getRepoPolicy {
  type Params = { repo: string };
  type Row = { repo: string; tier: string; enabled: number; blueprint: string | null; docs_repo: string | null; readme_template: string | null; overrides_json: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   repo,
 *   default_branch,
 *   is_archived,
 *   stars,
 *   open_issues,
 *   open_prs,
 *   latest_release,
 *   is_moonrepo,
 *   packages_json,
 *   compliance_json,
 *   synced_at
 * FROM repo_snapshots
 * WHERE repo = :repo
 * LIMIT 1;
 * ```
 */
export const getRepoSnapshot = reylo.defineSqliteQuery({
  sql: "SELECT\n  repo,\n  default_branch,\n  is_archived,\n  stars,\n  open_issues,\n  open_prs,\n  latest_release,\n  is_moonrepo,\n  packages_json,\n  compliance_json,\n  synced_at\nFROM repo_snapshots\nWHERE repo = :repo\nLIMIT 1;\n",
  params: ["repo"],
  cardinality: "maybeOne",
  readOnly: true,
  text: "SELECT\n  repo,\n  default_branch,\n  is_archived,\n  stars,\n  open_issues,\n  open_prs,\n  latest_release,\n  is_moonrepo,\n  packages_json,\n  compliance_json,\n  synced_at\nFROM repo_snapshots\nWHERE repo = ?\nLIMIT 1;",
  order: ["repo"],
  marks: [[198,199]],
  inputs: {"repo":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["repo","text"],["default_branch","text"],["is_archived","int"],["stars","int"],["open_issues","int"],["open_prs","int"],["latest_release","text"],["is_moonrepo","int"],["packages_json","text"],["compliance_json","text"],["synced_at","text"]],
  row: (v) => ({ "repo": v[0], "default_branch": v[1], "is_archived": v[2], "stars": v[3], "open_issues": v[4], "open_prs": v[5], "latest_release": v[6], "is_moonrepo": v[7], "packages_json": v[8], "compliance_json": v[9], "synced_at": v[10] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/get_repo_snapshot.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ repo: string }, { repo: string; default_branch: string; is_archived: number; stars: number; open_issues: number; open_prs: number; latest_release: string | null; is_moonrepo: number; packages_json: string; compliance_json: string; synced_at: string }, "maybeOne", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "default_branch"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "is_archived"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "stars"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "open_issues"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "open_prs"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "latest_release"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "is_moonrepo"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "packages_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "compliance_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "synced_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace getRepoSnapshot {
  type Params = { repo: string };
  type Row = { repo: string; default_branch: string; is_archived: number; stars: number; open_issues: number; open_prs: number; latest_release: string | null; is_moonrepo: number; packages_json: string; compliance_json: string; synced_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   key,
 *   value_json,
 *   updated_at
 * FROM runtime_config
 * WHERE key = :key
 * LIMIT 1;
 * ```
 */
export const getRuntimeConfig = reylo.defineSqliteQuery({
  sql: "SELECT\n  key,\n  value_json,\n  updated_at\nFROM runtime_config\nWHERE key = :key\nLIMIT 1;\n",
  params: ["key"],
  cardinality: "maybeOne",
  readOnly: true,
  text: "SELECT\n  key,\n  value_json,\n  updated_at\nFROM runtime_config\nWHERE key = ?\nLIMIT 1;",
  order: ["key"],
  marks: [[73,74]],
  inputs: {"key":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["key","text"],["value_json","text"],["updated_at","text"]],
  row: (v) => ({ "key": v[0], "value_json": v[1], "updated_at": v[2] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/get_runtime_config.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ key: string }, { key: string; value_json: string; updated_at: string }, "maybeOne", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "value_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace getRuntimeConfig {
  type Params = { key: string };
  type Row = { key: string; value_json: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at
 * FROM agent_ledger
 * ORDER BY created_at ASC, id ASC;
 * ```
 */
export const listLedgerJobs = reylo.defineSqliteQuery({
  sql: "SELECT\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\nFROM agent_ledger\nORDER BY created_at ASC, id ASC;\n",
  params: [],
  cardinality: "many",
  readOnly: true,
  text: "SELECT\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\nFROM agent_ledger\nORDER BY created_at ASC, id ASC;",
  order: [],
  marks: [],
  inputs: {},
  columns: [["id","text"],["idempotency_key","text"],["repo","text"],["kind","text"],["ref_number","int"],["head_sha","text"],["status","text"],["claim_token","text"],["claimed_until","text"],["attempts","int"],["round","int"],["impl_model","text"],["impl_family","text"],["review_model","text"],["review_family","text"],["orchestrator","text"],["orchestrator_ref","text"],["classifier_json","text"],["shadow_decision","text"],["summary","text"],["digest_seen_at","text"],["created_at","text"],["updated_at","text"]],
  row: (v) => ({ "id": v[0], "idempotency_key": v[1], "repo": v[2], "kind": v[3], "ref_number": v[4], "head_sha": v[5], "status": v[6], "claim_token": v[7], "claimed_until": v[8], "attempts": v[9], "round": v[10], "impl_model": v[11], "impl_family": v[12], "review_model": v[13], "review_family": v[14], "orchestrator": v[15], "orchestrator_ref": v[16], "classifier_json": v[17], "shadow_decision": v[18], "summary": v[19], "digest_seen_at": v[20], "created_at": v[21], "updated_at": v[22] }),
  source: "src/sql/list_ledger_jobs.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<Record<never, never>, { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string }, "many", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "idempotency_key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "kind"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "ref_number"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "head_sha"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "status"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claim_token"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claimed_until"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "attempts"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "round"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "impl_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "impl_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator_ref"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "classifier_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "shadow_decision"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "summary"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "digest_seen_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "created_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace listLedgerJobs {
  type Params = Record<never, never>;
  type Row = { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   repo,
 *   snapshot_date,
 *   downloads_30d,
 *   downloads_1d,
 *   stars,
 *   views_1d,
 *   clones_1d,
 *   open_issues,
 *   open_prs,
 *   breakdown_json
 * FROM metric_snapshots
 * ORDER BY snapshot_date ASC, repo ASC;
 * ```
 */
export const listMetricSnapshots = reylo.defineSqliteQuery({
  sql: "SELECT\n  repo,\n  snapshot_date,\n  downloads_30d,\n  downloads_1d,\n  stars,\n  views_1d,\n  clones_1d,\n  open_issues,\n  open_prs,\n  breakdown_json\nFROM metric_snapshots\nORDER BY snapshot_date ASC, repo ASC;\n",
  params: [],
  cardinality: "many",
  readOnly: true,
  text: "SELECT\n  repo,\n  snapshot_date,\n  downloads_30d,\n  downloads_1d,\n  stars,\n  views_1d,\n  clones_1d,\n  open_issues,\n  open_prs,\n  breakdown_json\nFROM metric_snapshots\nORDER BY snapshot_date ASC, repo ASC;",
  order: [],
  marks: [],
  inputs: {},
  columns: [["repo","text"],["snapshot_date","text"],["downloads_30d","int"],["downloads_1d","int"],["stars","int"],["views_1d","int"],["clones_1d","int"],["open_issues","int"],["open_prs","int"],["breakdown_json","text"]],
  row: (v) => ({ "repo": v[0], "snapshot_date": v[1], "downloads_30d": v[2], "downloads_1d": v[3], "stars": v[4], "views_1d": v[5], "clones_1d": v[6], "open_issues": v[7], "open_prs": v[8], "breakdown_json": v[9] }),
  source: "src/sql/list_metric_snapshots.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<Record<never, never>, { repo: string; snapshot_date: string; downloads_30d: number; downloads_1d: number; stars: number; views_1d: number; clones_1d: number; open_issues: number; open_prs: number; breakdown_json: string }, "many", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "snapshot_date"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "downloads_30d"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "downloads_1d"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "stars"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "views_1d"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "clones_1d"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "open_issues"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "open_prs"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "breakdown_json"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace listMetricSnapshots {
  type Params = Record<never, never>;
  type Row = { repo: string; snapshot_date: string; downloads_30d: number; downloads_1d: number; stars: number; views_1d: number; clones_1d: number; open_issues: number; open_prs: number; breakdown_json: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   repo,
 *   snapshot_date,
 *   downloads_30d,
 *   downloads_1d,
 *   stars,
 *   views_1d,
 *   clones_1d,
 *   open_issues,
 *   open_prs,
 *   breakdown_json
 * FROM metric_snapshots
 * WHERE repo = :repo
 * ORDER BY snapshot_date ASC;
 * ```
 */
export const listMetricSnapshotsByRepo = reylo.defineSqliteQuery({
  sql: "SELECT\n  repo,\n  snapshot_date,\n  downloads_30d,\n  downloads_1d,\n  stars,\n  views_1d,\n  clones_1d,\n  open_issues,\n  open_prs,\n  breakdown_json\nFROM metric_snapshots\nWHERE repo = :repo\nORDER BY snapshot_date ASC;\n",
  params: ["repo"],
  cardinality: "many",
  readOnly: true,
  text: "SELECT\n  repo,\n  snapshot_date,\n  downloads_30d,\n  downloads_1d,\n  stars,\n  views_1d,\n  clones_1d,\n  open_issues,\n  open_prs,\n  breakdown_json\nFROM metric_snapshots\nWHERE repo = ?\nORDER BY snapshot_date ASC;",
  order: ["repo"],
  marks: [[178,179]],
  inputs: {"repo":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["repo","text"],["snapshot_date","text"],["downloads_30d","int"],["downloads_1d","int"],["stars","int"],["views_1d","int"],["clones_1d","int"],["open_issues","int"],["open_prs","int"],["breakdown_json","text"]],
  row: (v) => ({ "repo": v[0], "snapshot_date": v[1], "downloads_30d": v[2], "downloads_1d": v[3], "stars": v[4], "views_1d": v[5], "clones_1d": v[6], "open_issues": v[7], "open_prs": v[8], "breakdown_json": v[9] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/list_metric_snapshots_by_repo.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ repo: string }, { repo: string; snapshot_date: string; downloads_30d: number; downloads_1d: number; stars: number; views_1d: number; clones_1d: number; open_issues: number; open_prs: number; breakdown_json: string }, "many", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "snapshot_date"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "downloads_30d"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "downloads_1d"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "stars"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "views_1d"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "clones_1d"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "open_issues"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "open_prs"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "breakdown_json"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace listMetricSnapshotsByRepo {
  type Params = { repo: string };
  type Row = { repo: string; snapshot_date: string; downloads_30d: number; downloads_1d: number; stars: number; views_1d: number; clones_1d: number; open_issues: number; open_prs: number; breakdown_json: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   repo,
 *   tier,
 *   enabled,
 *   blueprint,
 *   docs_repo,
 *   readme_template,
 *   overrides_json,
 *   updated_at
 * FROM repo_policies
 * ORDER BY repo ASC;
 * ```
 */
export const listRepoPolicies = reylo.defineSqliteQuery({
  sql: "SELECT\n  repo,\n  tier,\n  enabled,\n  blueprint,\n  docs_repo,\n  readme_template,\n  overrides_json,\n  updated_at\nFROM repo_policies\nORDER BY repo ASC;\n",
  params: [],
  cardinality: "many",
  readOnly: true,
  text: "SELECT\n  repo,\n  tier,\n  enabled,\n  blueprint,\n  docs_repo,\n  readme_template,\n  overrides_json,\n  updated_at\nFROM repo_policies\nORDER BY repo ASC;",
  order: [],
  marks: [],
  inputs: {},
  columns: [["repo","text"],["tier","text"],["enabled","int"],["blueprint","text"],["docs_repo","text"],["readme_template","text"],["overrides_json","text"],["updated_at","text"]],
  row: (v) => ({ "repo": v[0], "tier": v[1], "enabled": v[2], "blueprint": v[3], "docs_repo": v[4], "readme_template": v[5], "overrides_json": v[6], "updated_at": v[7] }),
  source: "src/sql/list_repo_policies.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<Record<never, never>, { repo: string; tier: string; enabled: number; blueprint: string | null; docs_repo: string | null; readme_template: string | null; overrides_json: string; updated_at: string }, "many", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "tier"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "enabled"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "blueprint"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "docs_repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "readme_template"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "overrides_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace listRepoPolicies {
  type Params = Record<never, never>;
  type Row = { repo: string; tier: string; enabled: number; blueprint: string | null; docs_repo: string | null; readme_template: string | null; overrides_json: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   repo,
 *   tier,
 *   enabled,
 *   blueprint,
 *   docs_repo,
 *   readme_template,
 *   overrides_json,
 *   updated_at
 * FROM repo_policies
 * WHERE tier = :tier
 * ORDER BY repo ASC;
 * ```
 */
export const listRepoPoliciesByTier = reylo.defineSqliteQuery({
  sql: "SELECT\n  repo,\n  tier,\n  enabled,\n  blueprint,\n  docs_repo,\n  readme_template,\n  overrides_json,\n  updated_at\nFROM repo_policies\nWHERE tier = :tier\nORDER BY repo ASC;\n",
  params: ["tier"],
  cardinality: "many",
  readOnly: true,
  text: "SELECT\n  repo,\n  tier,\n  enabled,\n  blueprint,\n  docs_repo,\n  readme_template,\n  overrides_json,\n  updated_at\nFROM repo_policies\nWHERE tier = ?\nORDER BY repo ASC;",
  order: ["tier"],
  marks: [[142,143]],
  inputs: {"tier":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["repo","text"],["tier","text"],["enabled","int"],["blueprint","text"],["docs_repo","text"],["readme_template","text"],["overrides_json","text"],["updated_at","text"]],
  row: (v) => ({ "repo": v[0], "tier": v[1], "enabled": v[2], "blueprint": v[3], "docs_repo": v[4], "readme_template": v[5], "overrides_json": v[6], "updated_at": v[7] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/list_repo_policies_by_tier.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ tier: string }, { repo: string; tier: string; enabled: number; blueprint: string | null; docs_repo: string | null; readme_template: string | null; overrides_json: string; updated_at: string }, "many", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "tier"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "enabled"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "blueprint"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "docs_repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "readme_template"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "overrides_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace listRepoPoliciesByTier {
  type Params = { tier: string };
  type Row = { repo: string; tier: string; enabled: number; blueprint: string | null; docs_repo: string | null; readme_template: string | null; overrides_json: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   repo,
 *   default_branch,
 *   is_archived,
 *   stars,
 *   open_issues,
 *   open_prs,
 *   latest_release,
 *   is_moonrepo,
 *   packages_json,
 *   compliance_json,
 *   synced_at
 * FROM repo_snapshots
 * ORDER BY repo ASC;
 * ```
 */
export const listRepoSnapshots = reylo.defineSqliteQuery({
  sql: "SELECT\n  repo,\n  default_branch,\n  is_archived,\n  stars,\n  open_issues,\n  open_prs,\n  latest_release,\n  is_moonrepo,\n  packages_json,\n  compliance_json,\n  synced_at\nFROM repo_snapshots\nORDER BY repo ASC;\n",
  params: [],
  cardinality: "many",
  readOnly: true,
  text: "SELECT\n  repo,\n  default_branch,\n  is_archived,\n  stars,\n  open_issues,\n  open_prs,\n  latest_release,\n  is_moonrepo,\n  packages_json,\n  compliance_json,\n  synced_at\nFROM repo_snapshots\nORDER BY repo ASC;",
  order: [],
  marks: [],
  inputs: {},
  columns: [["repo","text"],["default_branch","text"],["is_archived","int"],["stars","int"],["open_issues","int"],["open_prs","int"],["latest_release","text"],["is_moonrepo","int"],["packages_json","text"],["compliance_json","text"],["synced_at","text"]],
  row: (v) => ({ "repo": v[0], "default_branch": v[1], "is_archived": v[2], "stars": v[3], "open_issues": v[4], "open_prs": v[5], "latest_release": v[6], "is_moonrepo": v[7], "packages_json": v[8], "compliance_json": v[9], "synced_at": v[10] }),
  source: "src/sql/list_repo_snapshots.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<Record<never, never>, { repo: string; default_branch: string; is_archived: number; stars: number; open_issues: number; open_prs: number; latest_release: string | null; is_moonrepo: number; packages_json: string; compliance_json: string; synced_at: string }, "many", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "default_branch"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "is_archived"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "stars"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "open_issues"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "open_prs"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "latest_release"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "is_moonrepo"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "packages_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "compliance_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "synced_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace listRepoSnapshots {
  type Params = Record<never, never>;
  type Row = { repo: string; default_branch: string; is_archived: number; stars: number; open_issues: number; open_prs: number; latest_release: string | null; is_moonrepo: number; packages_json: string; compliance_json: string; synced_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   key,
 *   value_json,
 *   updated_at
 * FROM runtime_config
 * ORDER BY key ASC;
 * ```
 */
export const listRuntimeConfig = reylo.defineSqliteQuery({
  sql: "SELECT\n  key,\n  value_json,\n  updated_at\nFROM runtime_config\nORDER BY key ASC;\n",
  params: [],
  cardinality: "many",
  readOnly: true,
  text: "SELECT\n  key,\n  value_json,\n  updated_at\nFROM runtime_config\nORDER BY key ASC;",
  order: [],
  marks: [],
  inputs: {},
  columns: [["key","text"],["value_json","text"],["updated_at","text"]],
  row: (v) => ({ "key": v[0], "value_json": v[1], "updated_at": v[2] }),
  source: "src/sql/list_runtime_config.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<Record<never, never>, { key: string; value_json: string; updated_at: string }, "many", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "value_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace listRuntimeConfig {
  type Params = Record<never, never>;
  type Row = { key: string; value_json: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * SELECT
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at
 * FROM agent_ledger
 * WHERE digest_seen_at IS NULL
 * ORDER BY repo ASC, updated_at DESC, id ASC;
 * ```
 */
export const listUnseenDigestJobs = reylo.defineSqliteQuery({
  sql: "SELECT\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\nFROM agent_ledger\nWHERE digest_seen_at IS NULL\nORDER BY repo ASC, updated_at DESC, id ASC;\n",
  params: [],
  cardinality: "many",
  readOnly: true,
  text: "SELECT\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\nFROM agent_ledger\nWHERE digest_seen_at IS NULL\nORDER BY repo ASC, updated_at DESC, id ASC;",
  order: [],
  marks: [],
  inputs: {},
  columns: [["id","text"],["idempotency_key","text"],["repo","text"],["kind","text"],["ref_number","int"],["head_sha","text"],["status","text"],["claim_token","text"],["claimed_until","text"],["attempts","int"],["round","int"],["impl_model","text"],["impl_family","text"],["review_model","text"],["review_family","text"],["orchestrator","text"],["orchestrator_ref","text"],["classifier_json","text"],["shadow_decision","text"],["summary","text"],["digest_seen_at","text"],["created_at","text"],["updated_at","text"]],
  row: (v) => ({ "id": v[0], "idempotency_key": v[1], "repo": v[2], "kind": v[3], "ref_number": v[4], "head_sha": v[5], "status": v[6], "claim_token": v[7], "claimed_until": v[8], "attempts": v[9], "round": v[10], "impl_model": v[11], "impl_family": v[12], "review_model": v[13], "review_family": v[14], "orchestrator": v[15], "orchestrator_ref": v[16], "classifier_json": v[17], "shadow_decision": v[18], "summary": v[19], "digest_seen_at": v[20], "created_at": v[21], "updated_at": v[22] }),
  source: "src/sql/list_unseen_digest_jobs.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<Record<never, never>, { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string }, "many", "sqlite", import("reylo").SqliteQueryError<{}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "idempotency_key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "kind"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "ref_number"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "head_sha"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "status"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claim_token"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claimed_until"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "attempts"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "round"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "impl_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "impl_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator_ref"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "classifier_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "shadow_decision"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "summary"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "digest_seen_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "created_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace listUnseenDigestJobs {
  type Params = Record<never, never>;
  type Row = { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{}>;
}

/**
 * ```sql
 * UPDATE agent_ledger
 * SET
 *   status = 'claimed',
 *   claim_token = :claim_token,
 *   claimed_until = :claimed_until,
 *   attempts = attempts + 1,
 *   impl_model = :impl_model,
 *   impl_family = :impl_family,
 *   review_model = :review_model,
 *   review_family = :review_family,
 *   orchestrator = :orchestrator,
 *   updated_at = :updated_at
 * WHERE id = :id AND status = 'queued'
 * RETURNING
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at;
 * ```
 */
export const markJobClaimed = reylo.defineSqliteQuery({
  sql: "UPDATE agent_ledger\nSET\n  status = 'claimed',\n  claim_token = :claim_token,\n  claimed_until = :claimed_until,\n  attempts = attempts + 1,\n  impl_model = :impl_model,\n  impl_family = :impl_family,\n  review_model = :review_model,\n  review_family = :review_family,\n  orchestrator = :orchestrator,\n  updated_at = :updated_at\nWHERE id = :id AND status = 'queued'\nRETURNING\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at;\n",
  params: ["claim_token","claimed_until","impl_model","impl_family","review_model","review_family","orchestrator","updated_at","id"],
  cardinality: "maybeOne",
  text: "UPDATE agent_ledger\nSET\n  status = 'claimed',\n  claim_token = ?,\n  claimed_until = ?,\n  attempts = attempts + 1,\n  impl_model = ?,\n  impl_family = ?,\n  review_model = ?,\n  review_family = ?,\n  orchestrator = ?,\n  updated_at = ?\nWHERE id = ? AND status = 'queued'\nRETURNING\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at;",
  order: ["claim_token","claimed_until","impl_model","impl_family","review_model","review_family","orchestrator","updated_at","id"],
  marks: [[62,63],[83,84],[128,129],[147,148],[167,168],[188,189],[208,209],[226,227],[239,240]],
  inputs: {"claim_token":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"claimed_until":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"impl_model":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"impl_family":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"review_model":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"review_family":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"orchestrator":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"updated_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"id":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["id","text"],["idempotency_key","text"],["repo","text"],["kind","text"],["ref_number","int"],["head_sha","text"],["status","text"],["claim_token","text"],["claimed_until","text"],["attempts","int"],["round","int"],["impl_model","text"],["impl_family","text"],["review_model","text"],["review_family","text"],["orchestrator","text"],["orchestrator_ref","text"],["classifier_json","text"],["shadow_decision","text"],["summary","text"],["digest_seen_at","text"],["created_at","text"],["updated_at","text"]],
  row: (v) => ({ "id": v[0], "idempotency_key": v[1], "repo": v[2], "kind": v[3], "ref_number": v[4], "head_sha": v[5], "status": v[6], "claim_token": v[7], "claimed_until": v[8], "attempts": v[9], "round": v[10], "impl_model": v[11], "impl_family": v[12], "review_model": v[13], "review_family": v[14], "orchestrator": v[15], "orchestrator_ref": v[16], "classifier_json": v[17], "shadow_decision": v[18], "summary": v[19], "digest_seen_at": v[20], "created_at": v[21], "updated_at": v[22] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/mark_job_claimed.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ claim_token?: string | null; claimed_until?: string | null; impl_model?: string | null; impl_family?: string | null; review_model?: string | null; review_family?: string | null; orchestrator?: string | null; updated_at: string; id: string }, { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string }, "maybeOne", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "idempotency_key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "kind"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "ref_number"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "head_sha"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "status"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claim_token"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claimed_until"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "attempts"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "round"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "impl_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "impl_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator_ref"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "classifier_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "shadow_decision"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "summary"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "digest_seen_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "created_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace markJobClaimed {
  type Params = { claim_token?: string | null; claimed_until?: string | null; impl_model?: string | null; impl_family?: string | null; review_model?: string | null; review_family?: string | null; orchestrator?: string | null; updated_at: string; id: string };
  type Row = { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
  }>;
}

/**
 * ```sql
 * UPDATE agent_ledger
 * SET
 *   status = 'queued',
 *   claim_token = NULL,
 *   claimed_until = NULL,
 *   updated_at = :updated_at
 * WHERE
 *   status IN ('claimed', 'running')
 *   AND claimed_until IS NOT NULL
 *   AND claimed_until < :now_iso
 *   AND attempts < :max_attempts
 * RETURNING id;
 * ```
 */
export const requeueExpiredLeases = reylo.defineSqliteQuery({
  sql: "UPDATE agent_ledger\nSET\n  status = 'queued',\n  claim_token = NULL,\n  claimed_until = NULL,\n  updated_at = :updated_at\nWHERE\n  status IN ('claimed', 'running')\n  AND claimed_until IS NOT NULL\n  AND claimed_until < :now_iso\n  AND attempts < :max_attempts\nRETURNING id;\n",
  params: ["updated_at","now_iso","max_attempts"],
  cardinality: "many",
  text: "UPDATE agent_ledger\nSET\n  status = 'queued',\n  claim_token = NULL,\n  claimed_until = NULL,\n  updated_at = ?\nWHERE\n  status IN ('claimed', 'running')\n  AND claimed_until IS NOT NULL\n  AND claimed_until < ?\n  AND attempts < ?\nRETURNING id;",
  order: ["updated_at","now_iso","max_attempts"],
  marks: [[106,107],[203,204],[222,223]],
  inputs: {"updated_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"now_iso":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"max_attempts":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false}},
  columns: [["id","text"]],
  row: (v) => ({ "id": v[0] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/requeue_expired_leases.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ updated_at: string; now_iso: string; max_attempts: number }, { id: string }, "many", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace requeueExpiredLeases {
  type Params = { updated_at: string; now_iso: string; max_attempts: number };
  type Row = { id: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
  }>;
}

/**
 * ```sql
 * UPDATE agent_ledger
 * SET
 *   status = :status,
 *   round = :round,
 *   claim_token = :claim_token,
 *   claimed_until = :claimed_until,
 *   ref_number = :ref_number,
 *   head_sha = :head_sha,
 *   review_model = :review_model,
 *   review_family = :review_family,
 *   orchestrator_ref = :orchestrator_ref,
 *   classifier_json = :classifier_json,
 *   shadow_decision = :shadow_decision,
 *   summary = :summary,
 *   updated_at = :updated_at
 * WHERE id = :id AND claim_token = :expected_claim_token
 * RETURNING
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at;
 * ```
 */
export const updateLedgerJobReport = reylo.defineSqliteQuery({
  sql: "UPDATE agent_ledger\nSET\n  status = :status,\n  round = :round,\n  claim_token = :claim_token,\n  claimed_until = :claimed_until,\n  ref_number = :ref_number,\n  head_sha = :head_sha,\n  review_model = :review_model,\n  review_family = :review_family,\n  orchestrator_ref = :orchestrator_ref,\n  classifier_json = :classifier_json,\n  shadow_decision = :shadow_decision,\n  summary = :summary,\n  updated_at = :updated_at\nWHERE id = :id AND claim_token = :expected_claim_token\nRETURNING\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at;\n",
  params: ["status","round","claim_token","claimed_until","ref_number","head_sha","review_model","review_family","orchestrator_ref","classifier_json","shadow_decision","summary","updated_at","id","expected_claim_token"],
  cardinality: "maybeOne",
  text: "UPDATE agent_ledger\nSET\n  status = ?,\n  round = ?,\n  claim_token = ?,\n  claimed_until = ?,\n  ref_number = ?,\n  head_sha = ?,\n  review_model = ?,\n  review_family = ?,\n  orchestrator_ref = ?,\n  classifier_json = ?,\n  shadow_decision = ?,\n  summary = ?,\n  updated_at = ?\nWHERE id = ? AND claim_token = ?\nRETURNING\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at;",
  order: ["status","round","claim_token","claimed_until","ref_number","head_sha","review_model","review_family","orchestrator_ref","classifier_json","shadow_decision","summary","updated_at","id","expected_claim_token"],
  marks: [[35,36],[48,49],[67,68],[88,89],[106,107],[122,123],[142,143],[163,164],[187,188],[210,211],[233,234],[248,249],[266,267],[279,280],[299,300]],
  inputs: {"status":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"round":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"claim_token":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"claimed_until":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"ref_number":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":true},"head_sha":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"review_model":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"review_family":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"orchestrator_ref":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"classifier_json":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"shadow_decision":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"summary":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"updated_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"id":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"expected_claim_token":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["id","text"],["idempotency_key","text"],["repo","text"],["kind","text"],["ref_number","int"],["head_sha","text"],["status","text"],["claim_token","text"],["claimed_until","text"],["attempts","int"],["round","int"],["impl_model","text"],["impl_family","text"],["review_model","text"],["review_family","text"],["orchestrator","text"],["orchestrator_ref","text"],["classifier_json","text"],["shadow_decision","text"],["summary","text"],["digest_seen_at","text"],["created_at","text"],["updated_at","text"]],
  row: (v) => ({ "id": v[0], "idempotency_key": v[1], "repo": v[2], "kind": v[3], "ref_number": v[4], "head_sha": v[5], "status": v[6], "claim_token": v[7], "claimed_until": v[8], "attempts": v[9], "round": v[10], "impl_model": v[11], "impl_family": v[12], "review_model": v[13], "review_family": v[14], "orchestrator": v[15], "orchestrator_ref": v[16], "classifier_json": v[17], "shadow_decision": v[18], "summary": v[19], "digest_seen_at": v[20], "created_at": v[21], "updated_at": v[22] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/update_ledger_job_report.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ status: string; round: number; claim_token?: string | null; claimed_until?: string | null; ref_number?: number | null; head_sha?: string | null; review_model?: string | null; review_family?: string | null; orchestrator_ref?: string | null; classifier_json?: string | null; shadow_decision?: string | null; summary?: string | null; updated_at: string; id: string; expected_claim_token: string }, { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string }, "maybeOne", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "idempotency_key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "kind"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "ref_number"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "head_sha"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "status"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claim_token"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claimed_until"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "attempts"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "round"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "impl_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "impl_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator_ref"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "classifier_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "shadow_decision"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "summary"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "digest_seen_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "created_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace updateLedgerJobReport {
  type Params = { status: string; round: number; claim_token?: string | null; claimed_until?: string | null; ref_number?: number | null; head_sha?: string | null; review_model?: string | null; review_family?: string | null; orchestrator_ref?: string | null; classifier_json?: string | null; shadow_decision?: string | null; summary?: string | null; updated_at: string; id: string; expected_claim_token: string };
  type Row = { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
  }>;
}

/**
 * ```sql
 * INSERT INTO agent_ledger (
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at
 * ) VALUES (
 *   :id,
 *   :idempotency_key,
 *   :repo,
 *   :kind,
 *   :ref_number,
 *   :head_sha,
 *   :status,
 *   :claim_token,
 *   :claimed_until,
 *   :attempts,
 *   :round,
 *   :impl_model,
 *   :impl_family,
 *   :review_model,
 *   :review_family,
 *   :orchestrator,
 *   :orchestrator_ref,
 *   :classifier_json,
 *   :shadow_decision,
 *   :summary,
 *   :digest_seen_at,
 *   :created_at,
 *   :updated_at
 * )
 * ON CONFLICT(idempotency_key) DO UPDATE SET
 *   status = excluded.status,
 *   ref_number = excluded.ref_number,
 *   head_sha = excluded.head_sha,
 *   round = excluded.round,
 *   orchestrator_ref = excluded.orchestrator_ref,
 *   classifier_json = excluded.classifier_json,
 *   shadow_decision = excluded.shadow_decision,
 *   summary = excluded.summary,
 *   updated_at = excluded.updated_at
 * RETURNING
 *   id,
 *   idempotency_key,
 *   repo,
 *   kind,
 *   ref_number,
 *   head_sha,
 *   status,
 *   claim_token,
 *   claimed_until,
 *   attempts,
 *   round,
 *   impl_model,
 *   impl_family,
 *   review_model,
 *   review_family,
 *   orchestrator,
 *   orchestrator_ref,
 *   classifier_json,
 *   shadow_decision,
 *   summary,
 *   digest_seen_at,
 *   created_at,
 *   updated_at;
 * ```
 */
export const upsertLedgerObservation = reylo.defineSqliteQuery({
  sql: "INSERT INTO agent_ledger (\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\n) VALUES (\n  :id,\n  :idempotency_key,\n  :repo,\n  :kind,\n  :ref_number,\n  :head_sha,\n  :status,\n  :claim_token,\n  :claimed_until,\n  :attempts,\n  :round,\n  :impl_model,\n  :impl_family,\n  :review_model,\n  :review_family,\n  :orchestrator,\n  :orchestrator_ref,\n  :classifier_json,\n  :shadow_decision,\n  :summary,\n  :digest_seen_at,\n  :created_at,\n  :updated_at\n)\nON CONFLICT(idempotency_key) DO UPDATE SET\n  status = excluded.status,\n  ref_number = excluded.ref_number,\n  head_sha = excluded.head_sha,\n  round = excluded.round,\n  orchestrator_ref = excluded.orchestrator_ref,\n  classifier_json = excluded.classifier_json,\n  shadow_decision = excluded.shadow_decision,\n  summary = excluded.summary,\n  updated_at = excluded.updated_at\nRETURNING\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at;\n",
  params: ["id","idempotency_key","repo","kind","ref_number","head_sha","status","claim_token","claimed_until","attempts","round","impl_model","impl_family","review_model","review_family","orchestrator","orchestrator_ref","classifier_json","shadow_decision","summary","digest_seen_at","created_at","updated_at"],
  cardinality: "one",
  text: "INSERT INTO agent_ledger (\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at\n) VALUES (\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?\n)\nON CONFLICT(idempotency_key) DO UPDATE SET\n  status = excluded.status,\n  ref_number = excluded.ref_number,\n  head_sha = excluded.head_sha,\n  round = excluded.round,\n  orchestrator_ref = excluded.orchestrator_ref,\n  classifier_json = excluded.classifier_json,\n  shadow_decision = excluded.shadow_decision,\n  summary = excluded.summary,\n  updated_at = excluded.updated_at\nRETURNING\n  id,\n  idempotency_key,\n  repo,\n  kind,\n  ref_number,\n  head_sha,\n  status,\n  claim_token,\n  claimed_until,\n  attempts,\n  round,\n  impl_model,\n  impl_family,\n  review_model,\n  review_family,\n  orchestrator,\n  orchestrator_ref,\n  classifier_json,\n  shadow_decision,\n  summary,\n  digest_seen_at,\n  created_at,\n  updated_at;",
  order: ["id","idempotency_key","repo","kind","ref_number","head_sha","status","claim_token","claimed_until","attempts","round","impl_model","impl_family","review_model","review_family","orchestrator","orchestrator_ref","classifier_json","shadow_decision","summary","digest_seen_at","created_at","updated_at"],
  marks: [[362,363],[367,368],[372,373],[377,378],[382,383],[387,388],[392,393],[397,398],[402,403],[407,408],[412,413],[417,418],[422,423],[427,428],[432,433],[437,438],[442,443],[447,448],[452,453],[457,458],[462,463],[467,468],[472,473]],
  inputs: {"id":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"idempotency_key":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"repo":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"kind":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"ref_number":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":true},"head_sha":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"status":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"claim_token":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"claimed_until":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"attempts":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"round":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"impl_model":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"impl_family":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"review_model":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"review_family":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"orchestrator":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"orchestrator_ref":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"classifier_json":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"shadow_decision":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"summary":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"digest_seen_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"created_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"updated_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["id","text"],["idempotency_key","text"],["repo","text"],["kind","text"],["ref_number","int"],["head_sha","text"],["status","text"],["claim_token","text"],["claimed_until","text"],["attempts","int"],["round","int"],["impl_model","text"],["impl_family","text"],["review_model","text"],["review_family","text"],["orchestrator","text"],["orchestrator_ref","text"],["classifier_json","text"],["shadow_decision","text"],["summary","text"],["digest_seen_at","text"],["created_at","text"],["updated_at","text"]],
  row: (v) => ({ "id": v[0], "idempotency_key": v[1], "repo": v[2], "kind": v[3], "ref_number": v[4], "head_sha": v[5], "status": v[6], "claim_token": v[7], "claimed_until": v[8], "attempts": v[9], "round": v[10], "impl_model": v[11], "impl_family": v[12], "review_model": v[13], "review_family": v[14], "orchestrator": v[15], "orchestrator_ref": v[16], "classifier_json": v[17], "shadow_decision": v[18], "summary": v[19], "digest_seen_at": v[20], "created_at": v[21], "updated_at": v[22] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/upsert_ledger_observation.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ id: string; idempotency_key: string; repo: string; kind: string; ref_number?: number | null; head_sha?: string | null; status: string; claim_token?: string | null; claimed_until?: string | null; attempts: number; round: number; impl_model?: string | null; impl_family?: string | null; review_model?: string | null; review_family?: string | null; orchestrator?: string | null; orchestrator_ref?: string | null; classifier_json?: string | null; shadow_decision?: string | null; summary?: string | null; digest_seen_at?: string | null; created_at: string; updated_at: string }, { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string }, "one", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
  "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "id"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "idempotency_key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "kind"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "ref_number"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "head_sha"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "status"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claim_token"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "claimed_until"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "attempts"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "round"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "impl_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "impl_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_model"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "review_family"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "orchestrator_ref"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "classifier_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "shadow_decision"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "summary"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "digest_seen_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "created_at"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace upsertLedgerObservation {
  type Params = { id: string; idempotency_key: string; repo: string; kind: string; ref_number?: number | null; head_sha?: string | null; status: string; claim_token?: string | null; claimed_until?: string | null; attempts: number; round: number; impl_model?: string | null; impl_family?: string | null; review_model?: string | null; review_family?: string | null; orchestrator?: string | null; orchestrator_ref?: string | null; classifier_json?: string | null; shadow_decision?: string | null; summary?: string | null; digest_seen_at?: string | null; created_at: string; updated_at: string };
  type Row = { id: string; idempotency_key: string; repo: string; kind: string; ref_number: number | null; head_sha: string | null; status: string; claim_token: string | null; claimed_until: string | null; attempts: number; round: number; impl_model: string | null; impl_family: string | null; review_model: string | null; review_family: string | null; orchestrator: string | null; orchestrator_ref: string | null; classifier_json: string | null; shadow_decision: string | null; summary: string | null; digest_seen_at: string | null; created_at: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["repo", "kind", "ref_number", "head_sha"] | readonly ["round"] | readonly ["rowid"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["attempts"] | readonly ["created_at"] | readonly ["id"] | readonly ["idempotency_key"] | readonly ["kind"] | readonly ["repo"] | readonly ["round"] | readonly ["status"] | readonly ["updated_at"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["id"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "agent_ledger" };
    "SQLITE_CONSTRAINT_UNIQUE": { columns: readonly ["idempotency_key"] | readonly ["repo", "kind", "ref_number", "head_sha"]; table: "agent_ledger" };
  }>;
}

/**
 * ```sql
 * INSERT INTO metric_snapshots (
 *   repo,
 *   snapshot_date,
 *   downloads_30d,
 *   downloads_1d,
 *   stars,
 *   views_1d,
 *   clones_1d,
 *   open_issues,
 *   open_prs,
 *   breakdown_json
 * ) VALUES (
 *   :repo,
 *   :snapshot_date,
 *   :downloads_30d,
 *   :downloads_1d,
 *   :stars,
 *   :views_1d,
 *   :clones_1d,
 *   :open_issues,
 *   :open_prs,
 *   :breakdown_json
 * )
 * ON CONFLICT(repo, snapshot_date) DO UPDATE SET
 *   downloads_30d = excluded.downloads_30d,
 *   downloads_1d = excluded.downloads_1d,
 *   stars = excluded.stars,
 *   views_1d = excluded.views_1d,
 *   clones_1d = excluded.clones_1d,
 *   open_issues = excluded.open_issues,
 *   open_prs = excluded.open_prs,
 *   breakdown_json = excluded.breakdown_json
 * RETURNING
 *   repo,
 *   snapshot_date,
 *   downloads_30d,
 *   downloads_1d,
 *   stars,
 *   views_1d,
 *   clones_1d,
 *   open_issues,
 *   open_prs,
 *   breakdown_json;
 * ```
 */
export const upsertMetricSnapshot = reylo.defineSqliteQuery({
  sql: "INSERT INTO metric_snapshots (\n  repo,\n  snapshot_date,\n  downloads_30d,\n  downloads_1d,\n  stars,\n  views_1d,\n  clones_1d,\n  open_issues,\n  open_prs,\n  breakdown_json\n) VALUES (\n  :repo,\n  :snapshot_date,\n  :downloads_30d,\n  :downloads_1d,\n  :stars,\n  :views_1d,\n  :clones_1d,\n  :open_issues,\n  :open_prs,\n  :breakdown_json\n)\nON CONFLICT(repo, snapshot_date) DO UPDATE SET\n  downloads_30d = excluded.downloads_30d,\n  downloads_1d = excluded.downloads_1d,\n  stars = excluded.stars,\n  views_1d = excluded.views_1d,\n  clones_1d = excluded.clones_1d,\n  open_issues = excluded.open_issues,\n  open_prs = excluded.open_prs,\n  breakdown_json = excluded.breakdown_json\nRETURNING\n  repo,\n  snapshot_date,\n  downloads_30d,\n  downloads_1d,\n  stars,\n  views_1d,\n  clones_1d,\n  open_issues,\n  open_prs,\n  breakdown_json;\n",
  params: ["repo","snapshot_date","downloads_30d","downloads_1d","stars","views_1d","clones_1d","open_issues","open_prs","breakdown_json"],
  cardinality: "one",
  text: "INSERT INTO metric_snapshots (\n  repo,\n  snapshot_date,\n  downloads_30d,\n  downloads_1d,\n  stars,\n  views_1d,\n  clones_1d,\n  open_issues,\n  open_prs,\n  breakdown_json\n) VALUES (\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?\n)\nON CONFLICT(repo, snapshot_date) DO UPDATE SET\n  downloads_30d = excluded.downloads_30d,\n  downloads_1d = excluded.downloads_1d,\n  stars = excluded.stars,\n  views_1d = excluded.views_1d,\n  clones_1d = excluded.clones_1d,\n  open_issues = excluded.open_issues,\n  open_prs = excluded.open_prs,\n  breakdown_json = excluded.breakdown_json\nRETURNING\n  repo,\n  snapshot_date,\n  downloads_30d,\n  downloads_1d,\n  stars,\n  views_1d,\n  clones_1d,\n  open_issues,\n  open_prs,\n  breakdown_json;",
  order: ["repo","snapshot_date","downloads_30d","downloads_1d","stars","views_1d","clones_1d","open_issues","open_prs","breakdown_json"],
  marks: [[180,181],[185,186],[190,191],[195,196],[200,201],[205,206],[210,211],[215,216],[220,221],[225,226]],
  inputs: {"repo":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"snapshot_date":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"downloads_30d":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"downloads_1d":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"stars":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"views_1d":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"clones_1d":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"open_issues":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"open_prs":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"breakdown_json":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["repo","text"],["snapshot_date","text"],["downloads_30d","int"],["downloads_1d","int"],["stars","int"],["views_1d","int"],["clones_1d","int"],["open_issues","int"],["open_prs","int"],["breakdown_json","text"]],
  row: (v) => ({ "repo": v[0], "snapshot_date": v[1], "downloads_30d": v[2], "downloads_1d": v[3], "stars": v[4], "views_1d": v[5], "clones_1d": v[6], "open_issues": v[7], "open_prs": v[8], "breakdown_json": v[9] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/upsert_metric_snapshot.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ repo: string; snapshot_date: string; downloads_30d: number; downloads_1d: number; stars: number; views_1d: number; clones_1d: number; open_issues: number; open_prs: number; breakdown_json: string }, { repo: string; snapshot_date: string; downloads_30d: number; downloads_1d: number; stars: number; views_1d: number; clones_1d: number; open_issues: number; open_prs: number; breakdown_json: string }, "one", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["breakdown_json"] | readonly ["clones_1d"] | readonly ["downloads_1d"] | readonly ["downloads_30d"] | readonly ["open_issues"] | readonly ["open_prs"] | readonly ["repo"] | readonly ["repo", "snapshot_date"] | readonly ["rowid"] | readonly ["snapshot_date"] | readonly ["stars"] | readonly ["views_1d"]; table: "metric_snapshots" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["breakdown_json"] | readonly ["clones_1d"] | readonly ["downloads_1d"] | readonly ["downloads_30d"] | readonly ["open_issues"] | readonly ["open_prs"] | readonly ["repo"] | readonly ["snapshot_date"] | readonly ["stars"] | readonly ["views_1d"]; table: "metric_snapshots" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["repo", "snapshot_date"]; table: "metric_snapshots" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "metric_snapshots" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "snapshot_date"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "downloads_30d"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "downloads_1d"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "stars"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "views_1d"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "clones_1d"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "open_issues"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "open_prs"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "breakdown_json"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace upsertMetricSnapshot {
  type Params = { repo: string; snapshot_date: string; downloads_30d: number; downloads_1d: number; stars: number; views_1d: number; clones_1d: number; open_issues: number; open_prs: number; breakdown_json: string };
  type Row = { repo: string; snapshot_date: string; downloads_30d: number; downloads_1d: number; stars: number; views_1d: number; clones_1d: number; open_issues: number; open_prs: number; breakdown_json: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["breakdown_json"] | readonly ["clones_1d"] | readonly ["downloads_1d"] | readonly ["downloads_30d"] | readonly ["open_issues"] | readonly ["open_prs"] | readonly ["repo"] | readonly ["repo", "snapshot_date"] | readonly ["rowid"] | readonly ["snapshot_date"] | readonly ["stars"] | readonly ["views_1d"]; table: "metric_snapshots" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["breakdown_json"] | readonly ["clones_1d"] | readonly ["downloads_1d"] | readonly ["downloads_30d"] | readonly ["open_issues"] | readonly ["open_prs"] | readonly ["repo"] | readonly ["snapshot_date"] | readonly ["stars"] | readonly ["views_1d"]; table: "metric_snapshots" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["repo", "snapshot_date"]; table: "metric_snapshots" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "metric_snapshots" };
  }>;
}

/**
 * ```sql
 * INSERT INTO repo_policies (
 *   repo,
 *   tier,
 *   enabled,
 *   blueprint,
 *   docs_repo,
 *   readme_template,
 *   overrides_json,
 *   updated_at
 * ) VALUES (
 *   :repo,
 *   :tier,
 *   :enabled,
 *   :blueprint,
 *   :docs_repo,
 *   :readme_template,
 *   :overrides_json,
 *   :updated_at
 * )
 * ON CONFLICT(repo) DO UPDATE SET
 *   tier = excluded.tier,
 *   enabled = excluded.enabled,
 *   blueprint = excluded.blueprint,
 *   docs_repo = excluded.docs_repo,
 *   readme_template = excluded.readme_template,
 *   overrides_json = excluded.overrides_json,
 *   updated_at = excluded.updated_at
 * RETURNING
 *   repo,
 *   tier,
 *   enabled,
 *   blueprint,
 *   docs_repo,
 *   readme_template,
 *   overrides_json,
 *   updated_at;
 * ```
 */
export const upsertRepoPolicy = reylo.defineSqliteQuery({
  sql: "INSERT INTO repo_policies (\n  repo,\n  tier,\n  enabled,\n  blueprint,\n  docs_repo,\n  readme_template,\n  overrides_json,\n  updated_at\n) VALUES (\n  :repo,\n  :tier,\n  :enabled,\n  :blueprint,\n  :docs_repo,\n  :readme_template,\n  :overrides_json,\n  :updated_at\n)\nON CONFLICT(repo) DO UPDATE SET\n  tier = excluded.tier,\n  enabled = excluded.enabled,\n  blueprint = excluded.blueprint,\n  docs_repo = excluded.docs_repo,\n  readme_template = excluded.readme_template,\n  overrides_json = excluded.overrides_json,\n  updated_at = excluded.updated_at\nRETURNING\n  repo,\n  tier,\n  enabled,\n  blueprint,\n  docs_repo,\n  readme_template,\n  overrides_json,\n  updated_at;\n",
  params: ["repo","tier","enabled","blueprint","docs_repo","readme_template","overrides_json","updated_at"],
  cardinality: "one",
  text: "INSERT INTO repo_policies (\n  repo,\n  tier,\n  enabled,\n  blueprint,\n  docs_repo,\n  readme_template,\n  overrides_json,\n  updated_at\n) VALUES (\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?\n)\nON CONFLICT(repo) DO UPDATE SET\n  tier = excluded.tier,\n  enabled = excluded.enabled,\n  blueprint = excluded.blueprint,\n  docs_repo = excluded.docs_repo,\n  readme_template = excluded.readme_template,\n  overrides_json = excluded.overrides_json,\n  updated_at = excluded.updated_at\nRETURNING\n  repo,\n  tier,\n  enabled,\n  blueprint,\n  docs_repo,\n  readme_template,\n  overrides_json,\n  updated_at;",
  order: ["repo","tier","enabled","blueprint","docs_repo","readme_template","overrides_json","updated_at"],
  marks: [[144,145],[149,150],[154,155],[159,160],[164,165],[169,170],[174,175],[179,180]],
  inputs: {"repo":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"tier":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"enabled":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"blueprint":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"docs_repo":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"readme_template":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"overrides_json":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"updated_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["repo","text"],["tier","text"],["enabled","int"],["blueprint","text"],["docs_repo","text"],["readme_template","text"],["overrides_json","text"],["updated_at","text"]],
  row: (v) => ({ "repo": v[0], "tier": v[1], "enabled": v[2], "blueprint": v[3], "docs_repo": v[4], "readme_template": v[5], "overrides_json": v[6], "updated_at": v[7] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/upsert_repo_policy.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ repo: string; tier: string; enabled: number; blueprint?: string | null; docs_repo?: string | null; readme_template?: string | null; overrides_json: string; updated_at: string }, { repo: string; tier: string; enabled: number; blueprint: string | null; docs_repo: string | null; readme_template: string | null; overrides_json: string; updated_at: string }, "one", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["enabled"] | readonly ["overrides_json"] | readonly ["repo"] | readonly ["rowid"] | readonly ["tier"] | readonly ["updated_at"]; table: "repo_policies" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["enabled"] | readonly ["overrides_json"] | readonly ["repo"] | readonly ["tier"] | readonly ["updated_at"]; table: "repo_policies" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["repo"]; table: "repo_policies" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "repo_policies" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "tier"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "enabled"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "blueprint"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "docs_repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "readme_template"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "overrides_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace upsertRepoPolicy {
  type Params = { repo: string; tier: string; enabled: number; blueprint?: string | null; docs_repo?: string | null; readme_template?: string | null; overrides_json: string; updated_at: string };
  type Row = { repo: string; tier: string; enabled: number; blueprint: string | null; docs_repo: string | null; readme_template: string | null; overrides_json: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["enabled"] | readonly ["overrides_json"] | readonly ["repo"] | readonly ["rowid"] | readonly ["tier"] | readonly ["updated_at"]; table: "repo_policies" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["enabled"] | readonly ["overrides_json"] | readonly ["repo"] | readonly ["tier"] | readonly ["updated_at"]; table: "repo_policies" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["repo"]; table: "repo_policies" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "repo_policies" };
  }>;
}

/**
 * ```sql
 * INSERT INTO repo_snapshots (
 *   repo,
 *   default_branch,
 *   is_archived,
 *   stars,
 *   open_issues,
 *   open_prs,
 *   latest_release,
 *   is_moonrepo,
 *   packages_json,
 *   compliance_json,
 *   synced_at
 * ) VALUES (
 *   :repo,
 *   :default_branch,
 *   :is_archived,
 *   :stars,
 *   :open_issues,
 *   :open_prs,
 *   :latest_release,
 *   :is_moonrepo,
 *   :packages_json,
 *   :compliance_json,
 *   :synced_at
 * )
 * ON CONFLICT(repo) DO UPDATE SET
 *   default_branch = excluded.default_branch,
 *   is_archived = excluded.is_archived,
 *   stars = excluded.stars,
 *   open_issues = excluded.open_issues,
 *   open_prs = excluded.open_prs,
 *   latest_release = excluded.latest_release,
 *   is_moonrepo = excluded.is_moonrepo,
 *   packages_json = excluded.packages_json,
 *   compliance_json = excluded.compliance_json,
 *   synced_at = excluded.synced_at
 * RETURNING
 *   repo,
 *   default_branch,
 *   is_archived,
 *   stars,
 *   open_issues,
 *   open_prs,
 *   latest_release,
 *   is_moonrepo,
 *   packages_json,
 *   compliance_json,
 *   synced_at;
 * ```
 */
export const upsertRepoSnapshot = reylo.defineSqliteQuery({
  sql: "INSERT INTO repo_snapshots (\n  repo,\n  default_branch,\n  is_archived,\n  stars,\n  open_issues,\n  open_prs,\n  latest_release,\n  is_moonrepo,\n  packages_json,\n  compliance_json,\n  synced_at\n) VALUES (\n  :repo,\n  :default_branch,\n  :is_archived,\n  :stars,\n  :open_issues,\n  :open_prs,\n  :latest_release,\n  :is_moonrepo,\n  :packages_json,\n  :compliance_json,\n  :synced_at\n)\nON CONFLICT(repo) DO UPDATE SET\n  default_branch = excluded.default_branch,\n  is_archived = excluded.is_archived,\n  stars = excluded.stars,\n  open_issues = excluded.open_issues,\n  open_prs = excluded.open_prs,\n  latest_release = excluded.latest_release,\n  is_moonrepo = excluded.is_moonrepo,\n  packages_json = excluded.packages_json,\n  compliance_json = excluded.compliance_json,\n  synced_at = excluded.synced_at\nRETURNING\n  repo,\n  default_branch,\n  is_archived,\n  stars,\n  open_issues,\n  open_prs,\n  latest_release,\n  is_moonrepo,\n  packages_json,\n  compliance_json,\n  synced_at;\n",
  params: ["repo","default_branch","is_archived","stars","open_issues","open_prs","latest_release","is_moonrepo","packages_json","compliance_json","synced_at"],
  cardinality: "one",
  text: "INSERT INTO repo_snapshots (\n  repo,\n  default_branch,\n  is_archived,\n  stars,\n  open_issues,\n  open_prs,\n  latest_release,\n  is_moonrepo,\n  packages_json,\n  compliance_json,\n  synced_at\n) VALUES (\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?,\n  ?\n)\nON CONFLICT(repo) DO UPDATE SET\n  default_branch = excluded.default_branch,\n  is_archived = excluded.is_archived,\n  stars = excluded.stars,\n  open_issues = excluded.open_issues,\n  open_prs = excluded.open_prs,\n  latest_release = excluded.latest_release,\n  is_moonrepo = excluded.is_moonrepo,\n  packages_json = excluded.packages_json,\n  compliance_json = excluded.compliance_json,\n  synced_at = excluded.synced_at\nRETURNING\n  repo,\n  default_branch,\n  is_archived,\n  stars,\n  open_issues,\n  open_prs,\n  latest_release,\n  is_moonrepo,\n  packages_json,\n  compliance_json,\n  synced_at;",
  order: ["repo","default_branch","is_archived","stars","open_issues","open_prs","latest_release","is_moonrepo","packages_json","compliance_json","synced_at"],
  marks: [[200,201],[205,206],[210,211],[215,216],[220,221],[225,226],[230,231],[235,236],[240,241],[245,246],[250,251]],
  inputs: {"repo":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"default_branch":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"is_archived":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"stars":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"open_issues":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"open_prs":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"latest_release":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":true},"is_moonrepo":{"type":{"kind":"integer","bits":64},"kind":"int","nullable":false},"packages_json":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"compliance_json":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"synced_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["repo","text"],["default_branch","text"],["is_archived","int"],["stars","int"],["open_issues","int"],["open_prs","int"],["latest_release","text"],["is_moonrepo","int"],["packages_json","text"],["compliance_json","text"],["synced_at","text"]],
  row: (v) => ({ "repo": v[0], "default_branch": v[1], "is_archived": v[2], "stars": v[3], "open_issues": v[4], "open_prs": v[5], "latest_release": v[6], "is_moonrepo": v[7], "packages_json": v[8], "compliance_json": v[9], "synced_at": v[10] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/upsert_repo_snapshot.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ repo: string; default_branch: string; is_archived: number; stars: number; open_issues: number; open_prs: number; latest_release?: string | null; is_moonrepo: number; packages_json: string; compliance_json: string; synced_at: string }, { repo: string; default_branch: string; is_archived: number; stars: number; open_issues: number; open_prs: number; latest_release: string | null; is_moonrepo: number; packages_json: string; compliance_json: string; synced_at: string }, "one", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["compliance_json"] | readonly ["default_branch"] | readonly ["is_archived"] | readonly ["is_moonrepo"] | readonly ["open_issues"] | readonly ["open_prs"] | readonly ["packages_json"] | readonly ["repo"] | readonly ["rowid"] | readonly ["stars"] | readonly ["synced_at"]; table: "repo_snapshots" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["compliance_json"] | readonly ["default_branch"] | readonly ["is_archived"] | readonly ["is_moonrepo"] | readonly ["open_issues"] | readonly ["open_prs"] | readonly ["packages_json"] | readonly ["repo"] | readonly ["stars"] | readonly ["synced_at"]; table: "repo_snapshots" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["repo"]; table: "repo_snapshots" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "repo_snapshots" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "repo"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "default_branch"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "is_archived"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "stars"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "open_issues"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "open_prs"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "latest_release"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "is_moonrepo"; decode(value: string | number | bigint | Uint8Array): number }, { readonly name: "packages_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "compliance_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "synced_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace upsertRepoSnapshot {
  type Params = { repo: string; default_branch: string; is_archived: number; stars: number; open_issues: number; open_prs: number; latest_release?: string | null; is_moonrepo: number; packages_json: string; compliance_json: string; synced_at: string };
  type Row = { repo: string; default_branch: string; is_archived: number; stars: number; open_issues: number; open_prs: number; latest_release: string | null; is_moonrepo: number; packages_json: string; compliance_json: string; synced_at: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["compliance_json"] | readonly ["default_branch"] | readonly ["is_archived"] | readonly ["is_moonrepo"] | readonly ["open_issues"] | readonly ["open_prs"] | readonly ["packages_json"] | readonly ["repo"] | readonly ["rowid"] | readonly ["stars"] | readonly ["synced_at"]; table: "repo_snapshots" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["compliance_json"] | readonly ["default_branch"] | readonly ["is_archived"] | readonly ["is_moonrepo"] | readonly ["open_issues"] | readonly ["open_prs"] | readonly ["packages_json"] | readonly ["repo"] | readonly ["stars"] | readonly ["synced_at"]; table: "repo_snapshots" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["repo"]; table: "repo_snapshots" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "repo_snapshots" };
  }>;
}

/**
 * ```sql
 * INSERT INTO runtime_config (
 *   key,
 *   value_json,
 *   updated_at
 * ) VALUES (
 *   :key,
 *   :value_json,
 *   :updated_at
 * )
 * ON CONFLICT(key) DO UPDATE SET
 *   value_json = excluded.value_json,
 *   updated_at = excluded.updated_at
 * RETURNING
 *   key,
 *   value_json,
 *   updated_at;
 * ```
 */
export const upsertRuntimeConfig = reylo.defineSqliteQuery({
  sql: "INSERT INTO runtime_config (\n  key,\n  value_json,\n  updated_at\n) VALUES (\n  :key,\n  :value_json,\n  :updated_at\n)\nON CONFLICT(key) DO UPDATE SET\n  value_json = excluded.value_json,\n  updated_at = excluded.updated_at\nRETURNING\n  key,\n  value_json,\n  updated_at;\n",
  params: ["key","value_json","updated_at"],
  cardinality: "one",
  text: "INSERT INTO runtime_config (\n  key,\n  value_json,\n  updated_at\n) VALUES (\n  ?,\n  ?,\n  ?\n)\nON CONFLICT(key) DO UPDATE SET\n  value_json = excluded.value_json,\n  updated_at = excluded.updated_at\nRETURNING\n  key,\n  value_json,\n  updated_at;",
  order: ["key","value_json","updated_at"],
  marks: [[76,77],[81,82],[86,87]],
  inputs: {"key":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"value_json":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false},"updated_at":{"type":{"kind":"text","encoding":"UTF-8","ill_formed":true},"kind":"text","nullable":false}},
  columns: [["key","text"],["value_json","text"],["updated_at","text"]],
  row: (v) => ({ "key": v[0], "value_json": v[1], "updated_at": v[2] }),
  valueChecks: { nonFinite: reylo.nonFiniteCheck },
  source: "src/sql/upsert_runtime_config.sql",
  drivers: [reylo.knexDriver, reylo.effectSqliteDriver, reylo.durableObjectDriver, reylo.sqliteWasmDriver, reylo.sqlJsDriver, reylo.syncSqliteDriver, reylo.bunSqliteDriver, reylo.libsqlDriver, reylo.tursoDriver, reylo.sqlitePackageDriver, reylo.sqlite3Driver, reylo.d1Driver],
}) as Query<{ key: string; value_json: string; updated_at: string }, { key: string; value_json: string; updated_at: string }, "one", "sqlite", import("reylo").SqliteQueryError<{
  "SQLITE_CONSTRAINT": { columns: readonly ["key"] | readonly ["rowid"] | readonly ["updated_at"] | readonly ["value_json"]; table: "runtime_config" };
  "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["key"] | readonly ["updated_at"] | readonly ["value_json"]; table: "runtime_config" };
  "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["key"]; table: "runtime_config" };
  "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "runtime_config" };
}>> & {
  readonly source: string;
  readonly "~standard": { readonly query: { readonly columns: readonly [{ readonly name: "key"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "value_json"; decode(value: string | number | bigint | Uint8Array): string }, { readonly name: "updated_at"; decode(value: string | number | bigint | Uint8Array): string }] } };
};
export declare namespace upsertRuntimeConfig {
  type Params = { key: string; value_json: string; updated_at: string };
  type Row = { key: string; value_json: string; updated_at: string };
  type QueryError = import("reylo").SqliteQueryError<{
    "SQLITE_CONSTRAINT": { columns: readonly ["key"] | readonly ["rowid"] | readonly ["updated_at"] | readonly ["value_json"]; table: "runtime_config" };
    "SQLITE_CONSTRAINT_NOTNULL": { columns: readonly ["key"] | readonly ["updated_at"] | readonly ["value_json"]; table: "runtime_config" };
    "SQLITE_CONSTRAINT_PRIMARYKEY": { columns: readonly ["key"]; table: "runtime_config" };
    "SQLITE_CONSTRAINT_ROWID": { columns: readonly ["rowid"]; table: "runtime_config" };
  }>;
}

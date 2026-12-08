export const INITIAL_MIGRATION_NAME = "20261208002043_initial.sql";

export const INITIAL_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS repo_policies (
  repo             TEXT PRIMARY KEY NOT NULL,
  tier             TEXT NOT NULL CHECK (tier IN ('active','wip','maintenance','unmaintained')),
  enabled          INTEGER NOT NULL DEFAULT 0,
  blueprint        TEXT,
  docs_repo        TEXT,
  readme_template  TEXT,
  overrides_json   TEXT NOT NULL DEFAULT '{}',
  updated_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS repo_snapshots (
  repo             TEXT PRIMARY KEY NOT NULL REFERENCES repo_policies(repo),
  default_branch   TEXT NOT NULL,
  is_archived      INTEGER NOT NULL DEFAULT 0,
  stars            INTEGER NOT NULL DEFAULT 0,
  open_issues      INTEGER NOT NULL DEFAULT 0,
  open_prs         INTEGER NOT NULL DEFAULT 0,
  latest_release   TEXT,
  is_moonrepo      INTEGER NOT NULL DEFAULT 0,
  packages_json    TEXT NOT NULL DEFAULT '[]',
  compliance_json  TEXT NOT NULL DEFAULT '{}',
  synced_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS metric_snapshots (
  repo             TEXT NOT NULL,
  snapshot_date    TEXT NOT NULL,
  downloads_30d    INTEGER NOT NULL DEFAULT 0,
  downloads_1d     INTEGER NOT NULL DEFAULT 0,
  stars            INTEGER NOT NULL DEFAULT 0,
  views_1d         INTEGER NOT NULL DEFAULT 0,
  clones_1d        INTEGER NOT NULL DEFAULT 0,
  open_issues      INTEGER NOT NULL DEFAULT 0,
  open_prs         INTEGER NOT NULL DEFAULT 0,
  breakdown_json   TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (repo, snapshot_date)
);

CREATE TABLE IF NOT EXISTS agent_ledger (
  id                TEXT PRIMARY KEY NOT NULL,
  idempotency_key   TEXT NOT NULL UNIQUE,
  repo              TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('issue','pr','review','renovate','tooling','skills','readme','docs','release')),
  ref_number        INTEGER,
  head_sha          TEXT,
  status            TEXT NOT NULL CHECK (status IN ('queued','claimed','running','needs_review','automerged','released','done','blocked','failed')),
  claim_token       TEXT,
  claimed_until     TEXT,
  attempts          INTEGER NOT NULL DEFAULT 0,
  round             INTEGER NOT NULL DEFAULT 1,
  impl_model        TEXT,
  impl_family       TEXT,
  review_model      TEXT,
  review_family     TEXT,
  orchestrator      TEXT,
  orchestrator_ref  TEXT,
  classifier_json   TEXT,
  shadow_decision   TEXT,
  summary           TEXT,
  digest_seen_at    TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runtime_config (
  key              TEXT PRIMARY KEY NOT NULL,
  value_json       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_ledger_status_claimed_until
  ON agent_ledger (status, claimed_until);

CREATE INDEX IF NOT EXISTS idx_agent_ledger_repo_status
  ON agent_ledger (repo, status);

CREATE INDEX IF NOT EXISTS idx_agent_ledger_digest_seen_at
  ON agent_ledger (digest_seen_at);

CREATE INDEX IF NOT EXISTS idx_repo_policies_tier
  ON repo_policies (tier);

CREATE INDEX IF NOT EXISTS idx_metric_snapshots_date
  ON metric_snapshots (snapshot_date);

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_ledger_dedup
  ON agent_ledger (repo, kind, ref_number, head_sha);
`;

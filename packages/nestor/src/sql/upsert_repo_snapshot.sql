INSERT INTO repo_snapshots (
  repo,
  default_branch,
  is_archived,
  stars,
  open_issues,
  open_prs,
  latest_release,
  is_moonrepo,
  packages_json,
  compliance_json,
  synced_at
) VALUES (
  :repo,
  :default_branch,
  :is_archived,
  :stars,
  :open_issues,
  :open_prs,
  :latest_release,
  :is_moonrepo,
  :packages_json,
  :compliance_json,
  :synced_at
)
ON CONFLICT(repo) DO UPDATE SET
  default_branch = excluded.default_branch,
  is_archived = excluded.is_archived,
  stars = excluded.stars,
  open_issues = excluded.open_issues,
  open_prs = excluded.open_prs,
  latest_release = excluded.latest_release,
  is_moonrepo = excluded.is_moonrepo,
  packages_json = excluded.packages_json,
  compliance_json = excluded.compliance_json,
  synced_at = excluded.synced_at
RETURNING
  repo,
  default_branch,
  is_archived,
  stars,
  open_issues,
  open_prs,
  latest_release,
  is_moonrepo,
  packages_json,
  compliance_json,
  synced_at;

SELECT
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
FROM repo_snapshots
WHERE repo = :repo
LIMIT 1;

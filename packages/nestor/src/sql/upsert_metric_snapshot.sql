INSERT INTO metric_snapshots (
  repo,
  snapshot_date,
  downloads_30d,
  downloads_1d,
  stars,
  views_1d,
  clones_1d,
  open_issues,
  open_prs,
  breakdown_json
) VALUES (
  :repo,
  :snapshot_date,
  :downloads_30d,
  :downloads_1d,
  :stars,
  :views_1d,
  :clones_1d,
  :open_issues,
  :open_prs,
  :breakdown_json
)
ON CONFLICT(repo, snapshot_date) DO UPDATE SET
  downloads_30d = excluded.downloads_30d,
  downloads_1d = excluded.downloads_1d,
  stars = excluded.stars,
  views_1d = excluded.views_1d,
  clones_1d = excluded.clones_1d,
  open_issues = excluded.open_issues,
  open_prs = excluded.open_prs,
  breakdown_json = excluded.breakdown_json
RETURNING
  repo,
  snapshot_date,
  downloads_30d,
  downloads_1d,
  stars,
  views_1d,
  clones_1d,
  open_issues,
  open_prs,
  breakdown_json;

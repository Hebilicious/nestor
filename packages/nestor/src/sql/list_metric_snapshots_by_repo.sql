SELECT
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
FROM metric_snapshots
WHERE repo = :repo
ORDER BY snapshot_date ASC;

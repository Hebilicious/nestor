SELECT
  repo,
  tier,
  enabled,
  blueprint,
  docs_repo,
  readme_template,
  overrides_json,
  updated_at
FROM repo_policies
WHERE tier = :tier
ORDER BY repo ASC;

INSERT INTO repo_policies (
  repo,
  tier,
  enabled,
  blueprint,
  docs_repo,
  readme_template,
  overrides_json,
  updated_at
) VALUES (
  :repo,
  :tier,
  :enabled,
  :blueprint,
  :docs_repo,
  :readme_template,
  :overrides_json,
  :updated_at
)
ON CONFLICT(repo) DO UPDATE SET
  tier = excluded.tier,
  enabled = excluded.enabled,
  blueprint = excluded.blueprint,
  docs_repo = excluded.docs_repo,
  readme_template = excluded.readme_template,
  overrides_json = excluded.overrides_json,
  updated_at = excluded.updated_at
RETURNING
  repo,
  tier,
  enabled,
  blueprint,
  docs_repo,
  readme_template,
  overrides_json,
  updated_at;

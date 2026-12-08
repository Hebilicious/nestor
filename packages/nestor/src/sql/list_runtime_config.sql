SELECT
  key,
  value_json,
  updated_at
FROM runtime_config
ORDER BY key ASC;

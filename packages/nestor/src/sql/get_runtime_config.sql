SELECT
  key,
  value_json,
  updated_at
FROM runtime_config
WHERE key = :key
LIMIT 1;

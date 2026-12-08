INSERT INTO runtime_config (
  key,
  value_json,
  updated_at
) VALUES (
  :key,
  :value_json,
  :updated_at
)
ON CONFLICT(key) DO UPDATE SET
  value_json = excluded.value_json,
  updated_at = excluded.updated_at
RETURNING
  key,
  value_json,
  updated_at;

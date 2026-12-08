UPDATE agent_ledger
SET
  digest_seen_at = :digest_seen_at,
  updated_at = :updated_at
WHERE id = :id AND digest_seen_at IS NULL
RETURNING id;

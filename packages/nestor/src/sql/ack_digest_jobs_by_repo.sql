UPDATE agent_ledger
SET
  digest_seen_at = :digest_seen_at,
  updated_at = :updated_at
WHERE repo = :repo AND digest_seen_at IS NULL
RETURNING id;

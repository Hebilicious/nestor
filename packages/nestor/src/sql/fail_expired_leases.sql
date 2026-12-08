UPDATE agent_ledger
SET
  status = 'failed',
  claim_token = NULL,
  claimed_until = NULL,
  updated_at = :updated_at
WHERE
  status IN ('claimed', 'running')
  AND claimed_until IS NOT NULL
  AND claimed_until < :now_iso
  AND attempts >= :max_attempts
RETURNING id;

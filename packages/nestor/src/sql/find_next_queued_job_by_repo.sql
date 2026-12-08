SELECT
  id,
  idempotency_key,
  repo,
  kind,
  ref_number,
  head_sha,
  status,
  claim_token,
  claimed_until,
  attempts,
  round,
  impl_model,
  impl_family,
  review_model,
  review_family,
  orchestrator,
  orchestrator_ref,
  classifier_json,
  shadow_decision,
  summary,
  digest_seen_at,
  created_at,
  updated_at
FROM agent_ledger
WHERE status = 'queued' AND repo = :repo
ORDER BY created_at ASC, id ASC
LIMIT 1;

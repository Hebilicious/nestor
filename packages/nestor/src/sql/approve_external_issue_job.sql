UPDATE agent_ledger
SET
  status = 'queued',
  classifier_json = :classifier_json,
  digest_seen_at = :digest_seen_at,
  summary = :summary,
  updated_at = :updated_at
WHERE id = :id AND status = 'needs_review' AND kind = 'issue'
RETURNING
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
  updated_at;

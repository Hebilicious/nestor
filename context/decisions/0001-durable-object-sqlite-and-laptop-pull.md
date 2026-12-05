# 0001: Durable Object SQLite Control Plane and Pull-Only Laptop Execution

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

Nestor maintains `Hebilicious`'s open-source portfolio on Cloudflare Workers (Paid plan) while executing frontier coding and cross-model review runs with OAuth subscriptions that live on the owner's laptop. The system needs configurable polling cadences, a rate-limit shield for reads, crash-safe job claiming across laptop sleep, and zero inbound connectivity to the laptop.

## Decision

1. **Use a singleton Cloudflare Durable Object with DO SQLite (`ctx.storage.sql`) instead of D1.** `reylo` natively supports DO SQLite in production and `node:sqlite` locally. DO `alarm()` allows runtime schedule changes without redeploys, and synchronous SQLite transactions inside the singleton isolate provide atomic claim leases and idempotency checks without distributed locks.
2. **Use authenticated outbound HTTPS pull from the laptop instead of T3 Connect webhooks or inbound tunnels.** The Worker enqueues frontier jobs in `agent_ledger` with lease expiry (`claimed_until`), `failed` transitions, and a unique `idempotency_key`; the laptop pulls queued jobs whenever awake and reconciles lost replies before launching.
3. **Enforce model assignment and `review_family !== impl_family` inside `NestorDO`, not in the orchestrator.** The laptop orchestrator stays a thin, swappable adapter (initially a scheduled T3 Code skill/prompt + CLI), while the single writer guarantees cross-model review invariants regardless of which orchestrator claims the job.

## Alternatives Rejected

- **Cloudflare D1:** Adds network hops and requires redeploying Cron Triggers to change sweep cadence, with no single-writer alarm coordination benefit for a single-user workload.
- **T3 Connect webhooks:** Owner explicitly declined T3 Connect; pure pull is simpler, sleep-proof, and orchestrator-agnostic.
- **Pure live GitHub/registry reads (no snapshot cache):** Risks rate limits and multi-second latency on UI/MCP reads; a write-behind `repo_snapshots` cache (without GraphQL-unsupported ETags) keeps reads sub-millisecond while GitHub stays authoritative for writes.

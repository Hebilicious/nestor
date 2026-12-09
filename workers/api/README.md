# API Worker

`@nestor/api-worker` defines the Cloudflare Worker and Alchemy deployment stack serving the built web UI, `/rpc` (`capnweb`), and `/mcp` (AcidCat MCP).

On Durable Object cold start, `NestorDO` ensures the SQLite schema and then idempotently seeds all managed repository policies and default runtime config inside a `transactionSync` block, preserving existing operator updates across redeploys.

Production deploys run automatically on pushes to `main` via Cloudflare Workers Builds (`pnpm install --frozen-lockfile && node workers/api/scripts/workers-build.ts --build-only` followed by `--deploy-only`, pinned to `NODE_VERSION=24`), while GitHub Actions runs verification only with zero deploy or seed jobs. Set the required Worker Secrets in Workers Builds (or pass `--env-file` to `tools/workers-builds-setup.nu --apply --build-token-uuid <uuid>`) before enabling push deploys.

Run `moon run api:typecheck` to verify Worker types, `moon run api:dev` to run locally against `workerd`, `moon run api:workers-builds-setup` to inspect or apply Workers Builds configuration, and `moon run api:onboard-fleet` to preview (or `-- --apply --sync` to apply) the 31-repo fleet rollout.

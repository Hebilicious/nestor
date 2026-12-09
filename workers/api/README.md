# API Worker

`@nestor/api-worker` defines the Cloudflare Worker and Alchemy deployment stack serving the built web UI, `/rpc` (`capnweb`), and `/mcp` (AcidCat MCP).

On Durable Object cold start, `NestorDO` initializes SQLite tables and idempotently seeds all managed repository policies and default runtime config inside a single synchronous transaction, preserving existing operator updates across redeploys.

Production deploys run automatically on pushes to `main` via Cloudflare Workers Builds (`workers/api/scripts/workers-build.ts`), avoiding GitHub Actions minutes on the private repository.

Run `moon run api:typecheck` to verify Worker types, `moon run api:dev` to run locally against `workerd`, and `moon run api:workers-builds-setup` to inspect or apply Workers Builds configuration.

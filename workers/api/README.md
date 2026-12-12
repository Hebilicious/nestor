# API Worker

`@nestor/api-worker` defines the Cloudflare Worker and Alchemy deployment stack serving the built web UI, `/rpc` (`capnweb`), and `/mcp` (AcidCat MCP).

On Durable Object cold start, `NestorDO` ensures the SQLite schema and then idempotently seeds all managed repository policies and default runtime config inside a `transactionSync` block, preserving existing operator updates across redeploys.

When Clef rejects a PR for exceeding its context window, Nestor requests [Jev 1.14](https://developers.cloudflare.com/ai/models/typesafe/jev-1.14.0/) through the same Workers AI binding with the [long-context header](https://docs.typesafe.ai/models#long-context). Cloudflare AI Gateway uses unified billing. If credits run out or classification fails, the PR goes to review and the sweep continues.

Production deploys run automatically on pushes to `main` via Cloudflare Workers Builds (`pnpm install --frozen-lockfile && node workers/api/scripts/workers-build.ts --build-only` followed by `--deploy-only`, pinned to `NODE_VERSION=24`), while GitHub Actions runs verification only with zero deploy or seed jobs. Set the required Worker Secrets in Workers Builds (or pass `--env-file` to `tools/workers-builds-setup.nu --apply --build-token-uuid <uuid>`) before enabling push deploys.

Run `moon run api:typecheck` to verify Worker types, `moon run api:dev` to run locally against `workerd`, `moon run api:workers-builds-setup` to inspect or apply Workers Builds configuration, and `moon run api:onboard-fleet` to preview (or `-- --apply --sync` to apply) the 31-repo fleet rollout.

# API Worker

`@nestor/api-worker` defines the Cloudflare Worker and Alchemy deployment stack serving the built web UI, `/rpc` (`capnweb`), and `/mcp` (AcidCat MCP).

On Durable Object cold start, `NestorDO` ensures the SQLite schema and then idempotently seeds the five default `runtime_config` keys inside a `transactionSync` block without pre-enrolling any repositories, preserving existing operator updates and stored repository policies across redeploys.

When Clef 2 reports that a PR exceeds its context window, Nestor sends the lockfile-filtered diff, PR description and review metadata to [Gemini Decision 1](https://developers.cloudflare.com/ai/models/google/gemini-decision-1/) through the Workers AI binding. Cloudflare AI Gateway uses unified billing. If classification fails, the PR goes to review and the sweep continues.

Production deploys run automatically on pushes to `main` via Cloudflare Workers Builds (`pnpm install --frozen-lockfile && node workers/api/scripts/workers-build.ts --build-only` followed by `--deploy-only`, pinned to `NODE_VERSION=24`), while GitHub Actions runs verification only with zero deploy or seed jobs. Set the required Worker Secrets in Workers Builds (or pass `--env-file` to `tools/workers-builds-setup.nu --apply --build-token-uuid <uuid>`) before enabling push deploys.

Run `moon run api:typecheck` to verify Worker types, `moon run api:dev` to run locally against `workerd`, `moon run api:workers-builds-setup` to inspect or apply Workers Builds configuration, `moon run api:seed -- --file portfolio.json` to enroll repositories and apply configured keys from a portfolio file, and `moon run api:onboard-fleet -- --file portfolio.json` to preview (or add `--apply --sync` to apply) a fleet update.

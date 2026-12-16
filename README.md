# Nestor

Personal open-source caretaker for `Hebilicious`'s published ecosystem: always-on Cloudflare Durable Object control plane (AcidCat `/mcp`, `/rpc`, minimal Vue 3.6 Vapor UI, DO SQLite via `reylo`, `Clef` System One classification) paired with a thin pull-only laptop orchestrator using local OAuth subscriptions.

See [prd/nestor.md](prd/nestor.md) for the full specification and [AGENTS.md](AGENTS.md) for repository conventions.

## Entry Commands

```sh
proto install
pnpm install
moon run app:verify
moon run app:hooks-install
```

Tasks are tracked locally in [Quadratique](http://quadratique.localhost) under project **`NEST`**.

## License

[MIT](LICENSE)

## Project maintenance skill

From this checkout, run `moon run app:install-nestor-skill -- /absolute/path/to/project-worktree` to install the [project skill](skills/nestor/SKILL.md), link it from the root agent guide and expose it to Claude. Review the resulting Git diff in the target checkout. Repeating the command on an aligned checkout leaves it unchanged.

When changing the distributed instructions, increment both the skill’s quoted metadata version and `NESTOR_SKILL_VERSION` in the [sweep templates](packages/nestor/src/templates.ts). The next sweep queues older copies for refresh through the usual skills job.

Nestor sweeps queue this setup for enabled active, WIP and maintenance repositories. Maintenance repositories keep their existing stack unless the owner requests modernization.

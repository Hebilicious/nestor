# Nestor

> [!WARNING]
> **Experimental & work in progress.** Nestor is under active development; configuration schemas, skills, and CLI/Worker interfaces may change without notice.

Open-source repository caretaker: an always-on Cloudflare Durable Object control plane (AcidCat `/mcp`, `/rpc`, minimal Vue 3.6 Vapor dashboard, DO SQLite via `reylo`, Workers AI classification) paired with a pull-only local orchestrator.

Nestor monitors your GitHub repositories, triages issues and pull requests, evaluates safe dependency and release PRs for GitHub auto-merge, tracks multi-registry downloads (npm, crates.io, PyPI, JSR), and delivers per-project digests and inbox briefings.

See [prd/nestor.md](prd/nestor.md) for the specification and [AGENTS.md](AGENTS.md) for repository conventions.

## Architecture

- **Control plane (`workers/api`, `packages/nestor`)**: singleton Cloudflare Durable Object (`NestorDO`) with SQLite storage, dynamic `alarm()` scheduling, atomic claim leases, cross-model review invariants (`review_family !== impl_family`), and bearer/Cloudflare Access auth.
- **Dashboard (`apps/web`)**: minimal 2-view Vue 3.6 Vapor UI (`/` overview + digest, `/repos` portfolio) over `/rpc`.
- **Local execution (`packages/cli`, `packages/node-runtime`)**: outbound HTTPS pull daemon (`pull.js`) and project inbox delivery behind a swappable `OrchestratorHarness` (ships with a T3 Code CLI adapter). External contributor PRs are never checked out or executed locally.

## Quickstart

```sh
proto install
pnpm install
moon run app:verify
moon run app:hooks-install
```

### Deploy and seed your portfolio

1. Configure environment variables using [.env.example](.env.example) (or encrypted Varlock secrets via [.env.schema](.env.schema)): `NESTOR_BEARER_TOKEN`, `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`, and `GITHUB_APP_PRIVATE_KEY` (plus optional Cloudflare Access settings).
2. Deploy the Worker with `moon run api:deploy` (or configure Cloudflare Workers Builds with `moon run api:workers-builds-setup`).
3. Copy [portfolio.example.json](portfolio.example.json) to `portfolio.json`, list your repositories and tiers, and apply it:

```sh
moon run api:seed -- --file portfolio.json
moon run api:verify-live -- --repo <owner/repo> --live-sync
```

4. Build and run the local pull service or project inbox:

```sh
moon run cli:build
moon run cli:pull -- --briefing-only --repo <owner/repo>
moon run cli:daemon -- --inbox
```

## Customizing tools and prompts

Nestor promotes open-source defaults from the ecosystem — [Kazix](https://github.com/Hebilicious/kazix) for releases, [VaporPress](https://github.com/Hebilicious/vaporpress) for docs, [`Hebilicious/renovate-config`](https://github.com/Hebilicious/renovate-config) for Renovate, and built-in blueprints (`heb-stack`, `nuxt-module`, `ts-lib`, `rust-cli`). You can switch any of them at runtime through `runtime_config['conventions']` (`nestor_config_set`) without editing code or redeploying:

- **Release tool (`conventions.release.tool`)**: `"kazix"` (default), `"custom"`, or `"none"`. With `"custom"`, configure `label`, `botLogins`, `branchPrefixes`, `titlePrefixes`, `allowedBasenames`, `allowedPathPrefixes`, `workflowMarkers`, and `instructions` for any release tool (such as Changesets, release-please, or a custom workflow).
- **Docs tool (`conventions.docs.tool`)**: `"vaporpress"` (default), `"custom"`, or `"none"`. With `"custom"`, configure `label`, `pathPrefixes`, `configBasenamePrefix`, `buildCheckPattern`, and `instructions` for any documentation tool (such as VitePress, Starlight, or Docusaurus).
- **Renovate preset (`conventions.renovatePreset`)**: `"Hebilicious/renovate-config"` (default), any preset string, or `null` to accept any Renovate config.
- **Blueprints (`conventions.blueprints`)**: override built-in blueprints or add custom slugs with `templateRepo`, `requiredChecks`, and `expectedSkills`.
- **Trusted accounts & bots (`conventions.release.botLogins`, `conventions.trustedIssueBots`, `conventions.internalAccounts`)**: authorize dedicated release GitHub Apps separately from trusted issue bots and internal organization accounts. Unrecognized same-repository bot PRs or bot issues fail closed with a message naming the exact `runtime_config['conventions']` field to configure via `nestor_config_set`.
- **Custom prompts (`conventions.prompts`)**: append custom rules via `briefingExtra`, `maintenanceExtra`, `modernizationExtra`, and `reviewExtra`.
- **Model pools (`runtime_config['models']`)**: configure your own implementation and cross-model review providers and model IDs.

Example switching to custom release/docs tools and any Renovate config:

```json
{
  "docs": {
    "buildCheckPattern": "vitepress|docs[-_:\\s/]*build",
    "label": "VitePress",
    "pathPrefixes": ["docs/", ".vitepress/"],
    "tool": "custom"
  },
  "prompts": {
    "briefingExtra": "Flag any Node 22 or ESM compatibility regressions first."
  },
  "release": {
    "allowedBasenames": ["package.json", "CHANGELOG.md"],
    "allowedPathPrefixes": [".changeset/"],
    "botLogins": ["github-actions", "github-actions[bot]"],
    "branchPrefixes": ["changeset-release/"],
    "label": "Changesets",
    "titlePrefixes": ["release: version packages", "version packages"],
    "tool": "custom",
    "workflowMarkers": ["changesets/action"]
  },
  "renovatePreset": null
}
```

## Skills

- **[Configure Nestor & author prompts](skills/nestor-configure/SKILL.md)**: guides an agent through inspecting your repositories, picking tool presets or custom blueprints, writing `portfolio.json` and `conventions`, and generating custom prompts plus a tailored project maintenance skill.
- **[Project maintenance skill](skills/nestor/SKILL.md)**: distributed into managed repositories. Run `moon run app:install-nestor-skill -- /absolute/path/to/project-worktree` from this checkout to install `.agents/skills/nestor/SKILL.md`, link it from root `AGENTS.md`, and expose it to `.claude/skills`.

When changing `skills/nestor/SKILL.md`, increment both its quoted `metadata.version` and `NESTOR_SKILL_VERSION` in [packages/nestor/src/templates.ts](packages/nestor/src/templates.ts). The next sweep queues older copies for refresh through the skills job.

## License

[MIT](LICENSE)

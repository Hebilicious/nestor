# PRD: **Nestor** — Personal Open-Source Maintenance Agent

**Status:** Peer-Reviewed by Opus 5.5 & GPT 6.2 Sol — Ready for One-Shot Build  
**Owner:** Hebilicious  
**Repository:** `/home/heb/GitHub/nestor`  
**Delivery Mode:** One-shot core build -> Pilot Phase 1 (`Hebilicious/gommage`) -> Pilot Phase 2 (3rd-party issues repo) -> Fleet rollout  
**Date:** 2026-12-05

---

## 1. Product Goal & Design Principles

**Nestor** is a personal, low-noise open-source caretaker (named after Moulinsart's unflappable butler) that keeps `Hebilicious`'s published ecosystem updated, tested, documented, released, and trending toward **0 open issues** with minimal human effort.

### Non-Negotiable Principles

1. **Human attention is precious.** Automate everything that does not require taste or architectural judgment (security/dependency updates, safe bugfix automerges, Kazix/tag releases). Never ask permission to cut a release. Deliver **per-project rollups**—what shipped automatically, and only the PRs/issues genuinely worth human review.
2. **Agent-first, minimal UI.** The primary interface is **talking to agents** over AcidCat's `/mcp` surface (and `cli`). The Web UI stays minimal: download/usage charts, open-issue burndown, and per-project status digests.
3. **Cache, not mirror.** GitHub and package registries remain authoritative for mutations; **Durable Object SQLite** keeps a read-model snapshot cache + historical time-series + execution ledger so UI/MCP reads take `<5ms` with zero live API calls and no rate-limit risk.
4. **Hard untrusted-input boundaries.**
   - **External PRs are NEVER executed locally**—evaluated strictly remotely via GitHub Actions CI and API-only System One classification.
   - **External issues (Phase 2+)** are untrusted text—prompt-injection boundary enforced before dispatching laptop worker threads (human triage gate or restricted worker profile, never raw prompt execution on a machine with passwordless `sudo`).
5. **Cloudflare Paid Control Plane + Laptop OAuth Execution Plane (Pure Pull, Zero T3 Connect).** Always-on control plane runs on Cloudflare Workers (Paid plan) with **Durable Object SQLite** + **Cloudflare Workers AI** (`Clef`). Frontier coding & review runs on the laptop using local OAuth subscriptions via a **thin, swappable orchestrator adapter** that pulls queued jobs over authenticated HTTPS.
6. **Zero hardcoded models; single-writer invariants in the Worker.** Model pools live in runtime config; the Worker assigns both implementer and cross-model reviewer (`reviewer.family !== implementer.family`) at claim time so every orchestrator obeys the same invariant.
7. **Built on `heb-stack` + `reylo`.** Reuse `AcidCat`, `Effect 4`, `XState 6`, `Vue 3.6 Vapor`, `vize`, `cssforge`, `capnweb`, `Alchemy`, `Moon` + `proto`, `Oxlint`/`Oxfmt`, `gommage`, plus `reylo` (bundled native engine, SQLite / DO SQLite) for typed `.sql` queries. Ask before adding dependencies outside this set; bespoke SDKs or a Vue-compatible chart library are welcome where warranted.

---

## 2. Live Ecosystem Inventory & Lifecycle Tiers (Snapshot: 2026-12-05)

Audited across GitHub (`Hebilicious`: **98** public non-fork repos — 94 non-archived, 4 archived), **npm** (49 packages, **64,635** downloads / 30d), **crates.io** (4 crates, **1,267** total downloads), **PyPI** (`acid-cat-catalog`, **1,028** downloads / 30d), and **JSR** (2 packages).

> **Excluded (~65 repos):** Bug reproductions (`*-repro`, `*-issue`, StackBlitz), personal sites/apps (`emmanuel-style`, `fr2027-forecaster`, `agris`, `bdo-*`, `hebilicious`), and external-org npm packages (`@zeko-labs/*`, `@lumina-dex/*`).

### Maintenance Tiers (4 User Policies + Derived `archived`)

`archived` is **derived directly from GitHub's `isArchived` flag** (not manually duplicated in `repo_policies`) while still recording passive monthly download stats for archived packages (`authjs-nuxt`, `gatsby-remark-component`).

| Tier | Source | Polling | Renovate + Bots | Issues -> Dispatch | Automerge | Auto-Release | Docs / Templates |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| **`active`** | Policy | Daily | Full preset | Yes (0-issue goal) | Yes (guarded) | Yes (automatic) | Full (`heb-stack` / skills / README / `vaporpress`, event-driven) |
| **`wip`** | Policy | Weekly | Renovate | Opt-in only | Safe deps only | **No** (pre-release) | Full `heb-stack` + skills sync |
| **`maintenance`** | Policy | Weekly | Full preset | Yes (bugfixes -> 0 issues) | Yes (guarded) | Yes (automatic) | On-demand template upgrade (e.g. `nuxt-module`); zero idle doc burn |
| **`unmaintained`** | Policy | Monthly stats | None (stop PR churn) | No | No | No | Stats only + optional archive suggestion |
| **`archived`** | Derived (`isArchived`) | Monthly stats | None | No | No | No | Read-only historical download tracking; zero GitHub writes |

### Project skill

Every enabled active, WIP or maintenance repository carries the Nestor skill in `.agents/skills/nestor/SKILL.md` and a relative link from its root `AGENTS.md`. The optional `skillsOnly` sweep skips PR, issue, release, README and docs processing. When explicitly requested, this sweep can requeue a failed skills job with remaining attempts under the original ID. Restore the current assignment in place of the failure message. Reuse open trusted skill PRs. Closed, unmerged PRs do not count as delivered work. A skills-only sweep can recover an interrupted report from a single open owner PR matching the running job and round. Send its exact head to independent review. When two skills jobs deliver the same PR and head, record reuse on the later job and preserve the first review. A quota report that requeues work returns the same job ID for immediate failover. The sweep checks the file and link separately from general template compliance. Missing setup and older or unversioned skills join the existing skills job. Include the target skill revision in the job key so prior installations do not suppress upgrades. On maintenance projects this installs only Nestor and its discovery links. The installer preserves project instructions and shares local skills with Claude through `.claude/skills`. The reporting turn stays read-only.

### Agent assignments

The laptop passes the effective tier, blueprint and template source from inventory to inboxes and newly dispatched jobs. Archived and unmaintained projects receive no work. Tier or blueprint changes refresh outstanding briefs through the same delivery rule as template changes. The first line of the brief identifies the tier and blueprint. Job assignments stay within their original scope.

An approved modernization includes adapting the template’s hidden files, writing the project’s root `AGENTS.md`, installing canonical and template-specific project skills and linking `.claude/skills`. Verify these in the proposed Git tree alongside build, CI, release setup, integration tests for supported versions and matching user docs. Reassess open reports and account for every setup gap before reporting completion. Maintenance projects receive this upgrade on demand.

### Initial Portfolio Classification

| Repo | Tier | Moon / Multi-Pkg? | Registries & Latest | 30d Downloads | ★ | Open Issues | Open PRs | Renovate? | Local T3? |
| :-- | :-- | :-: | :-- | --: | --: | --: | --: | :-: | :-: |
| `gommage` _(Pilot P1)_ | `active` | Yes (2 pkgs) | npm (`@gommage/core`, `@gommage/cli` `@0.1.0`) | **1,720** | 0 | 2 | 1 | Onboarding PR #1 | Yes |
| `acidcat` | `active` | Yes (9+ pkgs) | npm (6 `@0.27.0`), crates (2), PyPI (`0.7.0`), Pkl | **37,606** _(+1,181 crates)_ | 2 | 0 | 4 | No | Yes |
| `cssforge` | `active` | Yes (2 pkgs) | npm (2 `@0.12.0/0.1.4`), JSR (`0.12.0`) | **5,228** | 3 | 5 | 2 | No | Yes |
| `vaporpress` | `active` | Yes (4 pkgs) | npm (4 `@0.1.0`) | **1,688** | 0 | 0 | 1 | No | Yes |
| `joki-ui` | `active` | Yes | npm (`0.3.2`) | **1,622** | 0 | 0 | 1 | Yes | Yes |
| `quadratique` | `active` | Yes (6 pkgs) | npm (4 `@0.10.0`), crates (2 `@0.10.0`) | **1,246** _(+86 crates)_ | 2 | 0 | 9 | No | Yes |
| `heb-stack` | `active` | Yes | canonical stack template repo | — | 0 | 0 | 1 | No | Yes |
| `renovate-config` | `active` | No | shared Renovate preset | — | 0 | 1 | 1 | Yes | No |
| `shelfkit` | `wip` | Yes (npm+cargo) | unpublished WIP | — | 0 | 8 | 1 | No | Yes |
| `vue-query-nuxt` _(Pilot P2 cand.)_ | `maintenance` | No | npm (`0.3.0`) | **9,237** | 110 | 9 | 19 | Yes | No |
| `server-block-nuxt` _(Pilot P2 cand.)_ | `maintenance` | Yes (3 pkgs) | npm (3 `@0.3.4`) | **651** | 116 | 5 | 12 | Yes | No |
| `form-actions-nuxt` | `maintenance` | No | npm (`0.3.0`) | **414** | 136 | 16 | 21 | Yes | No |
| `vue-switch-match` | `maintenance` | Yes (2 pkgs) | npm (2 `@0.1.1`) | **69** | 1 | 1 | 4 | Yes | No |
| `dom-snapshot-nuxt` | `maintenance` | No | npm (`0.0.3`) | **23** | 9 | 1 | 8 | Yes | No |
| `nuxt-module-template` | `maintenance` | No | fresh Nuxt module template repo | — | 16 | 1 | 5 | Yes | No |
| `proto-plugins` | `maintenance` | Yes (Rust WASM) | GH Releases (`ocaml-v0.2.0`) | — | 0 | 0 | 1 | No | Yes |
| `wrangler-builds` | `maintenance` | No | npm (`0.1.0`) | **25** | 1 | 0 | 1 | No | No |
| `nitro-deploys` | `maintenance` | No | CI deploys | — | 65 | 1 | 5 | Yes | No |
| `reproduire` | `maintenance` | No | GH Action (`v0.0.9-mp`) | — | 11 | 1 | 5 | Yes | No |
| `detect-browser-es` | `maintenance` | No | GH Release (`v0.1.1`) | — | 18 | 0 | 0 | No | No |
| `ungraphql-parse-info` | `maintenance` | No | JSR (`0.1.0`) | — | 1 | 0 | 0 | No | No |
| `kodi-dual-subtitles` | `maintenance` | No | GH Release (`v1.0.0`, Python) | — | 1 | 0 | 1 | No | Yes |
| `xiaomi-aircon` | `maintenance` | No | GH Release (`v0.1.1`, Rust) | — | 0 | 0 | 1 | No | Yes |
| `talos-rpi5-radio` | `maintenance` | No | Shell / Talos config | — | 0 | 1 | 10 | Yes | Yes |
| `nats-ml` | `maintenance` | No | GH Release (`v0.0.10`, OCaml) | — | 3 | 0 | 1 | No | No |
| `mnemonic-to-private-key` | `unmaintained` | No | npm (`0.4.1`) | **413** | 12 | 1 | 0 | No | No |
| `hebilicious-eslint` | `unmaintained` | No | npm (`0.0.3-beta.3`) | **823** | 1 | 0 | 0 | No | No |
| `nuxtpress` | `unmaintained` | No | npm (`0.0.1`) | **23** | 2 | 1 | 0 | Yes | No |
| `serverless-esbuild-template` | `unmaintained` | No | GH Release (`0.1.1`) | — | 23 | 0 | 27 | No | No |
| `authjs-nuxt` | _(derived `archived`)_ | No | npm (`0.3.5`) | **1,500** | 243 | 38 | 6 | — | No |
| `gatsby-remark-component` | _(derived `archived`)_ | No | npm (`1.1.3`) | **1,832** | 34 | 0 | 18 | — | No |

---

## 3. System Architecture: Durable Object Control Plane + Thin Laptop Orchestrator

### Why Durable Object SQLite (`ctx.storage.sql`) Over D1

- **Dynamic scheduling via DO `alarm()`**: During the pilot, check for expired leases hourly, sweep enabled repositories every six hours and collect metrics daily at 03:00 UTC. The laptop checks hourly. Each alarm schedules the next before calling GitHub. The Durable Object records completed sweeps and daily snapshots separately for each repository. Failed calls remain due. A partial snapshot counts for the day and logs collector failures. Change the intervals via MCP without redeploying.
- **Atomic single-writer SQLite**: Claim leases and idempotency checks execute synchronously in-process (`ctx.storage.sql`) with zero network hop.
- **Native `reylo` support**: `reylo` supports both Cloudflare Durable Objects SQLite and `node:sqlite` (local dev/tests).
- **Workers Paid headroom**: 1M DO reqs, 400k GB-s, 25B SQLite rows read, 50M rows written, 5 GB stored included ($0 overage; our 5-year history is <25 MB).

### Auth & Credentials (Day-1 Requirements)

1. **Worker Endpoint Auth (`/mcp` and `/rpc`)**:
   - **Write/Admin capabilities** (`policy.set`, `sweep.run`, `jobs.claim`, `jobs.report`, `config.set`, `digest.ack`) require a `Bearer` token (stored as an Alchemy secret / Cloudflare Access service token, kept locally in `varlock`).
   - **Web UI (`/`, read-only `/rpc` queries, plus authenticated `nestor.digest.ack` over `/rpc`)** protected behind Cloudflare Access (or the same session token) so nobody on the internet can mutate policies, trigger sweeps, acknowledge digests, or claim jobs.
2. **GitHub Credential (`heb-release` GitHub App) & Kazix Release Engine (`kazix-app` OIDC)**:
   - Reuse your existing private GitHub App **`heb-release`** (Client ID `Iv23lierXRciGQXCgOuJ`, installed on all your repos with `contents`, `pull requests`, `issues`, and `workflows` write access plus `metadata`, `checks`, and `statuses` read access — `checks: read` and `statuses: read` are required to read GraphQL `statusCheckRollup` on private repositories) as Nestor's control-plane GitHub App.
   - The Worker mints short-lived installation tokens from `heb-release` (stored as an Alchemy secret) to label, comment, enable native GitHub auto-merge, and read repo state. Multi-repo GraphQL snapshot batches isolate per-repo errors by alias path so one inaccessible or deleted repository cannot stall the fleet sweep while single-repo calls, unattributed errors, and all-failing batches still fail loudly.
   - Repositories adopt **`Hebilicious/kazix`** (`kazix.pkl` / `.kazix/config.json` / `kazix.json` + hosted `kazix-app` OIDC `/token` exchange) as the standard fleet release setup, replacing Changesets, release-please, and per-repo `release-key` secrets. Legacy `heb-release` + Changesets workflows remain accepted during migration.

### Modular Orchestrator Boundary (Zero T3 Connect, Pure Pull)

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│           CLOUDFLARE WORKER (Paid Tier · Alchemy · heb-stack)                │
│                                                                              │
│  Auth Middleware (Bearer token / CF Access)                                  │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ AcidCat App (Effect 4 + XState 6)                                      │  │
│  │  • /mcp  ──► Primary agent surface (chat with Nestor + job pull)       │  │
│  │  • /rpc  ──► capnweb typed RPC for minimal Vue Vapor UI & CLI          │  │
│  │  • /     ──► Minimal Vue 3.6 Vapor + vize + cssforge stats/digest UI   │  │
│  └────────────────────────────────┬───────────────────────────────────────┘  │
│                                   ▼                                          │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ NestorDO (Singleton Durable Object + DO SQLite via reylo)              │  │
│  │  • DO alarm() ──► Dynamic sweep cadence                                │  │
│  │  • Atomic SQLite job leases (claimed_until + claim_token, no IO races) │  │
│  │  • Model assignment & cross-model family invariant enforced HERE       │  │
│  │  • Cloudflare Workers AI (Clef 2) ──► System One decisions  │  │
│  │  • GitHub GraphQL/REST (`heb-release`) + registry collectors           │  │
│  │  • Native GitHub auto-merge (`enablePullRequestAutoMerge`) + digest    │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
└───────────────────────────────────▲──────────────────────────────────────────┘
                                    │ Authenticated HTTPS Pull (/mcp or cli)
                                    │ (Zero T3 Connect, zero inbound ports)
┌───────────────────────────────────┴──────────────────────────────────────────┐
│                 LAPTOP EXECUTION PLANE (OAuth via CPA / Antigravity)         │
│                                                                              │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ Self-Contained Pull Service (`pull.js` / `cli:daemon` — 0 idle tokens) │  │
│  │  • Resolves poll cadence dynamically (`--interval` / env /             │  │
│  │    `nestor.config.get("schedules")`); loops single-flight with XState  │  │
│  │    drain & exponential backoff (or runs one tick via `--once`)         │  │
│  │  • Calls `nestor.jobs.claim` over HTTPS; sleeps with 0 LLM tokens idle │  │
│  │  • Runs shared `gh` external-PR safety gate & PR reconciliation        │  │
│  │  • Dispatches via swappable `OrchestratorHarness` (behind              │  │
│  │    `LaptopOrchestratorPort`): T3 CLI (`t3 thread start/list/show`)    │  │
│  │    first, swappable to other harnesses without changing pull logic     │  │
│  │  • Reports outcome or quota-fallback via `nestor.jobs.report`          │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────────┘
```

The laptop can print a full briefing for one repository or deliver decisions to T3 without claiming jobs. Each enabled repository gets one persistent T3 thread on its first unseen decision. The laptop clones a missing repository, verifies its GitHub origin, and registers the checkout in T3 if necessary. The inbox opens at the target project root to load that repository’s instructions and skills. Project inboxes run with full access. Nestor replaces idle inboxes in the wrong project or with legacy approval settings and retains their history. Stale approval cards on an interrupted Nestor delivery cannot prevent replacement when the run matches the checkpoint. Nestor never answers those cards. For GitHub work, only open issues and current PR heads qualify. Owner-authored personal feature PRs and drafts are outside Nestor maintenance scope and ignored across sweeps, diff fetches, digest decisions, and project briefs: an owner-account PR is treated as Nestor-managed (`agent`) only when its branch starts with `nestor/`, it carries the `nestor` label, or it is linked to a Nestor work/review job in `jobs_ledger` (while Renovate, Kazix/Changesets release, and external contributor PRs remain handled by their dedicated policies). Repositories exported by Copybara from a private source monorepo (such as `Hebilicious/xiaomi-aircon` and `Hebilicious/kodi-dual-subtitles` from `Hebilicious/house`) declare `overrides.upstreamSource` (`{ kind: "copybara", repo, path, publishSkill }`): Nestor never enables or triggers GitHub auto-merge on the mirror, never enqueues direct-mirror Renovate/template/docs jobs, exempts `renovate_preset` compliance on the mirror (Renovate is disabled on the mirror and managed in the source monorepo), and routes project inbox threads and instructions to the source monorepo root. Each briefing also reports missing repository setup, even when no issues or PRs are open. The laptop checks GitHub’s default branch for at least one `.agents/skills/<skill>/SKILL.md`, nonblank root `AGENTS.md` and Kazix configuration or release workflow. A legacy release workflow alone does not count as Kazix. Each gap has a stable identity so unchanged gaps stay quiet. The printed report groups gaps under Repository setup. Fixes clear on the next poll. Queued work, successful jobs, dashboards, routine CI and pending automated reviews stay quiet. The briefing gives each user problem one compact line explaining the decision, symptom or change and decisive evidence, grouping related issues and PRs and recommending an action. Human reports carry author, contributor status and dates. The project brief starts with a one-line purpose and two single-row tables. One shows stars, all open PRs, open issues excluding the Renovate dashboard, measured 30-day downloads and repository age. The other shows Kazix, Proto and Moon, toolchain pins, skills, AGENTS.md, README and website evidence. Missing metrics stay unknown. Open Issues groups related work by symptom. Actionable gives an agent plan in order: modernize first, integrate eligible Renovate updates, then reply to contributors and independently fix remaining issues after confirmation. When the briefing instructions change, Nestor refreshes outstanding decisions once in the existing thread on the next eligible poll. Empty inboxes stay quiet. Changes in overview data alone never wake an inbox. T3 agents use the maintainer’s GitHub account. Owner and viewer PRs are internal work for attribution, even if flagged for remote-only handling. Only outside human PRs receive rewrite credit. Leave repository authorship policy unchanged. Outside PRs default to an independent implementation from the default branch. Never copy or merge the patch. Link the original PR and credit its author in the replacement PR and final commit with a verified Co-authored-by trailer. It distinguishes checks for the current PR commit from default branch CI, reports approval and mergeability separately, and treats absent checks as unverified. Changes in overall check or review status can wake the inbox. The laptop gathers recent comments, commit history, latest GitHub release and selected public source excerpts before delivery. Public same-repository Renovate updates include selected tooling patches compared at the exact revisions and check steps where available. The reporting turn uses no tools. Recommendations distinguish fixes on the default branch from published releases and explain what modernization could resolve, what needs separate work and what remains uncertain. Revision hashes stay internal. The owner can reply in the thread. New decisions wake the same thread. Resolving or dismissing the last decision settles it silently. Active runs, pending approvals, snoozes and archives defer delivery and settlement. A credit or quota failure moves the briefing to the next configured provider in the same thread, including when T3 accepts the message and the run fails later. Nestor tries implementation candidates then review candidates, skipping exhausted providers. If all are exhausted, delivery remains due.

The digest accepts `includePending` to include queued, claimed and running jobs. Existing clients retain the three completed or actionable buckets by default. A Renovate batch identifies its members by PR number and commit so the briefing can show which current changes the agent is handling.

> **Why pulling lives outside T3 as a self-contained service behind `OrchestratorHarness`:** A standalone Node entrypoint (`.artifacts/cli/pull.js`, run via `moon run cli:daemon` or `--once` via `moon run cli:pull`) owns its own XState-driven polling loop without requiring systemd or keeping a T3 agent session open. Poll cadence comes dynamically from `--interval` / `NESTOR_POLL_INTERVAL` or `nestor.config.get("schedules")` in `NestorDO`, while idle ticks spend zero LLM tokens. When `NestorDO` returns a job (with model assignment and cross-model review family already locked), `runPullCycle` runs shared `gh` safety checks and delegates session lookup, isolated worktree launch, and completion polling to the configured `OrchestratorHarness` adapter (`T3CliOrchestratorAdapter` via `t3 thread` CLI first, swappable cleanly for any other CLI/harness).

---

## 4. Persistence, Caching & Crash-Safe Queue Mechanics (`reylo` + DO SQLite)

### Why Snapshot Caching Without ETags

- **Read performance & rate-limit shield**: UI and MCP reads hit `repo_snapshots` in DO SQLite (`<5ms`, 0 API calls). Sweeps refresh snapshots via batched GitHub GraphQL (25 repos polled daily uses <1% of GitHub's 5,000 points/hr budget).
- **No ETag column**: GitHub GraphQL does not support HTTP `ETag`/`304` (only REST does), and one ETag cannot cover multiple endpoints per repo. Keep caching simple; if sub-minute latency is ever needed later, GitHub webhooks into the Worker are cleaner than ETag polling.

### Durable Object Concurrency & Crash Recovery Rules

Durable Object requests can interleave across `await` boundaries on external I/O (GitHub API, Workers AI). Therefore:

1. **Atomic synchronous claims**: `nestor.jobs.claim` checks and updates `status = 'claimed'`, `claim_token`, `claimed_until = now + 45m`, and `attempts = attempts + 1` in a **single synchronous SQLite transaction** before any `await`. An optional `jobId` selects only that queued job, respecting the repository filter and never falling back to another job.
2. **Lease expiry & `failed` state**: On every sweep or claim call, expired claims (`status = 'claimed'` and `claimed_until < now`) automatically revert to `queued` (or `failed` once `attempts >= max_attempts`). Laptop sleep never strands a job.
3. **Deduplication & lost-response reconciliation**:
   - Unique index on `(repo, kind, ref_number, head_sha)` prevents duplicate queue entries.
   - Worker assigns a deterministic `client_request_id` per job attempt; before launching a worktree thread on retry, the laptop adapter checks for an existing open PR referencing `#ref_number` (or existing T3 thread) so a lost network reply after launch never spawns duplicate work.
4. **Bounded review loop**: Hard cap `max_rounds = 2` on `implement -> review -> fix` cycles; round 3 transitions to `blocked` in the project digest.

### The 5 SQLite Tables (`reylo` typed `.sql` (DO SQLite + `node:sqlite`))

```sql
-- 1. User-owned maintenance policy (archived derived from repo_snapshots.is_archived)
CREATE TABLE repo_policies (
  repo             TEXT PRIMARY KEY,          -- 'Hebilicious/gommage'
  tier             TEXT NOT NULL CHECK (tier IN ('active','wip','maintenance','unmaintained')),
  enabled          INTEGER NOT NULL DEFAULT 0,-- pilot gate (1 = active automation)
  blueprint        TEXT,                      -- 'heb-stack' | 'ts-lib' | 'rust-cli' | 'nuxt-module' | null
  docs_repo        TEXT,                      -- null (in-repo vaporpress) or 'owner/docs-repo'
  readme_template  TEXT,
  overrides_json   TEXT NOT NULL DEFAULT '{}',
  updated_at       TEXT NOT NULL
);

-- 2. <5ms read model & rate-limit shield (refreshed on scheduled sweeps)
CREATE TABLE repo_snapshots (
  repo             TEXT PRIMARY KEY REFERENCES repo_policies(repo),
  default_branch   TEXT NOT NULL,
  is_archived      INTEGER NOT NULL DEFAULT 0,-- authoritative archived state from GitHub
  stars            INTEGER NOT NULL DEFAULT 0,
  open_issues      INTEGER NOT NULL DEFAULT 0,
  open_prs         INTEGER NOT NULL DEFAULT 0,
  latest_release   TEXT,
  is_moonrepo      INTEGER NOT NULL DEFAULT 0,
  packages_json    TEXT NOT NULL DEFAULT '[]',-- [{name, registry, path, version, dl30d}]
  compliance_json  TEXT NOT NULL DEFAULT '{}',-- {renovate, hebRelease, skills, readme, blueprintDrift}
  synced_at        TEXT NOT NULL
);

-- 3. Historical time-series (GitHub deletes Traffic after 14d; registries don't aggregate)
CREATE TABLE metric_snapshots (
  repo             TEXT NOT NULL,
  snapshot_date    TEXT NOT NULL,             -- YYYY-MM-DD
  downloads_30d    INTEGER NOT NULL DEFAULT 0,
  downloads_1d     INTEGER NOT NULL DEFAULT 0,
  stars            INTEGER NOT NULL DEFAULT 0,
  views_1d         INTEGER NOT NULL DEFAULT 0,
  clones_1d        INTEGER NOT NULL DEFAULT 0,
  open_issues      INTEGER NOT NULL DEFAULT 0,
  open_prs         INTEGER NOT NULL DEFAULT 0,
  breakdown_json   TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (repo, snapshot_date)
);

-- 4. Crash-safe job queue, idempotency, cross-model tracking & per-project digest
CREATE TABLE agent_ledger (
  id                TEXT PRIMARY KEY,
  idempotency_key   TEXT NOT NULL UNIQUE,     -- 'repo:kind:ref_number:head_sha'
  repo              TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('issue','pr','review','renovate','tooling','skills','readme','docs','release')),
  ref_number        INTEGER,
  head_sha          TEXT,
  status            TEXT NOT NULL CHECK (status IN ('queued','claimed','running','needs_review','automerged','released','done','blocked','failed')),
  claim_token       TEXT,
  claimed_until     TEXT,                     -- ISO timestamp lease expiry
  attempts          INTEGER NOT NULL DEFAULT 0,
  round             INTEGER NOT NULL DEFAULT 1,-- implement->review->fix round (cap: 2)
  impl_model        TEXT,
  impl_family       TEXT,
  review_model      TEXT,
  review_family     TEXT,                     -- enforced != impl_family by Worker
  orchestrator      TEXT,                     -- e.g. 't3'
  orchestrator_ref  TEXT,                     -- thread link / run id
  classifier_json   TEXT,                     -- Clef / Gemini Decision verdict + probabilities (incl. shadow logs)
  shadow_decision   TEXT,                     -- logged in shadow mode before live automerge
  summary           TEXT,
  digest_seen_at    TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

-- 5. Runtime configuration (schedules, dynamic model pools, classifier mode & shadow toggle)
CREATE TABLE runtime_config (
  key              TEXT PRIMARY KEY,          -- 'schedules' | 'models' | 'classifier' | 'automerge'
  value_json       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
```

---

## 5. Classification and shadow-mode calibration

Clef 2 and Gemini Decision 1 evaluate typed questions and return probabilities. Neither model bills for output tokens.

- **Estimated fleet workload (~25 repos)**: ~30–60 PRs/mo + ~15–40 issues/mo + ~20–35 doc checks = **~250k–450k input tokens/month**.
- **Monthly cost at 0.5M input tokens/mo**:
  - Clef 2 on Workers AI costs $0.24 per million input tokens, or $0.12 for 500,000 tokens before allowances.
  - Gemini Decision 1 via Cloudflare AI Gateway costs $0.10 per million input tokens, or $0.05 for 500,000 tokens.
- The Worker uses `@cf/cloudflare/clef-2` for PRs, issues and documentation. When both classifier stages use the same model, one call supplies the decision.
- **Automerge mode**: The two pilot repositories use live automerge. Shadow mode records proposed merges without sending the GitHub merge request. Both modes can queue work for laptop agents. Use briefing-only mode to read the queue without claiming work.

---

## 6. Dynamic Model Routing & Cross-Model Review

Seeded in `runtime_config['models']` to match `/home/heb/.agents/AGENTS.md` (no hardcoded IDs in code):

```json
{
  "implementerPool": [
    {
      "provider": "claudeAgent",
      "model": "claude-opus-5-5",
      "family": "claude",
      "options": { "effort": "medium" }
    },
    {
      "provider": "antigravity",
      "model": "gemini-4-neon",
      "family": "gemini",
      "options": { "thought_level": "high" }
    }
  ],
  "reviewerPool": [
    {
      "provider": "codex",
      "model": "gpt-6.3-astra",
      "family": "gpt",
      "options": { "reasoningEffort": "low" }
    },
    {
      "provider": "claudeAgent",
      "model": "claude-opus-5-5",
      "family": "claude",
      "options": { "effort": "medium" }
    },
    {
      "provider": "antigravity",
      "model": "gemini-4-neon",
      "family": "gemini",
      "options": { "thought_level": "high" }
    }
  ],
  "selectionStrategy": "ordered_fallback_on_quota_limit"
}
```

- **v1 Quota Handling**: Ordered list with automatic fallback when a provider returns a usage-limit error (e.g., `claude-opus-5-5` -> `gemini-4-neon`), with optional weekly balance/headroom rotation pluggable later once real telemetry is verified.
- **Hard Cross-Model Invariant**: Enforced by `NestorDO` when creating a `kind = 'review'` job: `review_family !== impl_family`.

---

## 7. Single Merge Authority, Native Auto-Merge & Automatic Releases

### Clear Ownership per PR Class (No Renovate vs. Nestor Overlap)

Every PR class has **exactly one** merge owner, and Nestor always uses GitHub's native **`enablePullRequestAutoMerge(pullRequestId, expectedHeadOid, mergeMethod: SQUASH)`** mutation rather than racing CI during a sweep:

| PR Class | Merge Owner | Gate |
| :-- | :-- | :-- |
| **Renovate Security Alerts** (`vulnerabilityAlerts`) | **Renovate directly** (`automerge: true`) | Green required CI + branch protection |
| **Renovate dependency updates** | **Nestor** | For a trusted bot on the default branch, require green CI, mergeability, resolved reviews and a complete diff for this revision. Clef 2 evaluates the actual patch, including workflow changes and major upgrades. Only an eligible auto-merge verdict meeting the configured threshold can enable auto-merge for that head. Nestor excludes auth, crypto, security and secret paths before fetching patches. Line counts never decide eligibility. Verify the full file inventory, then omit generated lockfiles and their counts. Lockfile-only changes require review. When Clef reports a context overflow, send the same patch and description to Gemini Decision 1 through the Workers AI binding (262,144 tokens). Insufficient gateway credits or a failed classification leave the PR for review. |
| **Kazix Release PRs** (`kazix-release/<base>` by `kazix-app` / `kazix`; legacy `changeset-release/*` by `heb-release` during migration) | **Nestor** | Deterministic check (only `package.json` / `jsr.json` / `Cargo.toml` / `Cargo.lock` / `pyproject.toml` / `CHANGELOG.md` / `.kazix/{notes,releases}/*` or legacy `.changeset/*` touched + green CI) -> native GitHub auto-merge bound to `expectedHeadOid` |
| **Nestor Agent PRs** (bugfix / docs / tooling) | **Nestor** | Green CI + cross-model review approved + complete diff evaluated by `Clef 2` -> native GitHub auto-merge bound to `expectedHeadOid` |
| **Clef review or block decisions, insufficient confidence** | **Human** | Surfaces in per-project digest under _"Worth your review"_ |
| **External Contributor PRs** | **Human** _(except trivial `*.md` <50 LOC)_ | **NEVER run locally**; CI + `Clef` summary in digest |

### Automatic Releases (`Hebilicious/kazix` + `kazix-app` OIDC + Trusted Publishing)

- Standard fleet repositories declare release configuration in `kazix.pkl` (committed with `.kazix/config.json`) or `kazix.json`, record release notes via `kazix note add`, and use hosted **`kazix-app`** (`POST /webhook` on push and `POST /token` Actions OIDC exchange with zero per-repo `release-key` secrets) to open/update `kazix-release/<base>` PRs. Legacy `heb-release` + Changesets workflows remain compliant during fleet migration.
- When Nestor enables auto-merge on a green `kazix-release/<base>` (or legacy `changeset-release/*`) PR, GitHub merges it on green CI -> `kazix` / release CI cuts GitHub Releases and publishes updated versions via npm/crates/PyPI/JSR OIDC Trusted Publishing -> Nestor verifies the expected registry versions appeared and logs a single `released` bullet in the project digest.

---

## 8. AcidCat Capabilities & Minimal Web UI

### AcidCat Catalog (`packages/nestor/src/capabilities.ts`)

- **Read (`mcp`, `cli`, `web`, `rpc`)**: `nestor.inventory.list`, `nestor.metrics.overview`, `nestor.compliance.audit`, `nestor.digest.get`, `nestor.config.get`.
- **Write (Authenticated `mcp`, `cli` only — plus `digest.ack` on authenticated `web` / `rpc`)**: `nestor.inventory.sync`, `nestor.policy.set`, `nestor.metrics.collect`, `nestor.sweep.run`, `nestor.jobs.approve`, `nestor.jobs.claim`, `nestor.jobs.report`, `nestor.digest.ack`, `nestor.config.set`.

### Minimal Web UI (`apps/web` — Vue 3.6 Vapor + `vize` + `cssforge`)

Strictly **2 views**—talking to Nestor via `/mcp` remains primary:

1. **Overview (`/`)**: KPI strip (30d downloads, stars, open issues burndown toward 0, automerged count), download & burndown charts _(clean initial chart view, open to adopting a Vue-compatible chart lib upon review)_, and the **Per-Project Digest** (silent projects omitted; 3 groups: _Shipped automatically_, _Worth your review_, _Blocked_).
2. **Portfolio (`/repos`)**: Filterable by tier (`active`, `wip`, `maintenance`, `unmaintained`, `archived`), multi-package Moonrepo rollups, 30d downloads, open issues/PRs, Renovate/release status, latest release.

---

## 9. Phased Execution: Focused One-Shot Core -> Pilot P1 -> Pilot P2 -> Fleet

Both peer reviews independently confirmed the core architecture and recommended cutting the **first build** strictly to the complete end-to-end pilot loop—so we ship and prove Nestor live on `gommage` immediately instead of delaying on every fleet-wide template migration.

### Step 1 — One-Shot Core Build (`/home/heb/GitHub/nestor`)

1. Scaffold from `Hebilicious/heb-stack` (`AcidCat`, `Effect 4`, `XState 6`, `Vue 3.6 Vapor`, `vize`, `cssforge`, `capnweb`, `Alchemy`) + `reylo` (bundled native engine, SQLite / DO SQLite) + Worker bearer/Access auth.
2. Implement `NestorDO` (5 `reylo` tables, DO `alarm()`, atomic claim leases + expiry + `failed` state + unique idempotency keys + `max_rounds = 2`), `heb-release` GitHub App client, npm metrics collector, `Clef 2` `DecisionClassifier` service (with Gemini Decision 1 for PR context overflow), native GitHub `enablePullRequestAutoMerge` (starting in **shadow mode**), and per-project digest builder.
3. Implement minimal 2-view Vue Vapor UI + `nestor` CLI + self-contained external pull service (`pull.js` / `cli:daemon`, `--once` via `cli:pull`, XState drain/backoff loop + dynamic `schedules` cadence) backed by a swappable `OrchestratorHarness` and thin `t3 thread` CLI adapter (plus manual `nestor-supervisor` skill).
4. Prepare **`Hebilicious/gommage`** prerequisites: for the initial Pilot Phase 1-2 bootstrap, switch `gommage/.github/workflows/release.yml` from `GITHUB_TOKEN` to `heb-release` (later superseded in Step 4 fleet rollout by `Hebilicious/kazix` + `kazix-app` OIDC with zero per-repo `release-key` secrets), and review Renovate PR `#1` alongside upgrading `Hebilicious/renovate-config`.

### Step 2 — Pilot Phase 1: `Hebilicious/gommage` E2E Proof

- Prove the full loop on `gommage`'s real existing open issues (`#5`, `#6`) and Renovate PR `#1` (plus optional real nitpicky issue if needed after those close):
  - `policy -> snapshot -> Clef triage -> atomic job claim -> laptop T3 worktree PR (Opus/Neon) -> cross-model review (Sol/Opus/Neon, family != impl) -> shadow-mode Clef log -> native auto-merge (once calibrated) -> release PR auto-merge (legacy Changesets/heb-release during bootstrap; Kazix/kazix-app in Step 4) -> npm publish verification -> per-project digest + npm metrics`.
- Explicitly test laptop sleep / restart crash recovery (verify lease expiry & lost-reply reconciliation produce 0 duplicate PRs/threads).

### Step 3 — Pilot Phase 2: Real 3rd-Party Issues Repo

- Add the **external-issue prompt-injection guardrail** (human triage confirmation or restricted worker profile for untrusted external issue text).
- Onboard one repo with active 3rd-party issues (e.g., `Hebilicious/vue-query-nuxt` or `Hebilicious/server-block-nuxt`) to validate external issue handling, external PR remote-only boundaries, and the fresh **`nuxt-module`** template upgrade.

### Step 4 — Fleet Standardization & Multi-Registry Expansion

- Add crates.io, PyPI, JSR, and GitHub Releases collectors.
- Roll out fleet standardization blueprints (`heb-stack`, `ts-lib`, `rust-cli`, `nuxt-module`), shared `.agents/skills` + `AGENTS.md` sync, marker-managed README templates, and `vaporpress` docs migrations across all remaining `active`, `wip`, and `maintenance` repos.

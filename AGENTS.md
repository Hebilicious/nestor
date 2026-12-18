# Agent instructions for this repository

## Source of truth

- `prd/nestor.md` is the product specification and domain vocabulary. Update it when requirements or contracts change.
- `context/` is an archive. Add files there; never rewrite them. Record decisions as dated ADRs in `context/decisions/NNNN-title.md`. Each number names one ADR in the whole repository; `moon run app:check-decisions` fails on a second one.
- **ADR standard:** Record **why** a non-obvious decision was made and what alternatives were rejected, only for an owner's decision that is hard to reverse, surprising without context, and resolves a real trade-off. Never duplicate what the code or spec already states. Never use ADRs as commit logs, benchmark scoreboards, WIP branch status diaries, or incident post-mortems.

## Project maintenance

- For the policy distributed to managed repositories, read the [Nestor project skill](skills/nestor/SKILL.md). Keep the installer, sweep checks and project assignments consistent with it.
- Before changing sweeps, agent jobs or inboxes, read the maintenance tier table in `prd/nestor.md` and the live inventory for the affected projects. Use `effectiveTier` and the configured blueprint. Check what reaches the target session, which loads the target repository’s instructions.
- When planning or verifying an approved modernization, compare the proposed Git tree with the blueprint, including hidden files. Check root `AGENTS.md`, installed project skills and the Claude skills link alongside tooling, CI, release setup, compatibility tests and user docs. Carry these deliverables into the agent’s assignment and verify any remaining gaps before calling it complete.

## Effect & AcidCat architecture

- Before writing any Effect code, read `node_modules/effect/AGENTS.md` completely and follow its links when required. For anything it does not cover, read the source in `node_modules/effect/src` rather than external documentation.
- **AcidCat** is the application interface. Domain packages (starting with `packages/nestor`) own their namespace (`nestor.*`): capabilities, machines, and services. Domains are listed in `settings.acidcat` of `oxlint.config.ts`, and `packages/acidcat` is the only package that composes them; every adapter (Vue, WebMCP, CLI, MCP, capnweb) depends on the root catalog, never on a domain implementation.
- A capability reaches a surface only when its own `audience` names it. Keep write/admin capabilities behind Worker authentication (`Bearer` token / Cloudflare Access).
- **XState 6** (`@xstate/effect`) owns lifecycle, concurrency, replacement, retry, and cancellation. **Effect 4** owns computations, expected failures, services, and resources. **Vue 3.6 Vapor** observes snapshots through `@effect/atom-vue` and keeps only presentation state.
- Keep capability definitions in `capabilities.ts`, `*-capability.ts`, or `*.capabilities.ts`, and machines in `machine.ts`, `*-machine.ts`, or `*.machine.ts`.
- Headless code never touches Vue, `window`, `document`, `fetch`, `localStorage`, or other host globals directly. Browser, Node, and Cloudflare Worker/Durable Object capabilities arrive as Effect services implemented in `packages/browser-runtime`, `packages/node-runtime`, and `packages/edge-runtime`.
- Treat storage, network, GitHub API, and untrusted external issue/PR payloads as `unknown` and decode them with Effect Schema before they become application state. Mark decoding sites with `BOUNDARY:` and justify any type assertion with `SAFETY:`.
- **SQLite / Durable Object queries:** Use **`reylo`** with typed `.sql` files (DO `ctx.storage.sql` in production, `node:sqlite` in dev/test). Acquire job leases and idempotency checks synchronously inside the Durable Object before awaiting any external I/O.
- **Hard security invariants:**
  - External contributor PRs are **never** checked out, built, or executed locally.
  - Cross-model reviews always enforce `review_family !== impl_family` inside `NestorDO`.
  - Release workflows use the `heb-release` GitHub App token (`actions/create-github-app-token`), never `GITHUB_TOKEN`.

## Toolchain

- **proto installs tools (`.prototools`); Moon runs every script, check, and tool (`moon run <project>:<task>`).** Never install tools outside proto, and never run `pnpm exec`, `npx`, or raw scripts directly — run them through a Moon task (and add a Moon task when one does not exist). Do not add `package.json` scripts.
- **Write repository scripts in Nushell (`.nu`, pinned in `.prototools`) instead of bash whenever possible**, and run every script through Moon.
- Every code project has a `moon.yml`; repo-wide tools and checks live in the root `moon.yml` (`app`), including `moon run app:verify`, `moon run app:check-decisions`, and `moon run app:hooks-install`.
- Pin every dependency once in the `catalog` of `pnpm-workspace.yaml`; packages use `catalog:`. TypeScript strict, extend `tsconfig.base.json`. Ask before adding dependencies beyond `heb-stack` + `reylo`.
- TypeScript only: no JavaScript files, no `any`, no `@ts-ignore`. Vue components use `<script setup vapor lang="ts">` styled with `@hebilicious/cssforge` tokens.
- `oxlint` lints with Ultracite's presets plus the anti-slop and Effect rules, and `oxfmt` formats with Ultracite's settings; `vize` formats, lints, and type-checks Vue. Do not introduce ESLint or Prettier.
- `hk` checks each commit message with `gommage` (no AI attribution), formatting on commit, and lint, types, and `nestor:check-model-sync` on push. Install with `moon run app:hooks-install`, and fix what it reports instead of bypassing it.

## Worktrees, branches, and pull requests

- Every session works in its own worktree (`.worktrees/<branch>`) created from an up-to-date `main`. The main worktree (`/home/heb/GitHub/nestor`) always stays clean.
- Never work directly on `main`: every change reaches `main` through a pull request, squash-merged, with the pull request title as the commit on `main`.
- **One issue = one branch and one pull request** (aligned with `quadratique/SKILL.md`). When working on multiple issues in one session, create a new branch for each issue — stacked with `gh-stack` if dependent, or from `main` if independent — rather than growing one pull request across unrelated issues. When you start a subagent, tell it which branch and worktree it uses.
- **Stack large or layered work with `gh stack`** ([`.agents/skills/gh-stack/SKILL.md`](.agents/skills/gh-stack/SKILL.md)): keep layers up to date by merging up, never rebasing. Never open a pull request to `main` that holds the commits of another open pull request.
- Push the branch and open the pull request before the first handoff; its body states the evidence and carries `Refs: NEST-<n>`. Every handoff gives the clickable pull request URL.
- Merge only after the user accepts the work, or when the user's current message says to merge without review (`implement`, `integrate`).
- **"Merge" is atomic:** merge the pull request, update the main checkout (`git -C /home/heb/GitHub/nestor pull --ff-only origin main`), verify `main` and `origin/main` match, and remove the worktree once its last pull request is merged.

## Projects

- Every project (every directory with a `moon.yml`) has a `README.md`: a high-level overview and practical guide to what you can do with the project, plus intent, boundaries, and design choices that the code cannot state directly.
- Keep one source of truth for modules and tasks: never enumerate a project's modules or mirror `moon.yml` as a task reference in a `README.md` (name only the entry commands a newcomer needs).
- New app: `apps/<name>/` with `README.md`, `package.json`, `moon.yml`, `tsconfig.json`.
- New shared library: `packages/<name>/`, published inside the workspace as `@nestor/<name>`, with `README.md`, `package.json`, `moon.yml`, `tsconfig.json`.

## Skills

The skills are in [`.agents/skills`](.agents/skills); `.claude/skills` links to it, so every harness offers each one from its description.

- Any change that will be merged uses `implement`, at every step of that task; merging uses `integrate`; a pull request body uses `pr`; a change split across several pull requests uses `gh-stack`.
- Behaviour whose outcome depends on both state and an event uses `model-with-state-machines`; a machine that must never reach a bad state is checked with `statechart`.
- Any task that touches tests or evidence uses `testing`.
- Questioning a plan with the user, with decisions recorded as ADRs, uses `grill-with-docs`.
- Agent-facing prose (skills, this file) uses `writing-for-agents`; prose a human reads uses `unslop`.
- The `principle-*` skills are not offered automatically: read a principle's `SKILL.md` by its path before you cite it.
- `principle-never-block-on-the-human` covers reversible work inside a task. It never covers a merge, which waits for the user's acceptance.

## Temporary files

- Put scratch files in `.tmp/` at the repo root (git-ignored) and delete them when done.

We use Quadratique for issues: every task is an issue there. Use the `quadratique` skill (`.agents/skills/quadratique/SKILL.md`) for anything about tasks.

---
name: nestor-configure
description: Configure a self-hosted Nestor instance and author tailored maintenance prompts. Use when onboarding repositories, keeping Kazix/VaporPress defaults or configuring custom release/docs tools, defining custom blueprints or Renovate presets, authorizing custom release or issue bots, or generating custom briefing, review, and project maintenance prompts.
---

# Configure Nestor and author prompts

Turn a fresh Nestor deployment into a tailored caretaker for the owner's repositories. Keep the default open-source stack (`Kazix`, `VaporPress`, `Hebilicious/renovate-config`, `heb-stack`, `nuxt-module`) unless the owner chooses another tool. Change only what the owner picks.

## 1. Inspect the owner's repositories

Check what already exists before asking questions:

- If Nestor MCP is reachable, call `nestor_config_get` and `nestor_inventory_list` to read the current `conventions`, `models`, `schedules`, `automerge`, and managed repos.
- If the owner points at local checkouts or a GitHub owner/org, inspect existing release workflows (`.github/workflows/release*.yml`, `kazix.pkl`, `.changeset/`), docs configs (`vaporpress.config.*`, `.vitepress/`, `astro.config.*`, `docusaurus.config.*`), `renovate.json`, and existing `AGENTS.md` / `.agents/skills/`.

Completion criterion: you have a concrete list of target repositories and detected tools (or explicit unknowns to ask about).

## 2. Decide conventions and tool presets

Confirm each choice with the owner in one compact turn, presenting the built-in defaults first so switching is opt-in:

| Setting (`conventions.*`) | Built-in default | Alternatives |
| --- | --- | --- |
| `release.tool` | `"kazix"` (`Hebilicious/kazix` + `kazix-app`) | `"custom"` (configure `label`, `botLogins`, `branchPrefixes`, `titlePrefixes`, `allowedBasenames`, `allowedPathPrefixes`, `workflowMarkers`, `instructions` for any tool such as Changesets or release-please), or `"none"` |
| `docs.tool` | `"vaporpress"` (`@vaporpress/*`) | `"custom"` (configure `label`, `pathPrefixes`, `configBasenamePrefix`, `buildCheckPattern`, `instructions` for any docs tool such as VitePress, Starlight, or Docusaurus), or `"none"` |
| `renovatePreset` | `"Hebilicious/renovate-config"` | `"<owner>/<preset-repo>"`, or `null` (accept any Renovate config) |
| `blueprints` | `heb-stack`, `nuxt-module`, `ts-lib`, `rust-cli` | Override any default or add custom slugs (`^[a-z0-9][a-z0-9-]*$`) with `templateRepo`, `requiredChecks`, and `expectedSkills` |
| `release.botLogins` | Kazix default (`["kazix-app[bot]", "app/kazix-app", "kazix-app", ...]`) | Override when using a dedicated or legacy release GitHub App (include both bare GraphQL login like `"my-app"` and REST `"my-app[bot]"`); kept strictly separate from issue trust |
| `internalAccounts` / `trustedIssueBots` | `[]` (repo owner `OWNER` always trusted) | Add internal org accounts or trusted issue-opening bots (does not grant release auto-merge authority) |
| `skills` | `sourceRepo: "Hebilicious/nestor"` | Point `sourceRepo`, `installCommand`, and `canonical` skill list at the owner's fork or skill set |

When using `"kazix"` or `"vaporpress"`, omit extra fields unless the owner needs an override (such as adding a legacy release App login to `release.botLogins`). When using `"custom"`, fill in the exact bot logins, branch/title prefixes, allowed paths, workflow markers, or docs build check regex detected in step 1. Unrecognized same-repository bot PRs or bot issues fail closed with a message naming the exact `conventions` field to set via `nestor_config_set`.

Completion criterion: every field in `conventions` is either accepted at its default or explicitly overridden.

## 3. Author tailored prompts

Generate the prompt layer that matches how the owner works. Keep every instruction concrete, verifiable, and free of filler:

1. **Control-plane prompt additions (`conventions.prompts`):**
   - `briefingExtra`: extra triage or reporting rules appended to every project brief (for example, runtime support matrix, deprecation policy, or security-label rules).
   - `maintenanceExtra`: extra rules appended to every coding and Renovate-batch session (for example, package manager rules, formatter/linter constraints, or required smoke tests).
   - `modernizationExtra`: extra checklist items appended when the owner approves upgrading a repository to its blueprint.
   - `reviewExtra`: extra focus areas appended to read-only cross-model code reviews.
   - `release.instructions` and `docs.instructions`: override only if the preset's built-in release-note or docs-build command differs from the owner's workflow.

2. **Project maintenance skill (`.agents/skills/nestor/SKILL.md`):**
   - Start from [skills/nestor/SKILL.md](../nestor/SKILL.md) and adapt only the sections that depend on the owner's stack: blueprint template links, Renovate preset, release-note command, docs build check, and project-specific verification steps.
   - Keep the YAML frontmatter (`name: nestor`, `description`, `metadata.version`) intact so Nestor's skill-version check recognizes the file.
   - Keep external-PR isolation (`never check out, build, copy, cherry-pick or merge` outside patches) and tier boundaries intact.

Completion criterion: every prompt addition and any customized `SKILL.md` names concrete commands, paths, or invariants with no contradictory instructions.

## 4. Write and verify configuration

1. Write a portfolio file matching [portfolio.example.json](../../portfolio.example.json) (keep private repo lists out of git when using a public fork) with `tier` (`active`, `wip`, `maintenance`, `unmaintained`), `enabled`, `blueprint`, optional `docsRepo`, and optional `overrides` (`skipChecks`, `skipCompliance`, `summarizeExternalPrs`, `upstreamSource`).
2. Apply configuration:
   - Via MCP: call `nestor_config_set` for `"conventions"` (and `"models"`, `"schedules"`, `"automerge"` if changed), and `nestor_policy_set` for each repository.
   - Or via CLI: run `moon run api:seed -- --file <portfolio.json>` (or `moon run api:onboard-fleet -- --file <portfolio.json> --apply --sync`).
3. Verify the applied state by running `nestor_config_get` (checking `conventions` decoded without errors), `nestor_inventory_list`, and a single-repo dry-run (`nestor_sweep_run` with `{ "dryRun": true, "repo": "<owner/name>" }`) or `moon run cli:pull -- --briefing-only --repo <owner/name>`.

Completion criterion: `nestor_config_get` returns the new `conventions`, `nestor_inventory_list` matches the owner's repositories, and the dry-run or briefing output reflects the chosen release tool, docs tool, blueprints, and custom prompt instructions.

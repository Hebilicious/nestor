import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { Effect, Layer } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { evaluatePullRequestPolicy } from "./automerge-policy.ts";
import {
  BLUEPRINT_PROFILES,
  evaluateBlueprintDrift,
  getBlueprintProfile,
  hasCompliantReleaseSetup,
  hasKazixReleaseSetup,
  listBlueprintProfiles,
} from "./blueprints.ts";
import { GitHubClient } from "./github.ts";
import type {
  GitHubPullRequestSummary,
  GitHubRepoFilesSummary,
  GitHubRepoSnapshot,
} from "./github.ts";
import { nodeSqliteStoreLayer } from "./store.ts";
import {
  auditCompliance,
  deriveComplianceFlags,
  setRepoPolicy,
  syncRepoInventory,
} from "./sweep.ts";

function makeFilesSummary(
  overrides: Partial<GitHubRepoFilesSummary> = {}
): GitHubRepoFilesSummary {
  return {
    agentsMdText: "# AGENTS",
    cargoTomlText: null,
    hasSkillsDir: true,
    jsrJsonText: null,
    moonWorkspaceText: "projects:\n  - modules/*\n",
    oxfmtConfigText: "import { defineConfig } from 'oxfmt';",
    oxlintConfigText: "import { defineConfig } from 'oxlint';",
    packageJsonText: JSON.stringify({
      name: "nuxt-module-template",
      private: true,
    }),
    pnpmWorkspaceText: "packages:\n  - 'modules/*'\n",
    pyprojectText: null,
    readmeText: "# nuxt-module-template",
    releaseWorkflowText: "uses: actions/create-github-app-token@v3",
    renovateConfigText: '{"extends":["github>Hebilicious/renovate-config"]}',
    ...overrides,
  };
}

function makeSnapshot(
  repo: string,
  files: GitHubRepoFilesSummary
): GitHubRepoSnapshot {
  return {
    defaultBranch: "main",
    files,
    isArchived: false,
    issues: [],
    latestRelease: "v1.0.0",
    openIssuesCount: 0,
    openPrsCount: 0,
    pullRequests: [],
    repo,
    stars: 42,
  };
}

testEffect(
  "registers nuxt-module blueprint profile with zero drift on modernized template and detects drift on legacy modules",
  () =>
    Effect.sync(() => {
      const profiles = listBlueprintProfiles();
      assert.deepEqual(
        profiles.map((entry) => entry.blueprint),
        ["heb-stack", "ts-lib", "rust-cli", "nuxt-module"]
      );

      const nuxtProfile = getBlueprintProfile("nuxt-module");
      assert.ok(nuxtProfile !== null);
      assert.equal(
        nuxtProfile.templateRepo,
        "Hebilicious/nuxt-module-template"
      );
      assert.deepEqual(nuxtProfile, BLUEPRINT_PROFILES["nuxt-module"]);
      assert.equal(getBlueprintProfile("rust-cli")?.templateRepo, null);
      assert.equal(getBlueprintProfile("ts-lib")?.templateRepo, null);
      assert.equal(
        getBlueprintProfile("heb-stack")?.templateRepo,
        "Hebilicious/heb-stack"
      );

      const fullCompliantAllKinds = makeFilesSummary({
        cargoTomlText: '[package]\nname = "cli"\n',
      });
      for (const profile of profiles) {
        const result = evaluateBlueprintDrift(
          profile.blueprint,
          fullCompliantAllKinds
        );
        assert.equal(result.hasDrift, false);
        assert.deepEqual(result.missingChecks, []);
      }

      const rustMissingCargo = evaluateBlueprintDrift(
        "rust-cli",
        makeFilesSummary({ cargoTomlText: null })
      );
      assert.equal(rustMissingCargo.hasDrift, true);
      assert.deepEqual(rustMissingCargo.missingChecks, ["cargo_toml"]);

      const tsLibWithoutMoon = evaluateBlueprintDrift(
        "ts-lib",
        makeFilesSummary({
          moonWorkspaceText: null,
          pnpmWorkspaceText: null,
        })
      );
      assert.equal(tsLibWithoutMoon.hasDrift, false);

      const modernizedTemplate = makeFilesSummary();
      const templateDrift = evaluateBlueprintDrift(
        "nuxt-module",
        modernizedTemplate
      );
      assert.equal(templateDrift.hasDrift, false);
      assert.deepEqual(templateDrift.missingChecks, []);
      assert.equal(
        templateDrift.templateRepo,
        "Hebilicious/nuxt-module-template"
      );

      const compliantFlags = deriveComplianceFlags(
        modernizedTemplate,
        "nuxt-module"
      );
      assert.equal(compliantFlags.blueprintDrift, false);
      assert.equal(compliantFlags.hebRelease, true);
      assert.equal(compliantFlags.renovate, true);
      assert.equal(compliantFlags.skills, true);

      const legacyVueQuery = makeFilesSummary({
        agentsMdText: null,
        hasSkillsDir: false,
        moonWorkspaceText: null,
        oxfmtConfigText: null,
        oxlintConfigText: null,
        pnpmWorkspaceText: null,
        releaseWorkflowText: "token: secrets.GITHUB_TOKEN",
        renovateConfigText: '{"extends":["config:recommended"]}',
      });
      const legacyDrift = evaluateBlueprintDrift("nuxt-module", legacyVueQuery);
      assert.equal(legacyDrift.hasDrift, true);
      assert.deepEqual(legacyDrift.missingChecks, [
        "moon_workspace",
        "pnpm_workspace",
        "oxlint_config",
        "oxfmt_config",
        "renovate_preset",
        "heb_release_workflow",
        "skills_and_agents",
      ]);

      const legacyFlags = deriveComplianceFlags(legacyVueQuery, "nuxt-module");
      assert.equal(legacyFlags.blueprintDrift, true);
      assert.equal(legacyFlags.hebRelease, false);

      const noBlueprintDrift = evaluateBlueprintDrift(null, legacyVueQuery);
      assert.equal(noBlueprintDrift.hasDrift, false);
      assert.equal(noBlueprintDrift.templateRepo, null);
    })
);

testEffect(
  "syncRepoInventory and auditCompliance persist blueprint drift and expose blueprint profile metadata",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      try {
        const templateSnapshot = makeSnapshot(
          "Hebilicious/nuxt-module-template",
          makeFilesSummary()
        );
        const legacySnapshot = makeSnapshot(
          "Hebilicious/vue-query-nuxt",
          makeFilesSummary({
            agentsMdText: null,
            hasSkillsDir: false,
            moonWorkspaceText: null,
            oxfmtConfigText: null,
            oxlintConfigText: null,
            pnpmWorkspaceText: null,
            releaseWorkflowText: null,
          })
        );

        const githubLayer = Layer.succeed(
          GitHubClient,
          GitHubClient.of({
            addIssueComment: () => Effect.die("unused"),
            addLabels: () => Effect.die("unused"),
            enablePullRequestAutoMerge: () => Effect.die("unused"),
            fetchRepoSnapshots: (repos) =>
              Effect.succeed(
                [templateSnapshot, legacySnapshot].filter((entry) =>
                  repos.includes(entry.repo)
                )
              ),
          })
        );

        const layer = Layer.mergeAll(nodeSqliteStoreLayer(db), githubLayer);

        yield* Effect.gen(function* () {
          yield* setRepoPolicy({
            blueprint: "nuxt-module",
            enabled: true,
            repo: "Hebilicious/nuxt-module-template",
            tier: "active",
          });
          yield* setRepoPolicy({
            blueprint: "nuxt-module",
            enabled: true,
            repo: "Hebilicious/vue-query-nuxt",
            tier: "maintenance",
          });

          const synced = yield* syncRepoInventory({});
          assert.equal(synced.syncedRepos, 2);

          const fullAudit = yield* auditCompliance({});
          assert.equal(fullAudit.items.length, 2);

          const templateItem = fullAudit.items.find(
            (item) => item.repo === "Hebilicious/nuxt-module-template"
          );
          assert.ok(templateItem !== undefined);
          assert.equal(templateItem.blueprint, "nuxt-module");
          assert.equal(
            templateItem.templateRepo,
            "Hebilicious/nuxt-module-template"
          );
          assert.equal(templateItem.compliance.blueprintDrift, false);

          const nonCompliant = yield* auditCompliance({
            onlyNonCompliant: true,
          });
          assert.deepEqual(
            nonCompliant.items.map((item) => item.repo),
            ["Hebilicious/vue-query-nuxt"]
          );
          assert.equal(nonCompliant.items[0]?.blueprint, "nuxt-module");
          assert.equal(
            nonCompliant.items[0]?.templateRepo,
            "Hebilicious/nuxt-module-template"
          );
          assert.equal(nonCompliant.items[0]?.compliance.blueprintDrift, true);
        }).pipe(Effect.provide(layer));
      } finally {
        db.close();
      }
    })
);

function makeKazixPullRequest(
  overrides: Partial<GitHubPullRequestSummary> = {}
): GitHubPullRequestSummary {
  return {
    additions: 18,
    authorAssociation: "NONE",
    authorLogin: "app/kazix-app",
    autoMergeEnabled: false,
    baseRefName: "main",
    body: "## Releases\n\n### core (core@0.2.0)",
    changedFiles: 3,
    checksState: "SUCCESS",
    createdAt: "2026-12-09T00:00:00Z",
    deletions: 4,
    files: [
      "packages/core/package.json",
      "packages/core/CHANGELOG.md",
      ".kazix/notes/add-streaming.json",
    ],
    hasUnresolvedReviewThreads: false,
    headRefName: "kazix-release/main",
    headRefOid: "kazixhead123",
    id: "PR_kazix_1",
    isCrossRepository: false,
    isDraft: false,
    labels: [],
    mergeStateStatus: "CLEAN",
    mergeable: "MERGEABLE",
    number: 77,
    title: "Release core 0.2.0",
    updatedAt: "2026-12-09T00:05:00Z",
    ...overrides,
  };
}

testEffect(
  "recognizes Kazix configs and workflows as compliant release setups while preserving legacy heb-release support",
  () =>
    Effect.sync(() => {
      const kazixPklOnly = makeFilesSummary({
        kazixPklText: 'amends "package://pkg.pkl-lang.org/.../Kazix.pkl"',
        releaseWorkflowText: null,
      });
      assert.equal(hasKazixReleaseSetup(kazixPklOnly), true);
      assert.equal(hasCompliantReleaseSetup(kazixPklOnly), true);
      assert.equal(
        evaluateBlueprintDrift("heb-stack", kazixPklOnly).hasDrift,
        false
      );

      const kazixJsonOnly = makeFilesSummary({
        kazixConfigText: '{"release":{"mode":"deterministic"}}',
        releaseWorkflowText: null,
      });
      assert.equal(hasKazixReleaseSetup(kazixJsonOnly), true);
      assert.equal(
        deriveComplianceFlags(kazixJsonOnly, "ts-lib").hebRelease,
        true
      );

      const kazixActionWorkflow = makeFilesSummary({
        releaseWorkflowText:
          "- uses: Hebilicious/kazix@v1\n  with:\n    oidc-url: https://kazix-app.example.workers.dev",
      });
      assert.equal(hasKazixReleaseSetup(kazixActionWorkflow), true);
      assert.equal(hasCompliantReleaseSetup(kazixActionWorkflow), true);

      const badTokenWorkflow = makeFilesSummary({
        kazixConfigText: null,
        kazixPklText: null,
        releaseWorkflowText: [
          "- uses: Hebilicious/kazix@v1",
          "  env:",
          "    GH_TOKEN: $",
          "{{ secrets.GITHUB_TOKEN }}",
        ]
          .join("\n")
          .replace("$\n{{", "${{"),
      });
      assert.equal(hasKazixReleaseSetup(badTokenWorkflow), false);
      assert.equal(hasCompliantReleaseSetup(badTokenWorkflow), false);
      assert.deepEqual(
        evaluateBlueprintDrift("ts-lib", badTokenWorkflow).missingChecks,
        ["heb_release_workflow"]
      );

      const legacyHebRelease = makeFilesSummary({
        kazixConfigText: null,
        kazixPklText: null,
        releaseWorkflowText: "uses: actions/create-github-app-token@v3",
      });
      assert.equal(hasCompliantReleaseSetup(legacyHebRelease), true);
    })
);

testEffect(
  "automerge-policy deterministically auto-merges green kazix-release/* PRs and blocks unexpected paths, failing CI, or forks",
  () =>
    Effect.sync(() => {
      const policyOptions = {
        crossModelReviewApproved: false,
        maxLoc: 400,
      };

      const greenJsRustRelease = evaluatePullRequestPolicy(
        makeKazixPullRequest({
          files: [
            "packages/core/package.json",
            "jsr.json",
            "crates/cli/Cargo.toml",
            "Cargo.lock",
            "CHANGELOG.md",
            ".kazix/notes/add-streaming.json",
            ".kazix/releases/core/0.2.0/release.md",
          ],
        }),
        policyOptions
      );
      assert.equal(
        greenJsRustRelease.outcome,
        "deterministic_automerge_release"
      );
      assert.equal(greenJsRustRelease.kind, "release");

      const dirtyCodeFile = evaluatePullRequestPolicy(
        makeKazixPullRequest({
          files: ["packages/core/package.json", "src/index.ts"],
        }),
        policyOptions
      );
      assert.equal(dirtyCodeFile.outcome, "needs_review");
      assert.equal(dirtyCodeFile.kind, "release");

      const failingChecks = evaluatePullRequestPolicy(
        makeKazixPullRequest({ checksState: "FAILURE" }),
        policyOptions
      );
      assert.equal(failingChecks.outcome, "needs_review");

      const spoofedFork = evaluatePullRequestPolicy(
        makeKazixPullRequest({
          authorLogin: "external-fork-user",
          isCrossRepository: true,
        }),
        policyOptions
      );
      assert.equal(spoofedFork.outcome, "external_needs_review");
    })
);

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { Effect, Layer } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import {
  BLUEPRINT_PROFILES,
  evaluateBlueprintDrift,
  getBlueprintProfile,
  hasCompliantReleaseSetup,
  hasKazixReleaseSetup,
  hasShaPinnedWorkflowActions,
  listBlueprintProfiles,
  parseUpstreamSourceOverride,
} from "./blueprints.ts";
import { GitHubClient } from "./github.ts";
import type { GitHubRepoFilesSummary, GitHubRepoSnapshot } from "./github.ts";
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
    nestorSkillText: null,
    agentsMdText: "# AGENTS",
    cargoTomlText: null,
    ciWorkflowText:
      "- uses: actions/checkout@0123456789abcdef0123456789abcdef01234567",
    hasSkillsDir: true,
    jsrJsonText: null,
    kazixConfigText: null,
    kazixPklText: null,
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
    releaseWorkflowText:
      "uses: actions/create-github-app-token@a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
    renovateConfigText: '{"extends":["github>Hebilicious/renovate-config"]}',
    skillNames: ["implement", "pr", "testing", "typescript-best-practices"],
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
    mergedPullRequests: [],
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
        ciWorkflowText: "- uses: actions/checkout@v4",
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
        "sha_pinned_actions",
        "skills_and_agents",
      ]);

      const legacyFlags = deriveComplianceFlags(legacyVueQuery, "nuxt-module");
      assert.equal(legacyFlags.blueprintDrift, true);
      assert.equal(legacyFlags.hebRelease, false);
      assert.equal(legacyFlags.shaPinnedActions, false);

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
            fetchRepoReleases: () =>
              Effect.succeed({ releaseCount: 0, totalAssetDownloads: 0 }),
            fetchRepoSnapshots: (repos) =>
              Effect.succeed(
                [templateSnapshot, legacySnapshot].filter((entry) =>
                  repos.includes(entry.repo)
                )
              ),
            fetchRepoTraffic: () => Effect.succeed({ clones: [], views: [] }),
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
          "- uses: Hebilicious/kazix@a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2\n  with:\n    oidc-url: https://kazix-app.example.workers.dev",
      });
      assert.equal(hasKazixReleaseSetup(kazixActionWorkflow), true);
      assert.equal(hasCompliantReleaseSetup(kazixActionWorkflow), true);

      const badTokenWorkflow = makeFilesSummary({
        kazixConfigText: null,
        kazixPklText: null,
        releaseWorkflowText: [
          "- uses: Hebilicious/kazix@a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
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
        releaseWorkflowText:
          "uses: actions/create-github-app-token@a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
      });
      assert.equal(hasCompliantReleaseSetup(legacyHebRelease), true);
    })
);

testEffect(
  "evaluates sha_pinned_actions across CI/release workflows, honors skipChecks/skipCompliance overrides, and persists audit results to repo_snapshots.compliance_json",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      try {
        const unpinnedFiles = makeFilesSummary({
          ciWorkflowText: [
            "steps:",
            "  - uses: ./local-action",
            "  - uses: docker://alpine:3.20",
            "  - uses: actions/checkout@v4",
          ].join("\n"),
          oxfmtConfigText: null,
        });
        assert.equal(hasShaPinnedWorkflowActions(unpinnedFiles), false);
        const unpinnedDrift = evaluateBlueprintDrift(
          "heb-stack",
          unpinnedFiles
        );
        assert.equal(unpinnedDrift.hasDrift, true);
        assert.deepEqual(unpinnedDrift.missingChecks, [
          "oxfmt_config",
          "sha_pinned_actions",
        ]);

        const partialOverride = evaluateBlueprintDrift(
          "heb-stack",
          unpinnedFiles,
          { skipChecks: ["sha_pinned_actions"] }
        );
        assert.equal(partialOverride.hasDrift, true);
        assert.deepEqual(partialOverride.missingChecks, ["oxfmt_config"]);
        assert.deepEqual(partialOverride.skippedChecks, ["sha_pinned_actions"]);

        const fullOverride = evaluateBlueprintDrift(
          "heb-stack",
          unpinnedFiles,
          {
            skipCompliance: true,
          }
        );
        assert.equal(fullOverride.hasDrift, false);
        assert.deepEqual(fullOverride.missingChecks, []);
        assert.equal(fullOverride.skippedChecks.length, 8);

        const driftedSnapshot = makeSnapshot(
          "Hebilicious/custom-ts",
          unpinnedFiles
        );
        const githubLayer = Layer.succeed(
          GitHubClient,
          GitHubClient.of({
            addIssueComment: () => Effect.die("unused"),
            addLabels: () => Effect.die("unused"),
            enablePullRequestAutoMerge: () => Effect.die("unused"),
            fetchRepoReleases: () =>
              Effect.succeed({ releaseCount: 0, totalAssetDownloads: 0 }),
            fetchRepoSnapshots: () => Effect.succeed([driftedSnapshot]),
            fetchRepoTraffic: () => Effect.succeed({ clones: [], views: [] }),
          })
        );
        const layer = Layer.mergeAll(nodeSqliteStoreLayer(db), githubLayer);

        yield* Effect.gen(function* () {
          yield* setRepoPolicy({
            blueprint: "ts-lib",
            enabled: true,
            overrides: {},
            repo: "Hebilicious/custom-ts",
            tier: "active",
          });
          yield* syncRepoInventory({});

          const beforeOverride = yield* auditCompliance({
            onlyNonCompliant: true,
            repo: "Hebilicious/custom-ts",
          });
          assert.equal(beforeOverride.items.length, 1);
          assert.deepEqual(beforeOverride.items[0]?.missingChecks, [
            "oxfmt_config",
            "sha_pinned_actions",
          ]);
          assert.equal(
            beforeOverride.items[0]?.compliance.shaPinnedActions,
            false
          );

          // Enable skipChecks override via policySet, then re-run compliance.audit and confirm repo_snapshots persists updated compliance_json.
          yield* setRepoPolicy({
            blueprint: "ts-lib",
            enabled: true,
            overrides: { skipChecks: ["oxfmt_config", "sha_pinned_actions"] },
            repo: "Hebilicious/custom-ts",
            tier: "active",
          });

          const afterOverride = yield* auditCompliance({
            repo: "Hebilicious/custom-ts",
          });
          assert.equal(afterOverride.items.length, 1);
          assert.equal(
            afterOverride.items[0]?.compliance.blueprintDrift,
            false
          );
          assert.deepEqual(afterOverride.items[0]?.missingChecks, []);
          assert.deepEqual(afterOverride.items[0]?.skippedChecks, [
            "oxfmt_config",
            "sha_pinned_actions",
          ]);

          const onlyNonCompliant = yield* auditCompliance({
            onlyNonCompliant: true,
            repo: "Hebilicious/custom-ts",
          });
          assert.equal(onlyNonCompliant.items.length, 0);

          // Regression check: enabling skipCompliance then disabling it again does not fabricate drift on satisfied checks.
          yield* setRepoPolicy({
            blueprint: "ts-lib",
            enabled: true,
            overrides: { skipCompliance: true },
            repo: "Hebilicious/custom-ts",
            tier: "active",
          });
          const skippedAll = yield* auditCompliance({
            repo: "Hebilicious/custom-ts",
          });
          assert.equal(skippedAll.items[0]?.compliance.blueprintDrift, false);
          assert.equal(skippedAll.items[0]?.skippedChecks?.length, 6);

          yield* setRepoPolicy({
            blueprint: "ts-lib",
            enabled: true,
            overrides: {},
            repo: "Hebilicious/custom-ts",
            tier: "active",
          });
          const reEnabled = yield* auditCompliance({
            repo: "Hebilicious/custom-ts",
          });
          assert.deepEqual(reEnabled.items[0]?.missingChecks, [
            "sha_pinned_actions",
          ]);
        }).pipe(Effect.provide(layer));
      } finally {
        db.close();
      }
    })
);

testEffect(
  "Copybara upstreamSource override parses cleanly and exempts renovate_preset drift on mirrors",
  () =>
    Effect.sync(() => {
      const overrides = {
        upstreamSource: {
          kind: "copybara",
          path: "aircon",
          publishSkill: ".agents/skills/publish/SKILL.md",
          repo: "Hebilicious/house",
        },
      };
      const parsed = parseUpstreamSourceOverride(overrides);
      assert.deepEqual(parsed, {
        kind: "copybara",
        path: "aircon",
        publishSkill: ".agents/skills/publish/SKILL.md",
        repo: "Hebilicious/house",
      });
      assert.equal(parseUpstreamSourceOverride({}), null);

      const mirrorFiles = makeFilesSummary({
        agentsMdText: "# Agent guide\n[Nestor](.agents/skills/nestor/SKILL.md)",
        cargoTomlText: '[package]\nname = "aircon"\n',
        ciWorkflowText:
          "steps:\n  - uses: actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd\n",
        hasSkillsDir: true,
        kazixPklText: 'name = "aircon"\nwebhookReleasePr = false\n',
        renovateConfigText: JSON.stringify({ enabled: false }),
      });
      const drift = evaluateBlueprintDrift("rust-cli", mirrorFiles, overrides);
      assert.equal(drift.hasDrift, false);
      assert.deepEqual(drift.missingChecks, []);
      assert.deepEqual(drift.skippedChecks, ["renovate_preset"]);

      // Invalid unrelated compliance override must not disarm upstreamSource parsing or renovate_preset exemption.
      const malformedSiblingOverrides = {
        skipChecks: ["unknown_check"],
        upstreamSource: overrides.upstreamSource,
      };
      assert.deepEqual(
        parseUpstreamSourceOverride(malformedSiblingOverrides),
        parsed
      );
      const driftWithMalformedSibling = evaluateBlueprintDrift(
        "rust-cli",
        mirrorFiles,
        malformedSiblingOverrides
      );
      assert.equal(driftWithMalformedSibling.hasDrift, false);
      assert.deepEqual(driftWithMalformedSibling.skippedChecks, [
        "renovate_preset",
      ]);
    })
);

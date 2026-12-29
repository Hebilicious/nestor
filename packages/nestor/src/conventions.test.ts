import assert from "node:assert/strict";

import { Effect } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import {
  evaluatePullRequestPolicy,
  isChangesetsReleasePr,
  isConfiguredReleasePr,
  isExternalContributorPr,
} from "./automerge-policy.ts";
import {
  evaluateBlueprintDrift,
  getBlueprintProfile,
  hasCompliantReleaseSetup,
  hasRenovatePreset,
  listBlueprintProfiles,
} from "./blueprints.ts";
import {
  DEFAULT_CONVENTIONS_CONFIG,
  conventionsConfigToJson,
  parseConventionsConfig,
} from "./conventions.ts";
import {
  hasPassingDocsBuildCheck,
  isDocsFilePath,
  isDocsSitePath,
} from "./docs-sync.ts";
import type {
  GitHubIssueSummary,
  GitHubPullRequestSummary,
  GitHubRepoFilesSummary,
} from "./github.ts";
import { evaluateIssueAuthorPolicy } from "./issue-policy.ts";
import { expectedSkillsForBlueprint } from "./templates.ts";

function makeBaseFiles(
  overrides: Partial<GitHubRepoFilesSummary> = {}
): GitHubRepoFilesSummary {
  return {
    agentsMdText: "# AGENTS.md",
    cargoTomlText: null,
    ciWorkflowText:
      "jobs:\n  ci:\n    steps:\n      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n",
    hasSkillsDir: true,
    jsrJsonText: null,
    kazixConfigText: null,
    kazixPklText: null,
    moonWorkspaceText: "projects: ['*']",
    nestorSkillText: null,
    oxfmtConfigText: "export default {};",
    oxlintConfigText: "export default {};",
    packageJsonText: '{"name":"example"}',
    pnpmWorkspaceText: "packages:\n  - packages/*",
    pyprojectText: null,
    readmeText: "# Example",
    releaseWorkflowText: null,
    renovateConfigText: '{"extends":["github>acme/renovate-config"]}',
    skillNames: ["implement", "pr", "testing", "typescript-best-practices"],
    ...overrides,
  };
}

function makeBasePr(
  overrides: Partial<GitHubPullRequestSummary> = {}
): GitHubPullRequestSummary {
  return {
    additions: 12,
    authorAssociation: "NONE",
    authorLogin: "release-please[bot]",
    autoMergeEnabled: false,
    baseRefName: "main",
    body: "Release",
    changedFiles: 2,
    checkContexts: [],
    checksState: "SUCCESS",
    createdAt: "2026-12-10T00:00:00Z",
    deletions: 2,
    files: ["package.json", "CHANGELOG.md"],
    hasUnresolvedReviewThreads: false,
    headRefName: "release-please--branches--main",
    headRefOid: "abc123",
    id: "PR_1",
    isCrossRepository: false,
    isDraft: false,
    labels: [],
    mergeStateStatus: "CLEAN",
    mergeable: "MERGEABLE",
    number: 10,
    title: "chore(main): release 1.2.0",
    updatedAt: "2026-12-10T00:05:00Z",
    ...overrides,
  };
}

testEffect(
  "DEFAULT_CONVENTIONS_CONFIG promotes OSS stack defaults and round-trips through JSON",
  () =>
    Effect.sync(() => {
      assert.equal(DEFAULT_CONVENTIONS_CONFIG.release.tool, "kazix");
      assert.equal(DEFAULT_CONVENTIONS_CONFIG.docs.tool, "vaporpress");
      assert.equal(
        DEFAULT_CONVENTIONS_CONFIG.renovatePreset,
        "Hebilicious/renovate-config"
      );
      const roundTripped = parseConventionsConfig(
        conventionsConfigToJson(DEFAULT_CONVENTIONS_CONFIG)
      );
      assert.deepEqual(roundTripped, DEFAULT_CONVENTIONS_CONFIG);
    })
);

testEffect(
  "switching release tool to custom or none adapts compliance and automerge rules",
  () =>
    Effect.sync(() => {
      const releasePlease = parseConventionsConfig({
        release: {
          allowedBasenames: [
            "package.json",
            "CHANGELOG.md",
            ".release-please-manifest.json",
          ],
          botLogins: ["release-please[bot]"],
          branchPrefixes: ["release-please--"],
          label: "release-please",
          tool: "custom",
          workflowMarkers: ["googleapis/release-please-action"],
        },
      });
      const files = makeBaseFiles({
        releaseWorkflowText:
          "steps:\n  - uses: googleapis/release-please-action@1234567890abcdef1234567890abcdef12345678\n",
      });
      assert.equal(hasCompliantReleaseSetup(files, releasePlease), true);
      assert.equal(hasCompliantReleaseSetup(files), false);

      const rpPr = makeBasePr();
      assert.equal(isConfiguredReleasePr(rpPr, releasePlease), true);
      assert.equal(isExternalContributorPr(rpPr, releasePlease), false);
      const rpOutcome = evaluatePullRequestPolicy(rpPr, {
        conventions: releasePlease,
        crossModelReviewApproved: false,
      });
      assert.equal(rpOutcome.outcome, "deterministic_automerge_release");

      const customChangesets = parseConventionsConfig({
        release: {
          allowedBasenames: ["package.json", "CHANGELOG.md"],
          allowedPathPrefixes: [".changeset/"],
          botLogins: ["github-actions[bot]"],
          branchPrefixes: ["changeset-release/"],
          label: "Changesets",
          titlePrefixes: ["release: version packages", "version packages"],
          tool: "custom",
          workflowMarkers: ["changesets/action"],
        },
      });
      const csPr = makeBasePr({
        authorLogin: "github-actions[bot]",
        changedFiles: 3,
        files: ["package.json", "CHANGELOG.md", ".changeset/fix.md"],
        headRefName: "chore/custom-release",
        title: "Version Packages",
      });
      assert.equal(isConfiguredReleasePr(csPr, customChangesets), true);
      const unauthorizedTitlePr = makeBasePr({
        authorAssociation: "COLLABORATOR",
        authorLogin: "alice",
        changedFiles: 2,
        files: ["package.json", "CHANGELOG.md"],
        headRefName: "chore/custom-release",
        title: "Version Packages",
      });
      assert.equal(
        isConfiguredReleasePr(unauthorizedTitlePr, customChangesets),
        false
      );
      const csOutcome = evaluatePullRequestPolicy(csPr, {
        conventions: customChangesets,
        crossModelReviewApproved: false,
      });
      assert.equal(csOutcome.outcome, "deterministic_automerge_release");

      const noRelease = parseConventionsConfig({ release: { tool: "none" } });
      assert.equal(hasCompliantReleaseSetup(makeBaseFiles(), noRelease), true);
    })
);

testEffect(
  "release authorization rejects issue-only bots, human members, truncated file lists, honors explicit overrides, and guides unrecognized bots",
  () =>
    Effect.sync(() => {
      const issueBotConventions = parseConventionsConfig({
        release: {
          allowedBasenames: ["package.json", "CHANGELOG.md"],
          allowedPathPrefixes: [".changeset/"],
          botLogins: ["github-actions[bot]"],
          branchPrefixes: ["changeset-release/"],
          label: "Changesets",
          tool: "custom",
        },
        trustedIssueBots: ["issue-triage[bot]"],
      });
      const issueBotPr = makeBasePr({
        authorLogin: "issue-triage[bot]",
        files: ["package.json", "CHANGELOG.md"],
        headRefName: "changeset-release/main",
        title: "Version Packages",
      });
      assert.equal(
        isConfiguredReleasePr(issueBotPr, issueBotConventions),
        false
      );

      const collaboratorPr = makeBasePr({
        authorAssociation: "COLLABORATOR",
        authorLogin: "alice",
        files: ["package.json", "CHANGELOG.md"],
        headRefName: "changeset-release/main",
        title: "Version Packages",
      });
      assert.equal(
        isConfiguredReleasePr(collaboratorPr, issueBotConventions),
        false
      );

      const truncatedReleasePr = makeBasePr({
        authorLogin: "github-actions[bot]",
        changedFiles: 45,
        files: ["package.json", "CHANGELOG.md"],
        headRefName: "changeset-release/main",
        title: "Version Packages",
      });
      const truncatedOutcome = evaluatePullRequestPolicy(truncatedReleasePr, {
        conventions: issueBotConventions,
        crossModelReviewApproved: false,
      });
      assert.equal(truncatedOutcome.outcome, "needs_review");
      assert.match(truncatedOutcome.reason, /incomplete/iu);

      const unrecognizedBotPr = makeBasePr({
        authorAssociation: "COLLABORATOR",
        authorLogin: "legacy-release[bot]",
        files: ["package.json", "CHANGELOG.md"],
        headRefName: "changeset-release/main",
        title: "release: version packages",
      });
      const unrecognizedPrOutcome = evaluatePullRequestPolicy(
        unrecognizedBotPr,
        {
          crossModelReviewApproved: false,
        }
      );
      assert.equal(unrecognizedPrOutcome.outcome, "external_needs_review");
      assert.match(
        unrecognizedPrOutcome.reason,
        /"legacy-release\[bot\]".*release\.botLogins.*nestor_config_set/u
      );

      const botIssue: GitHubIssueSummary = {
        authorAssociation: "COLLABORATOR",
        authorLogin: "legacy-release[bot]",
        body: "Release check failed",
        createdAt: "2026-06-01T00:00:00Z",
        labels: [],
        number: 42,
        title: "Release warning",
        updatedAt: "2026-06-01T00:00:00Z",
      };
      const unrecognizedIssueOutcome = evaluateIssueAuthorPolicy(
        "acme/app",
        botIssue
      );
      assert.equal(unrecognizedIssueOutcome.kind, "gate_external");
      assert.match(
        unrecognizedIssueOutcome.reason,
        /"legacy-release\[bot\]".*trustedIssueBots.*nestor_config_set/u
      );

      const customKazix = parseConventionsConfig({
        release: {
          allowLegacyChangesets: false,
          botLogins: ["acme-release[bot]"],
          branchPrefixes: ["acme-release/"],
          tool: "kazix",
          workflowMarkers: ["acme/release-action"],
        },
      });
      const defaultKazixPr = makeBasePr({
        authorLogin: "kazix-app[bot]",
        headRefName: "kazix-release/main",
      });
      assert.equal(isConfiguredReleasePr(defaultKazixPr, customKazix), false);
      const acmeReleasePr = makeBasePr({
        authorLogin: "acme-release[bot]",
        headRefName: "acme-release/main",
      });
      assert.equal(isConfiguredReleasePr(acmeReleasePr, customKazix), true);

      const defaultWorkflowFiles = makeBaseFiles({
        releaseWorkflowText: "uses: Hebilicious/kazix@abcdef\n",
      });
      assert.equal(
        hasCompliantReleaseSetup(defaultWorkflowFiles, customKazix),
        false
      );
      const customWorkflowFiles = makeBaseFiles({
        releaseWorkflowText: "uses: acme/release-action@abcdef\n",
      });
      assert.equal(
        hasCompliantReleaseSetup(customWorkflowFiles, customKazix),
        true
      );

      const legacyMigratedKazix = parseConventionsConfig({
        release: {
          allowLegacyChangesets: true,
          botLogins: ["kazix-app[bot]", "legacy-release[bot]"],
          tool: "kazix",
        },
      });
      const legacyTitleReleasePr = makeBasePr({
        authorLogin: "legacy-release[bot]",
        files: ["package.json", "CHANGELOG.md"],
        headRefName: "chore/release-packages",
        title: "release: version packages",
      });
      assert.equal(
        isChangesetsReleasePr(legacyTitleReleasePr, legacyMigratedKazix),
        true
      );
      assert.equal(
        evaluatePullRequestPolicy(legacyTitleReleasePr, {
          conventions: legacyMigratedKazix,
          crossModelReviewApproved: false,
        }).outcome,
        "deterministic_automerge_release"
      );
    })
);

testEffect(
  "switching docs tool to custom, renovatePreset, and custom blueprints overrides defaults cleanly",
  () =>
    Effect.sync(() => {
      const custom = parseConventionsConfig({
        blueprints: [
          {
            blueprint: "go-cli",
            description: "Go CLI blueprint",
            expectedSkills: ["implement", "testing"],
            requiredChecks: [
              "renovate_preset",
              "release_workflow",
              "sha_pinned_actions",
              "skills_and_agents",
            ],
            templateRepo: "acme/go-cli-template",
          },
        ],
        docs: {
          buildCheckPattern: "vitepress|docs[-_:\\s/]*build",
          label: "VitePress",
          pathPrefixes: ["docs/", ".vitepress/"],
          tool: "custom",
        },
        release: { tool: "none" },
        renovatePreset: null,
      });

      assert.equal(isDocsSitePath(".vitepress/config.ts", custom.docs), true);
      assert.equal(isDocsFilePath(".vitepress/config.ts", custom.docs), true);
      const vitepressPr = makeBasePr({
        authorAssociation: "OWNER",
        authorLogin: "acme",
        checkContexts: [
          { conclusion: "SUCCESS", name: "vitepress build", state: "SUCCESS" },
        ],
        files: [".vitepress/config.ts"],
        headRefName: "nestor/docs-update",
      });
      assert.equal(hasPassingDocsBuildCheck(vitepressPr, custom.docs), true);

      assert.equal(hasRenovatePreset(makeBaseFiles(), custom), true);
      assert.equal(hasRenovatePreset(makeBaseFiles()), false);

      const goProfile = getBlueprintProfile("go-cli", custom);
      assert.equal(goProfile?.templateRepo, "acme/go-cli-template");
      assert.equal(
        listBlueprintProfiles(custom).some(
          (entry) => entry.blueprint === "go-cli"
        ),
        true
      );
      assert.deepEqual(expectedSkillsForBlueprint("go-cli", custom), [
        "implement",
        "testing",
      ]);

      const drift = evaluateBlueprintDrift(
        "go-cli",
        makeBaseFiles(),
        null,
        custom
      );
      assert.equal(drift.hasDrift, false);
    })
);

testEffect(
  "parseConventionsConfig rejects invalid regex patterns and blank release prefixes",
  () =>
    Effect.sync(() => {
      assert.throws(
        () =>
          parseConventionsConfig({
            docs: { buildCheckPattern: "[unclosed" },
          }),
        /Invalid docs\.buildCheckPattern regular expression/u
      );
      assert.throws(
        () =>
          parseConventionsConfig({
            release: { titlePrefixes: [""], tool: "custom" },
          }),
        /Invalid release\.titlePrefixes: entries must be non-empty/u
      );
      assert.throws(
        () =>
          parseConventionsConfig({
            release: { branchPrefixes: ["   "], tool: "custom" },
          }),
        /Invalid release\.branchPrefixes: entries must be non-empty/u
      );
    })
);

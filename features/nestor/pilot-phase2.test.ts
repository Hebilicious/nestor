import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { openAcidCat } from "@nestor/acidcat";
import type { AcidCat } from "@nestor/acidcat";
import {
  NestorUpstreamErrorSchema,
  seedInitialPortfolio,
} from "@nestor/acidcat/nestor";
import type { NestorControlPlane } from "@nestor/acidcat/nestor";
import { DecisionClassifier } from "@nestor/acidcat/nestor-classifier";
import {
  PackageVersionChecker,
  emptyWorkspaceFileFetcherLayer,
  nestorControlPlaneLayer,
  unconfiguredRegistryMetricsLayer,
} from "@nestor/acidcat/nestor-control-plane";
import { GitHubClient } from "@nestor/acidcat/nestor-github";
import type {
  EnableAutoMergeInput,
  GitHubRepoSnapshot,
} from "@nestor/acidcat/nestor-github";
import {
  deterministicTokenGeneratorLayer,
  noopAlarmSchedulerLayer,
} from "@nestor/acidcat/nestor-queue";
import {
  NestorStore,
  nodeSqliteStoreLayer,
} from "@nestor/acidcat/nestor-store";
import { Effect, Layer, Predicate } from "effect";

import type { ExecutableFeatureManifest } from "../support/manifest.ts";
import {
  noStepArguments,
  step,
  stringStepArgument,
} from "../support/manifest.ts";
import { nestorSkillText } from "../support/nestor-skill.ts";
import { registerFeature } from "../support/vitest-adapter.ts";

interface PilotPhase2World {
  autoMergeCalls: EnableAutoMergeInput[];
  db: DatabaseSync;
  externalPrClassifyCalls: number;
  snapshots: GitHubRepoSnapshot[];
}

function buildWorldLayer(
  world: PilotPhase2World
): Layer.Layer<NestorControlPlane | NestorStore> {
  const storeLayer = nodeSqliteStoreLayer(world.db);
  const githubLayer = Layer.succeed(
    GitHubClient,
    GitHubClient.of({
      addIssueComment: () => Effect.die("unexpected issue comment"),
      addLabels: () => Effect.die("unexpected label mutation"),
      enablePullRequestAutoMerge: (input) =>
        Effect.sync(() => {
          world.autoMergeCalls.push(input);
          return {
            enabledAt: "2026-12-09T00:00:00Z",
            mergeMethod: "SQUASH",
            number: 116,
            pullRequestId: input.pullRequestId,
          };
        }),
      fetchRepoReleases: () =>
        Effect.succeed({ releaseCount: 0, totalAssetDownloads: 0 }),
      fetchRepoSnapshots: (repos) =>
        Effect.succeed(
          world.snapshots.filter((snapshot) => repos.includes(snapshot.repo))
        ),
      fetchRepoTraffic: () => Effect.succeed({ clones: [], views: [] }),
    })
  );

  const classifierLayer = Layer.succeed(
    DecisionClassifier,
    DecisionClassifier.of({
      classifyDocsImpact: () => Effect.die("unused"),
      classifyPr: (input) =>
        Effect.gen(function* () {
          if (input.isExternalContributor) {
            world.externalPrClassifyCalls += 1;
          }
          if (input.number === 115) {
            return yield* Effect.fail(
              NestorUpstreamErrorSchema.make({
                message: "Workers AI timeout",
                service: "clef",
                status: 503,
              })
            );
          }
          return {
            breakingChange: false,
            category: "bugfix",
            confidence: 0.91,
            decision: "needs_review",
            docsImpact: false,
            hasRedFlags: false,
            modelUsed: "@cf/cloudflare/clef",
            provider: "clef",
            risk: "low",
          };
        }),
      triageIssue: () =>
        Effect.succeed({
          actionable: true,
          confidence: 0.88,
          kind: "issue",
          modelUsed: "@cf/cloudflare/clef",
          needsHumanConfirmation: true,
          priority: "medium",
          provider: "clef",
        }),
    })
  );

  const versionCheckerLayer = Layer.succeed(
    PackageVersionChecker,
    PackageVersionChecker.of({
      verifyPublished: (input) =>
        Effect.succeed({
          latestVersion: input.expectedVersion,
          published: true,
        }),
    })
  );

  const deps = Layer.mergeAll(
    storeLayer,
    githubLayer,
    classifierLayer,
    deterministicTokenGeneratorLayer("p2"),
    noopAlarmSchedulerLayer,
    unconfiguredRegistryMetricsLayer,
    emptyWorkspaceFileFetcherLayer,
    versionCheckerLayer
  );

  return Layer.mergeAll(
    storeLayer,
    nestorControlPlaneLayer.pipe(Layer.provide(deps))
  );
}

function withCatalog<Value>(
  world: PilotPhase2World,
  fn: (catalog: AcidCat["catalog"]) => Promise<Value>
): Effect.Effect<Value> {
  const baseLayer = buildWorldLayer(world);
  return Effect.promise(async () => {
    const session = await openAcidCat(baseLayer, { target: "mcp" });
    try {
      return await fn(session.catalog);
    } finally {
      await session.dispose();
    }
  });
}

function decodeStringTriple(
  arguments_: readonly unknown[]
): [string, string, string] {
  const [first, second, third] = arguments_;
  if (
    !Predicate.isString(first) ||
    !Predicate.isString(second) ||
    !Predicate.isString(third)
  ) {
    throw new TypeError("Expected [string, string, string] Gherkin arguments");
  }
  return [first, second, third];
}

function decodeExternalSetupArguments(
  arguments_: readonly unknown[]
): [string, number, number] {
  const [repo, prNumber, issueNumber] = arguments_;
  if (
    !Predicate.isString(repo) ||
    !Predicate.isNumber(prNumber) ||
    !Number.isSafeInteger(prNumber) ||
    !Predicate.isNumber(issueNumber) ||
    !Number.isSafeInteger(issueNumber)
  ) {
    throw new TypeError(
      "Expected [string, integer, integer] Gherkin arguments"
    );
  }
  return [repo, prNumber, issueNumber];
}

const manifest: ExecutableFeatureManifest<PilotPhase2World> = {
  capabilityIds: [
    "nestor.inventory.sync",
    "nestor.compliance.audit",
    "nestor.sweep.run",
    "nestor.digest.get",
    "nestor.jobs.approve",
    "nestor.jobs.claim",
  ],
  createWorld: () => ({
    autoMergeCalls: [],
    db: new DatabaseSync(":memory:"),
    externalPrClassifyCalls: 0,
    snapshots: [],
  }),
  id: "nestor-pilot-phase2",
  steps: [
    step(
      "the initial Pilot Phase 2 portfolio is seeded",
      noStepArguments,
      (world) =>
        Effect.gen(function* () {
          const seeded = yield* seedInitialPortfolio({
            repos: [
              {
                blueprint: "heb-stack",
                enabled: true,
                repo: "Hebilicious/gommage",
                tier: "active",
              },
              {
                blueprint: "nuxt-module",
                enabled: true,
                overrides: { summarizeExternalPrs: true },
                repo: "Hebilicious/vue-query-nuxt",
                tier: "maintenance",
              },
            ],
          }).pipe(Effect.provide(buildWorldLayer(world)));
          assert.equal(seeded.seededRepos, 2);
          assert.deepEqual([...seeded.enabledRepos].toSorted(), [
            "Hebilicious/gommage",
            "Hebilicious/vue-query-nuxt",
          ]);
        })
    ),
    step(
      "{string} has legacy nuxt-module files with an external PR #{int} and an external issue #{int}",
      decodeExternalSetupArguments,
      (world, repo, prNumber, issueNumber) =>
        Effect.sync(() => {
          world.snapshots.push({
            defaultBranch: "main",
            files: {
              nestorSkillText,
              agentsMdText:
                "# Project\n[Nestor](.agents/skills/nestor/SKILL.md)",
              cargoTomlText: null,
              ciWorkflowText: null,
              hasSkillsDir: true,
              jsrJsonText: null,
              kazixConfigText: null,
              kazixPklText: null,
              moonWorkspaceText: null,
              oxfmtConfigText: null,
              oxlintConfigText: null,
              packageJsonText: JSON.stringify({
                name: "@hebilicious/vue-query-nuxt",
                version: "0.3.0",
              }),
              pnpmWorkspaceText: null,
              pyprojectText: null,
              readmeText: "# vue-query-nuxt",
              releaseWorkflowText: null,
              renovateConfigText: null,
              skillNames: ["nestor"],
            },
            isArchived: false,
            issues: [
              {
                authorAssociation: "FIRST_TIME_CONTRIBUTOR",
                authorLogin: "n0099",
                body: "vue-query.config.ts is not included in tsconfig.app.json",
                createdAt: "2026-12-08T00:00:00Z",
                labels: ["bug"],
                number: issueNumber,
                title: "Add vue-query.config.ts to tsconfig.app.json",
                updatedAt: "2026-12-08T01:00:00Z",
              },
            ],
            latestRelease: "v0.3.0",
            mergedPullRequests: [],
            openIssuesCount: 1,
            openPrsCount: 2,
            pullRequests: [
              {
                additions: 12,
                authorAssociation: "FIRST_TIME_CONTRIBUTOR",
                authorLogin: "external-contributor",
                autoMergeEnabled: false,
                baseRefName: "main",
                body: "Fixes Nuxt 4 hydration typing",
                changedFiles: 2,
                checkContexts: [],
                checksState: "PENDING",
                createdAt: "2026-12-08T00:00:00Z",
                deletions: 3,
                files: ["src/module.ts", "test/basic.test.ts"],
                hasUnresolvedReviewThreads: false,
                headRefName: "fix/nuxt4-hydration",
                headRefOid: "ext-sha-116",
                id: "PR_ext_116",
                isCrossRepository: true,
                isDraft: false,
                labels: [],
                mergeStateStatus: "CLEAN",
                mergeable: "MERGEABLE",
                number: prNumber,
                title: "fix: Nuxt 4 hydration typing",
                updatedAt: "2026-12-08T02:00:00Z",
              },
              {
                additions: 5,
                authorAssociation: "NONE",
                authorLogin: "second-contributor",
                autoMergeEnabled: false,
                baseRefName: "main",
                body: "Broken build PR",
                changedFiles: 1,
                checkContexts: [],
                checksState: "FAILURE",
                createdAt: "2026-12-08T00:00:00Z",
                deletions: 2,
                files: ["src/plugin.ts"],
                hasUnresolvedReviewThreads: true,
                headRefName: "fix/broken",
                headRefOid: "ext-sha-115",
                id: "PR_ext_115",
                isCrossRepository: true,
                isDraft: false,
                labels: [],
                mergeStateStatus: "DIRTY",
                mergeable: "CONFLICTING",
                number: 115,
                title: "fix: experimental plugin tweak",
                updatedAt: "2026-12-08T02:00:00Z",
              },
            ],
            repo,
            stars: 110,
          });
        })
    ),
    step(
      "I sync inventory and run a maintenance sweep for {string}",
      stringStepArgument,
      (world, repo) =>
        withCatalog(world, async (catalog) => {
          const synced = await catalog.nestor.inventory.sync.execute({ repo });
          assert.equal(synced.ok, true);

          const firstSweep = await catalog.nestor.sweep.run.execute({ repo });
          assert.equal(firstSweep.ok, true);
          if (firstSweep.ok) {
            assert.equal(firstSweep.value.sweptRepos, 1);
            assert.equal(firstSweep.value.automerged, 0);
            assert.equal(firstSweep.value.jobsEnqueued, 0);
            assert.equal(firstSweep.value.needsReview, 3);
          }

          const targetSnapshot = world.snapshots.find(
            (snapshot) => snapshot.repo === repo
          );
          if (targetSnapshot !== undefined) {
            world.snapshots = world.snapshots.map((snapshot) =>
              snapshot.repo === repo
                ? {
                    ...snapshot,
                    pullRequests: snapshot.pullRequests.map((pr) =>
                      pr.number === 116
                        ? {
                            ...pr,
                            checksState: "SUCCESS",
                          }
                        : pr
                    ),
                  }
                : snapshot
            );
          }

          const secondSweep = await catalog.nestor.sweep.run.execute({ repo });
          assert.equal(secondSweep.ok, true);
          assert.equal(world.externalPrClassifyCalls, 2);
        })
    ),
    step(
      "compliance audit flags {string} with blueprint {string} and template {string} and blueprintDrift true",
      decodeStringTriple,
      (world, repo, blueprint, templateRepo) =>
        withCatalog(world, async (catalog) => {
          const audit = await catalog.nestor.compliance.audit.execute({
            onlyNonCompliant: true,
            repo,
          });
          assert.equal(audit.ok, true);
          if (audit.ok) {
            assert.equal(audit.value.items.length, 1);
            const [item] = audit.value.items;
            assert.ok(item !== undefined);
            assert.equal(item.repo, repo);
            assert.equal(item.blueprint, blueprint);
            assert.equal(item.templateRepo, templateRepo);
            assert.equal(item.compliance.blueprintDrift, true);
          }
        })
    ),
    step(
      "no auto-merge mutation was requested on GitHub",
      noStepArguments,
      (world) =>
        Effect.sync(() => {
          assert.equal(world.autoMergeCalls.length, 0);
        })
    ),
    step(
      "claiming a job for {string} returns no job",
      stringStepArgument,
      (world, repo) =>
        withCatalog(world, async (catalog) => {
          const claim = await catalog.nestor.jobs.claim.execute({
            orchestrator: "t3",
            repo,
          });
          assert.equal(claim.ok, true);
          if (claim.ok) {
            assert.equal(claim.value.job, null);
          }
        })
    ),
    step(
      "the per-project digest for {string} surfaces external PR #{int} with CI and Clef advisory metadata plus external issue #{int}",
      decodeExternalSetupArguments,
      (world, repo, prNumber, issueNumber) =>
        withCatalog(world, async (catalog) => {
          const digest = await catalog.nestor.digest.get.execute({ repo });
          assert.equal(digest.ok, true);
          if (!digest.ok) {
            return;
          }
          assert.equal(digest.value.projects.length, 1);
          const [group] = digest.value.projects;
          assert.ok(group !== undefined);
          const prItem = group.worthReview.find(
            (entry) => entry.kind === "pr" && entry.refNumber === prNumber
          );
          assert.ok(prItem !== undefined);
          assert.equal(prItem.summary?.includes("[external-pr]"), true);
          assert.equal(prItem.summary?.includes("CI=SUCCESS"), true);
          assert.equal(
            prItem.summary?.includes("Clef(bugfix, risk=low, conf=0.91)"),
            true
          );

          const failedPrItem = group.worthReview.find(
            (entry) => entry.kind === "pr" && entry.refNumber === 115
          );
          assert.ok(failedPrItem !== undefined);
          assert.equal(failedPrItem.summary?.includes("CI=FAILURE"), true);
          assert.equal(
            failedPrItem.summary?.includes(
              "Clef unavailable (fail-closed needs_review)"
            ),
            true
          );

          const issueItem = group.worthReview.find(
            (entry) => entry.kind === "issue" && entry.refNumber === issueNumber
          );
          assert.ok(issueItem !== undefined);
          assert.equal(issueItem.summary?.includes("[external-issue]"), true);
        })
    ),
    step(
      "the owner approves external issue #{int} for {string}",
      (arguments_): [number, string] => {
        const [issueNumber, repo] = arguments_;
        if (
          !Predicate.isNumber(issueNumber) ||
          !Number.isSafeInteger(issueNumber) ||
          !Predicate.isString(repo)
        ) {
          throw new TypeError("Expected [integer, string] Gherkin arguments");
        }
        return [issueNumber, repo];
      },
      (world, issueNumber, repo) =>
        Effect.gen(function* () {
          const jobId = yield* Effect.gen(function* () {
            const store = yield* NestorStore;
            const rows = yield* store.withSyncTx((tx) => tx.listLedgerJobs());
            const issueRow = rows.find(
              (row) =>
                row.repo === repo &&
                row.kind === "issue" &&
                row.refNumber === issueNumber
            );
            assert.ok(issueRow !== undefined);
            return issueRow.id;
          }).pipe(Effect.provide(buildWorldLayer(world)));

          yield* withCatalog(world, async (catalog) => {
            const approved = await catalog.nestor.jobs.approve.execute({
              id: jobId,
              note: "Verified tsconfig issue reproduction",
            });
            assert.equal(approved.ok, true);
            if (approved.ok) {
              assert.equal(approved.value.status, "queued");
              assert.equal(
                approved.value.executionProfile,
                "restricted_untrusted"
              );
            }
          });
        })
    ),
    step(
      "claiming a job for {string} yields issue #{int} in restricted_untrusted mode while external PR #{int} remains unclaimable",
      decodeExternalSetupArguments,
      (world, repo, issueNumber, _prNumber) =>
        withCatalog(world, async (catalog) => {
          const firstClaim = await catalog.nestor.jobs.claim.execute({
            orchestrator: "t3",
            repo,
          });
          assert.equal(firstClaim.ok, true);
          if (firstClaim.ok) {
            assert.ok(firstClaim.value.job !== null);
            assert.equal(firstClaim.value.job.kind, "issue");
            assert.equal(firstClaim.value.job.refNumber, issueNumber);
            assert.equal(firstClaim.value.job.issueTrust?.ownerApproved, true);
            assert.equal(
              firstClaim.value.job.issueTrust?.executionProfile,
              "restricted_untrusted"
            );
          }

          const secondClaim = await catalog.nestor.jobs.claim.execute({
            orchestrator: "t3",
            repo,
          });
          assert.equal(secondClaim.ok, true);
          if (secondClaim.ok) {
            assert.equal(secondClaim.value.job, null);
          }
        })
    ),
  ],
  uri: "features/nestor/pilot-phase2.feature",
};

await registerFeature(
  manifest,
  new URL("pilot-phase2.feature", import.meta.url)
);

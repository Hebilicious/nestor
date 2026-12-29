import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { openAcidCat } from "@nestor/acidcat";
import type { AcidCat } from "@nestor/acidcat";
import type { NestorControlPlane } from "@nestor/acidcat/nestor";
import type { PrAutomergeClassification } from "@nestor/acidcat/nestor-classifier";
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
  GitHubChecksState,
  GitHubIssueSummary,
  GitHubPullRequestSummary,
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

import type {
  DataTable,
  ExecutableFeatureManifest,
  StepArgumentsDecoder,
} from "../support/manifest.ts";
import {
  dataTableStepArgument,
  integerStepArgument,
  integerStringStepArguments,
  noStepArguments,
  step,
  stringIntegerStepArguments,
  stringPairStepArguments,
  stringStepArgument,
  stringTripleStepArguments,
} from "../support/manifest.ts";
import { nestorSkillText } from "../support/nestor-skill.ts";
import { registerFeature } from "../support/vitest-adapter.ts";

interface ScenarioWorld {
  autoMergeCalls: EnableAutoMergeInput[];
  classifierCalls: number;
  db: DatabaseSync;
  publishedVersions: Set<string>;
  snapshots: GitHubRepoSnapshot[];
}

function toChecksState(raw: string): GitHubChecksState {
  switch (raw) {
    case "EXPECTED":
    case "ERROR":
    case "FAILURE":
    case "PENDING":
    case "SUCCESS": {
      return raw;
    }
    default: {
      return "PENDING";
    }
  }
}

function emptyFilesSummary(hasRenovate = true, hasRelease = true) {
  return {
    nestorSkillText,
    agentsMdText:
      "# AGENTS\n[Nestor](.agents/skills/nestor/SKILL.md)\n\n<!-- nestor:agents-core:start -->\ncore\n<!-- nestor:agents-core:end -->\n",
    cargoTomlText: null,
    ciWorkflowText: null,
    hasSkillsDir: true,
    jsrJsonText: null,
    kazixConfigText: null,
    kazixPklText: null,
    moonWorkspaceText: null,
    oxfmtConfigText: "export default {};",
    oxlintConfigText: "export default {};",
    packageJsonText: JSON.stringify({
      name: "@gommage/core",
      version: "0.2.0",
    }),
    pnpmWorkspaceText: null,
    pyprojectText: null,
    readmeText:
      "# gommage\n\n<!-- nestor:badges:start -->\nb\n<!-- nestor:badges:end -->\n<!-- nestor:install:start -->\ni\n<!-- nestor:install:end -->\n<!-- nestor:docs:start -->\nd\n<!-- nestor:docs:end -->\n<!-- nestor:license:start -->\nl\n<!-- nestor:license:end -->\n",
    releaseWorkflowText: hasRelease
      ? "uses: actions/create-github-app-token"
      : null,
    renovateConfigText: hasRenovate ? '{"extends": []}' : null,
    skillNames: [
      "nestor",
      "implement",
      "pr",
      "testing",
      "typescript-best-practices",
    ],
  };
}

function buildScenarioLayer(
  world: ScenarioWorld
): Layer.Layer<NestorControlPlane | NestorStore> {
  const storeLayer = nodeSqliteStoreLayer(world.db);
  const githubLayer = Layer.succeed(
    GitHubClient,
    GitHubClient.of({
      addIssueComment: () =>
        Effect.succeed({ id: 1, url: "https://github.com/test/comment/1" }),
      addLabels: (input) => Effect.succeed([...input.labels]),
      enablePullRequestAutoMerge: (input) =>
        Effect.sync(() => {
          world.autoMergeCalls.push(input);
          return {
            enabledAt: "2026-12-08T00:00:00Z",
            mergeMethod: "SQUASH",
            number: 1,
            pullRequestId: input.pullRequestId,
          };
        }),
      fetchRepoReleases: () =>
        Effect.succeed({ releaseCount: 0, totalAssetDownloads: 0 }),
      fetchRepoSnapshots: (repos) =>
        Effect.sync(() =>
          world.snapshots.filter((entry) => repos.includes(entry.repo))
        ),
      fetchRepoTraffic: () => Effect.succeed({ clones: [], views: [] }),
    })
  );

  const classifierLayer = Layer.succeed(
    DecisionClassifier,
    DecisionClassifier.of({
      classifyDocsImpact: () =>
        Effect.sync(() => {
          world.classifierCalls += 1;
          return {
            affectedArea: null,
            confidence: 0.9,
            docsImpact: false,
            modelUsed: "@cf/cloudflare/clef-flash",
            provider: "clef-flash",
          };
        }),
      classifyPr: (input): Effect.Effect<PrAutomergeClassification> =>
        Effect.sync(() => {
          assert.equal(input.diffLines, 1514);
          assert.equal(input.diff, "+dependency\n".repeat(1514));
          world.classifierCalls += 1;
          return {
            breakingChange: false,
            category: "renovate",
            confidence: 0.94,
            decision: "automerge",
            docsImpact: false,
            hasRedFlags: false,
            modelUsed: "@cf/cloudflare/clef-flash",
            provider: "clef-flash",
            risk: "low",
          };
        }),
      triageIssue: () =>
        Effect.sync(() => {
          world.classifierCalls += 1;
          return {
            actionable: true,
            confidence: 0.9,
            kind: "issue",
            modelUsed: "@cf/cloudflare/clef",
            needsHumanConfirmation: false,
            priority: "medium",
            provider: "clef",
          };
        }),
    })
  );

  const checkerLayer = Layer.succeed(
    PackageVersionChecker,
    PackageVersionChecker.of({
      verifyPublished: (input) =>
        Effect.sync(() => ({
          latestVersion: input.expectedVersion,
          published: world.publishedVersions.has(
            `${input.name}@${input.expectedVersion}`
          ),
        })),
    })
  );

  const tokenGen = deterministicTokenGeneratorLayer("feat");
  const deps = Layer.mergeAll(
    storeLayer,
    noopAlarmSchedulerLayer,
    tokenGen,
    githubLayer,
    classifierLayer,
    checkerLayer,
    emptyWorkspaceFileFetcherLayer,
    unconfiguredRegistryMetricsLayer
  );
  return Layer.mergeAll(
    storeLayer,
    nestorControlPlaneLayer.pipe(Layer.provide(deps))
  );
}

function withCatalog<A>(
  world: ScenarioWorld,
  run: (catalog: AcidCat["catalog"]) => Promise<A>
): Effect.Effect<A> {
  const baseLayer = buildScenarioLayer(world);
  return Effect.promise(async () => {
    const session = await openAcidCat(baseLayer, { target: "mcp" });
    try {
      return await run(session.catalog);
    } finally {
      await session.dispose();
    }
  });
}

function makePullRequest(params: {
  readonly author: string;
  readonly authorAssociation: string;
  readonly checksState: GitHubChecksState;
  readonly files: readonly string[];
  readonly hasUnresolvedReviewThreads: boolean;
  readonly headRefName?: string;
  readonly headSha: string;
  readonly id: string;
  readonly isCrossRepository: boolean;
  readonly labels?: readonly string[];
  readonly loc: number;
  readonly mergeable: string;
  readonly number: number;
  readonly title: string;
}): GitHubPullRequestSummary {
  return {
    additions: params.loc,
    authorAssociation: params.authorAssociation,
    authorLogin: params.author,
    autoMergeEnabled: false,
    baseRefName: "main",
    body: "",
    changedFiles: params.files.length,
    checkContexts: [],
    checksState: params.checksState,
    createdAt: "2026-12-08T00:00:00Z",
    deletions: 0,
    files: params.files,
    hasUnresolvedReviewThreads: params.hasUnresolvedReviewThreads,
    headRefName: params.headRefName ?? `pr/${params.number}`,
    headRefOid: params.headSha,
    diff: {
      head: params.headSha,
      files: params.files,
      additions: params.loc,
      deletions: 0,
      patch: "+dependency\n".repeat(params.loc),
    },
    id: params.id,
    isCrossRepository: params.isCrossRepository,
    isDraft: false,
    labels: params.labels ?? [],
    mergeStateStatus: params.checksState === "SUCCESS" ? "CLEAN" : "BLOCKED",
    mergeable: params.mergeable,
    number: params.number,
    title: params.title,
    updatedAt: "2026-12-08T00:00:00Z",
  };
}

// BOUNDARY: Validate 4-argument Gherkin release step inputs.
const releaseStepArguments: StepArgumentsDecoder<
  [string, string, number, string]
> = (arguments_) => {
  const [repo, latestRelease, prNumber, headSha] = arguments_;
  if (
    !Predicate.isString(repo) ||
    !Predicate.isString(latestRelease) ||
    !Predicate.isNumber(prNumber) ||
    !Number.isSafeInteger(prNumber) ||
    !Predicate.isString(headSha)
  ) {
    throw new TypeError(
      "Expected [string, string, integer, string] Gherkin arguments"
    );
  }
  return [repo, latestRelease, prNumber, headSha];
};

function ensureSnapshot(
  world: ScenarioWorld,
  repo: string
): GitHubRepoSnapshot {
  const existing = world.snapshots.find((entry) => entry.repo === repo);
  if (existing !== undefined) {
    return existing;
  }
  const created: GitHubRepoSnapshot = {
    defaultBranch: "main",
    files: emptyFilesSummary(),
    isArchived: false,
    issues: [],
    latestRelease: null,
    mergedPullRequests: [],
    openIssuesCount: 0,
    openPrsCount: 0,
    pullRequests: [],
    repo,
    stars: 42,
  };
  world.snapshots.push(created);
  return created;
}

const manifest: ExecutableFeatureManifest<ScenarioWorld> = {
  capabilityIds: [
    "nestor.policy.set",
    "nestor.config.set",
    "nestor.sweep.run",
    "nestor.jobs.approve",
    "nestor.jobs.claim",
    "nestor.digest.get",
    "nestor.digest.ack",
  ],
  createWorld: () => ({
    autoMergeCalls: [],
    classifierCalls: 0,
    db: new DatabaseSync(":memory:"),
    publishedVersions: new Set<string>(),
    snapshots: [],
  }),
  id: "nestor/sweep-automerge-digest",
  steps: [
    step(
      "a managed pilot repository {string} with automerge mode {string}",
      stringPairStepArguments,
      (world, repo, mode) =>
        withCatalog(world, async (catalog) => {
          await catalog.nestor.policy.set.execute({
            blueprint: "ts-lib",
            enabled: true,
            repo,
            tier: "active",
          });
          await catalog.nestor.config.set.execute({
            key: "automerge",
            value: { minConfidence: 0.85, mode },
          });
          ensureSnapshot(world, repo);
        })
    ),
    step(
      "an idle managed repository {string}",
      stringStepArgument,
      (world, repo) =>
        withCatalog(world, async (catalog) => {
          await catalog.nestor.policy.set.execute({
            enabled: false,
            repo,
            tier: "maintenance",
          });
        })
    ),
    step(
      "the repository has open pull requests on sweep:",
      dataTableStepArgument,
      (world, table: DataTable) => {
        const [snapshot] = world.snapshots;
        assert.ok(snapshot !== undefined);
        const prs = table.hashes.map((row) =>
          makePullRequest({
            author: row.author ?? "unknown",
            authorAssociation: row.assoc ?? "NONE",
            checksState: toChecksState(row.checks ?? "PENDING"),
            files: (row.files ?? "")
              .split(",")
              .map((entry) => entry.trim())
              .filter((entry) => entry.length > 0),
            hasUnresolvedReviewThreads: row.unresolved === "true",
            headSha: `sha-${row.number ?? "0"}`,
            id: `PR_${row.number ?? "0"}`,
            isCrossRepository: row.cross === "true",
            labels: (row.title ?? "").includes("advisory") ? ["security"] : [],
            loc: Number(row.loc ?? "0"),
            mergeable: row.mergeable ?? "MERGEABLE",
            number: Number(row.number ?? "0"),
            title: row.title ?? "",
          })
        );
        world.snapshots[0] = {
          ...snapshot,
          openPrsCount: prs.length,
          pullRequests: prs,
        };
      }
    ),
    step(
      "the repository has open issues on sweep:",
      dataTableStepArgument,
      (world, table: DataTable) => {
        const [snapshot] = world.snapshots;
        assert.ok(snapshot !== undefined);
        const issues: GitHubIssueSummary[] = table.hashes.map((row) => ({
          authorAssociation: row.assoc ?? "NONE",
          authorLogin: row.author ?? null,
          body: row.title ?? "",
          createdAt: "2026-12-08T00:00:00Z",
          labels: [],
          number: Number(row.number ?? "0"),
          title: row.title ?? "",
          updatedAt: "2026-12-08T00:00:00Z",
        }));
        world.snapshots[0] = {
          ...snapshot,
          issues,
          openIssuesCount: issues.length,
        };
      }
    ),
    step(
      "the repository has a clean approved Renovate routine pull request #{int} at sha {string}",
      integerStringStepArguments,
      (world, prNumber, headSha) => {
        const [snapshot] = world.snapshots;
        assert.ok(snapshot !== undefined);
        const pr = makePullRequest({
          author: "renovate[bot]",
          authorAssociation: "NONE",
          checksState: "SUCCESS",
          files: ["pnpm-workspace.yaml"],
          hasUnresolvedReviewThreads: false,
          headSha,
          id: `PR_${prNumber}`,
          isCrossRepository: false,
          labels: ["dependencies"],
          loc: 1514,
          mergeable: "MERGEABLE",
          number: prNumber,
          title: "chore(deps): update lockfile dependencies",
        });
        world.snapshots[0] = {
          ...snapshot,
          openPrsCount: 1,
          pullRequests: [pr],
        };
      }
    ),
    step(
      "repository {string} has package {string} at version {string} published on npm",
      stringTripleStepArguments,
      (world, repo, pkgName, version) =>
        Effect.gen(function* () {
          world.publishedVersions.add(`${pkgName}@${version}`);
          const baseLayer = buildScenarioLayer(world);
          yield* Effect.gen(function* () {
            const store = yield* NestorStore;
            yield* store.withSyncTx((tx) => {
              tx.upsertRepoSnapshot({
                compliance: {
                  blueprintDrift: false,
                  hebRelease: true,
                  readme: true,
                  renovate: true,
                  skills: true,
                },
                defaultBranch: "main",
                isArchived: false,
                isMoonrepo: false,
                latestRelease: `v${version}`,
                openIssues: 0,
                openPrs: 0,
                packages: [
                  {
                    dl30d: 100,
                    name: pkgName,
                    path: "packages/core/package.json",
                    registry: "npm",
                    version,
                  },
                ],
                repo,
                stars: 42,
                syncedAt: "2026-12-08T00:00:00Z",
              });
            });
          }).pipe(Effect.provide(baseLayer));
        })
    ),
    step(
      "repository {string} has latestRelease {string} and release PR #{int} at sha {string}",
      releaseStepArguments,
      (world, repo, latestRelease, prNumber, headSha) => {
        const snapshot = ensureSnapshot(world, repo);
        const pr = makePullRequest({
          author: "github-actions[bot]",
          authorAssociation: "COLLABORATOR",
          checksState: "SUCCESS",
          files: ["packages/core/package.json", "CHANGELOG.md"],
          hasUnresolvedReviewThreads: false,
          headRefName: "changeset-release/main",
          headSha,
          id: `PR_${prNumber}`,
          isCrossRepository: false,
          loc: 22,
          mergeable: "MERGEABLE",
          number: prNumber,
          title: "release: version packages",
        });
        const idx = world.snapshots.findIndex((entry) => entry.repo === repo);
        world.snapshots[idx] = {
          ...snapshot,
          latestRelease,
          openPrsCount: 1,
          pullRequests: [pr],
        };
        return withCatalog(world, async (catalog) => {
          const res = await catalog.nestor.config.set.execute({
            key: "conventions",
            value: {
              release: {
                allowedBasenames: ["package.json", "CHANGELOG.md"],
                allowedPathPrefixes: [".changeset/"],
                botLogins: ["github-actions[bot]"],
                branchPrefixes: ["changeset-release/"],
                label: "Changesets",
                titlePrefixes: ["release: version packages"],
                tool: "custom",
                workflowMarkers: ["changesets/action"],
              },
            },
          });
          assert.equal(res.ok, true);
        });
      }
    ),
    step('I execute "nestor.sweep.run"', noStepArguments, (world) =>
      withCatalog(world, async (catalog) => {
        const res = await catalog.nestor.sweep.run.execute({});
        assert.equal(res.ok, true);
      })
    ),
    step(
      'I switch repository automerge mode to {string} and re-run "nestor.sweep.run"',
      stringStepArgument,
      (world, mode) =>
        withCatalog(world, async (catalog) => {
          await catalog.nestor.config.set.execute({
            key: "automerge",
            value: { minConfidence: 0.85, mode },
          });
          const res = await catalog.nestor.sweep.run.execute({});
          assert.equal(res.ok, true);
        })
    ),
    step(
      "DecisionClassifier was invoked {int} times",
      integerStepArgument,
      (world, count) => {
        assert.equal(world.classifierCalls, count);
      }
    ),
    step(
      "{int} GitHub auto-merges were enabled",
      integerStepArgument,
      (world, count) => {
        assert.equal(world.autoMergeCalls.length, count);
      }
    ),
    step(
      "1 GitHub auto-merge was enabled for PR id {string} at expectedHeadOid {string}",
      stringPairStepArguments,
      (world, prId, headOid) => {
        assert.equal(world.autoMergeCalls.length, 1);
        const [call] = world.autoMergeCalls;
        assert.equal(call?.pullRequestId, prId);
        assert.equal(call?.expectedHeadOid, headOid);
      }
    ),
    step(
      "no queued local agent job exists for repository {string}",
      stringStepArgument,
      (world, repo) =>
        Effect.gen(function* () {
          const baseLayer = buildScenarioLayer(world);
          yield* Effect.gen(function* () {
            const store = yield* NestorStore;
            const rows = yield* store.withSyncTx((tx) => tx.listLedgerJobs());
            const queued = rows.filter(
              (row) => row.repo === repo && row.status === "queued"
            );
            assert.equal(queued.length, 0);
          }).pipe(Effect.provide(baseLayer));
        })
    ),
    step(
      "ledger key {string} has shadowDecision {string} and status {string}",
      stringTripleStepArguments,
      (world, key, expectedShadow, expectedStatus) =>
        Effect.gen(function* () {
          const baseLayer = buildScenarioLayer(world);
          yield* Effect.gen(function* () {
            const store = yield* NestorStore;
            const row = yield* store.withSyncTx((tx) =>
              tx.getLedgerJobByKey(key)
            );
            assert.ok(row !== null);
            assert.equal(row.shadowDecision, expectedShadow);
            assert.equal(row.status, expectedStatus);
          }).pipe(Effect.provide(baseLayer));
        })
    ),
    step(
      "ledger key {string} has status {string}",
      stringPairStepArguments,
      (world, key, expectedStatus) =>
        Effect.gen(function* () {
          const baseLayer = buildScenarioLayer(world);
          yield* Effect.gen(function* () {
            const store = yield* NestorStore;
            const row = yield* store.withSyncTx((tx) =>
              tx.getLedgerJobByKey(key)
            );
            assert.ok(row !== null);
            assert.equal(row.status, expectedStatus);
          }).pipe(Effect.provide(baseLayer));
        })
    ),
    step(
      '"nestor.digest.get" shows repository {string} worthReview count {int}',
      stringIntegerStepArguments,
      (world, repo, expectedCount) =>
        withCatalog(world, async (catalog) => {
          const digest = await catalog.nestor.digest.get.execute({});
          assert.equal(digest.ok, true);
          if (digest.ok) {
            const group = digest.value.projects.find(
              (project) => project.repo === repo
            );
            assert.ok(group !== undefined);
            assert.equal(group.worthReview.length, expectedCount);
          }
        })
    ),
    step(
      '"nestor.digest.get" shows repository {string} shipped count {int}',
      stringIntegerStepArguments,
      (world, repo, expectedCount) =>
        withCatalog(world, async (catalog) => {
          const digest = await catalog.nestor.digest.get.execute({});
          assert.equal(digest.ok, true);
          if (digest.ok) {
            const group = digest.value.projects.find(
              (project) => project.repo === repo
            );
            assert.ok(group !== undefined);
            assert.equal(group.shipped.length, expectedCount);
          }
        })
    ),
    step(
      '"nestor.digest.get" omits {string}',
      stringStepArgument,
      (world, silentRepo) =>
        withCatalog(world, async (catalog) => {
          const digest = await catalog.nestor.digest.get.execute({});
          assert.equal(digest.ok, true);
          if (digest.ok) {
            assert.equal(
              digest.value.projects.some(
                (project) => project.repo === silentRepo
              ),
              false
            );
          }
        })
    ),
    step(
      "I acknowledge digest for repository {string}",
      stringStepArgument,
      (world, repo) =>
        withCatalog(world, async (catalog) => {
          const ack = await catalog.nestor.digest.ack.execute({ repo });
          assert.equal(ack.ok, true);
        })
    ),
    step(
      '"nestor.digest.get" returns totalItems {int}',
      integerStepArgument,
      (world, total) =>
        withCatalog(world, async (catalog) => {
          const digest = await catalog.nestor.digest.get.execute({});
          assert.equal(digest.ok, true);
          if (digest.ok) {
            assert.equal(digest.value.totalItems, total);
          }
        })
    ),
    step(
      "claiming the next job for {string} yields issue #{int} with executionProfile {string}",
      (arguments_): [string, number, string] => {
        const [repo, issueNumber, executionProfile] = arguments_;
        if (
          !Predicate.isString(repo) ||
          !Predicate.isNumber(issueNumber) ||
          !Number.isSafeInteger(issueNumber) ||
          !Predicate.isString(executionProfile)
        ) {
          throw new TypeError(
            "Expected [string, integer, string] Gherkin arguments"
          );
        }
        return [repo, issueNumber, executionProfile];
      },
      (world, repo, issueNumber, executionProfile) =>
        withCatalog(world, async (catalog) => {
          const claim = await catalog.nestor.jobs.claim.execute({
            orchestrator: "t3",
            repo,
          });
          assert.equal(claim.ok, true);
          if (claim.ok) {
            assert.ok(claim.value.job !== null);
            assert.equal(claim.value.job.refNumber, issueNumber);
            assert.equal(
              claim.value.job.issueTrust?.executionProfile,
              executionProfile
            );
          }
        })
    ),
    step(
      "claiming the next job for {string} yields no job",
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
      "the owner approves external issue #{int} for repository {string}",
      integerStringStepArguments,
      (world, issueNumber, repo) =>
        Effect.gen(function* () {
          const baseLayer = buildScenarioLayer(world);
          const jobId = yield* Effect.gen(function* () {
            const store = yield* NestorStore;
            const rows = yield* store.withSyncTx((tx) => tx.listLedgerJobs());
            const found = rows.find(
              (row) =>
                row.repo === repo &&
                row.kind === "issue" &&
                row.refNumber === issueNumber
            );
            assert.ok(found !== undefined);
            return found.id;
          }).pipe(Effect.provide(baseLayer));

          yield* withCatalog(world, async (catalog) => {
            const approved = await catalog.nestor.jobs.approve.execute({
              id: jobId,
              note: "Confirmed safe reproduction",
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
  ],
  uri: "features/nestor/sweep-automerge-digest.feature",
};

await registerFeature(
  manifest,
  new URL("sweep-automerge-digest.feature", import.meta.url)
);

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { Effect, Layer } from "effect";

import { nestorSkillText } from "../../../features/support/nestor-skill.ts";
import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { DecisionClassifier } from "./classifier.ts";
import type { BlueprintKind, DerivedTier } from "./contracts.ts";
import type { GitHubRepoSnapshot } from "./github.ts";
import { GitHubClient } from "./github.ts";
import { unconfiguredRegistryMetricsLayer } from "./metrics.ts";
import {
  deterministicTokenGeneratorLayer,
  claimNextJob,
  reportJobOutcome,
  noopAlarmSchedulerLayer,
} from "./queue.ts";
import { unconfiguredPackageVersionCheckerLayer } from "./release-verify.ts";
import { NestorStore, nodeSqliteStoreLayer } from "./store.ts";
import { runMaintenanceSweep } from "./sweep.ts";
import {
  AGENTS_CORE_MARKER,
  CANONICAL_SKILLS,
  README_SECTION_MARKERS,
  RUST_CANONICAL_SKILLS,
  detectTemplateSyncDrift,
  endMarkerTag,
  needsNestorSkill,
  NESTOR_SKILL_VERSION,
  startMarkerTag,
  updateAgentsCoreSection,
  updateMarkedSection,
  updateReadmeMarkedSections,
} from "./templates.ts";
import type { ReadmeSectionId } from "./templates.ts";
import { emptyWorkspaceFileFetcherLayer } from "./workspace-discovery.ts";

function makePrng(seed: number): () => number {
  let state = Math.abs(seed) % 4_294_967_296;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state;
  };
}

function stripReadmeSections(doc: string): string {
  let stripped = doc;
  for (const sectionId of README_SECTION_MARKERS) {
    const start = stripped.indexOf(startMarkerTag(sectionId));
    const end = stripped.indexOf(endMarkerTag(sectionId));
    assert.ok(start !== -1 && end > start);
    stripped = `${stripped.slice(0, start)}${stripped.slice(end + endMarkerTag(sectionId).length)}`;
  }
  return stripped;
}

function makeArbitraryProse(nextRandom: () => number, label: string): string {
  const chunks = [
    `# ${label} custom heading`,
    "Hand-written paragraph with *formatting*, `inline code`, and [link](https://example.com).",
    "<!-- custom user comment that must stay untouched -->",
    "```ts\nexport const demo = 42;\n```",
    "- bullet one\n- bullet two",
    "Unicode: cafe — naïve -> arrow 🚀",
  ];
  const count = 2 + (nextRandom() % 4);
  const picked: string[] = [];
  for (let idx = 0; idx < count; idx += 1) {
    picked.push(chunks[nextRandom() % chunks.length] ?? "");
  }
  return picked.join("\n\n");
}

function makeSnapshot(overrides: {
  readonly files?: Partial<GitHubRepoSnapshot["files"]>;
  readonly isArchived?: boolean;
  readonly repo: string;
}): GitHubRepoSnapshot {
  return {
    defaultBranch: "main",
    files: {
      nestorSkillText: null,
      agentsMdText: "# Custom Agents Header\n\nCustom instructions.\n",
      cargoTomlText: null,
      ciWorkflowText:
        "uses: actions/checkout@0123456789abcdef0123456789abcdef01234567",
      hasSkillsDir: true,
      jsrJsonText: null,
      kazixConfigText: null,
      kazixPklText: 'name = "repo"\n',
      moonWorkspaceText: "projects: []",
      oxfmtConfigText: "{}",
      oxlintConfigText: "{}",
      packageJsonText: JSON.stringify({ name: "demo", private: true }),
      pnpmWorkspaceText: "packages:\n  - packages/*",
      pyprojectText: null,
      readmeText: "# Demo\n\nCustom hand-written overview.\n",
      releaseWorkflowText: "uses: Hebilicious/kazix@v1",
      renovateConfigText: '{"extends": ["github>Hebilicious/renovate-config"]}',
      skillNames: ["implement", "pr"],
      ...overrides.files,
    },
    isArchived: overrides.isArchived ?? false,
    issues: [],
    latestRelease: null,
    mergedPullRequests: [],
    openIssuesCount: 0,
    openPrsCount: 0,
    pullRequests: [],
    repo: overrides.repo,
    stars: 25,
  };
}

function makeSweepLayer(
  db: DatabaseSync,
  snapshotsByRepo: ReadonlyMap<string, GitHubRepoSnapshot>
) {
  const storeLayer = nodeSqliteStoreLayer(db);
  const githubLayer = Layer.succeed(
    GitHubClient,
    GitHubClient.of({
      addIssueComment: () =>
        Effect.succeed({ id: 1, url: "https://github.com/test/comment/1" }),
      addLabels: (input) => Effect.succeed([...input.labels]),
      enablePullRequestAutoMerge: (input) =>
        Effect.succeed({
          enabledAt: "2026-12-09T00:00:00Z",
          mergeMethod: "SQUASH",
          number: 1,
          pullRequestId: input.pullRequestId,
        }),
      fetchRepoReleases: () =>
        Effect.succeed({ releaseCount: 0, totalAssetDownloads: 0 }),
      fetchRepoSnapshots: (repos) =>
        Effect.sync(() =>
          repos
            .map((repo) => snapshotsByRepo.get(repo))
            .filter(
              (snapshot): snapshot is GitHubRepoSnapshot =>
                snapshot !== undefined
            )
        ),
      fetchRepoTraffic: () => Effect.succeed({ clones: [], views: [] }),
    })
  );
  const classifierLayer = Layer.succeed(
    DecisionClassifier,
    DecisionClassifier.of({
      classifyDocsImpact: () =>
        Effect.succeed({
          affectedArea: null,
          confidence: 0.9,
          docsImpact: false,
          modelUsed: "clef-test",
          provider: "clef",
        }),
      classifyPr: () =>
        Effect.succeed({
          breakingChange: false,
          category: "docs",
          confidence: 0.9,
          decision: "automerge",
          docsImpact: false,
          hasRedFlags: false,
          modelUsed: "clef-test",
          provider: "clef",
          risk: "low",
        }),
      triageIssue: () =>
        Effect.succeed({
          actionable: true,
          confidence: 0.9,
          kind: "issue",
          modelUsed: "clef-test",
          needsHumanConfirmation: false,
          priority: "low",
          provider: "clef",
        }),
    })
  );
  return Layer.mergeAll(
    storeLayer,
    noopAlarmSchedulerLayer,
    deterministicTokenGeneratorLayer("tpl-test"),
    githubLayer,
    classifierLayer,
    unconfiguredPackageVersionCheckerLayer,
    emptyWorkspaceFileFetcherLayer,
    unconfiguredRegistryMetricsLayer
  );
}

testEffect(
  "marker-managed README and AGENTS.md updaters preserve 100% of bytes outside markers and remain idempotent across 64 property cases",
  () =>
    Effect.sync(() => {
      const nextRandom = makePrng(20_261_209);
      const bodies: Record<ReadmeSectionId, string> = {
        badges: "[![CI](https://img.shields.io/badge/ci-green-brightgreen)]",
        docs: "See the [documentation](https://example.com/docs).",
        install: "```sh\npnpm add example\n```",
        license: "MIT © Hebilicious",
      };

      for (let iteration = 0; iteration < 64; iteration += 1) {
        const segments = [
          makeArbitraryProse(nextRandom, `intro-${String(iteration)}`),
          makeArbitraryProse(nextRandom, `mid1-${String(iteration)}`),
          makeArbitraryProse(nextRandom, `mid2-${String(iteration)}`),
          makeArbitraryProse(nextRandom, `mid3-${String(iteration)}`),
          makeArbitraryProse(nextRandom, `outro-${String(iteration)}`),
        ];

        const order: ReadmeSectionId[] = [...README_SECTION_MARKERS];
        for (let idx = order.length - 1; idx > 0; idx -= 1) {
          const swapIdx = nextRandom() % (idx + 1);
          const current = order[idx];
          const picked = order[swapIdx];
          if (current !== undefined && picked !== undefined) {
            order[idx] = picked;
            order[swapIdx] = current;
          }
        }

        const readmeParts: string[] = [segments[0] ?? ""];
        for (let idx = 0; idx < order.length; idx += 1) {
          const sectionId = order[idx];
          if (sectionId === undefined) {
            continue;
          }
          const initialContent = `stale-${sectionId}-${String(nextRandom())}`;
          readmeParts.push(
            `${startMarkerTag(sectionId)}\n${initialContent}\n${endMarkerTag(sectionId)}`,
            segments[idx + 1] ?? ""
          );
        }
        const originalReadme = readmeParts.join("\n\n");

        const activeUpdate: Partial<Record<ReadmeSectionId, string>> = {};
        for (const sectionId of README_SECTION_MARKERS) {
          if (nextRandom() % 2 === 0 || sectionId === "badges") {
            activeUpdate[sectionId] =
              `${bodies[sectionId]}\n<!-- case ${String(iteration)} -->`;
          }
        }

        const onceReadme = updateReadmeMarkedSections(
          originalReadme,
          activeUpdate
        );
        const twiceReadme = updateReadmeMarkedSections(
          onceReadme,
          activeUpdate
        );
        assert.equal(twiceReadme, onceReadme);

        for (const segment of segments) {
          assert.equal(onceReadme.includes(segment), true);
        }
        assert.equal(
          stripReadmeSections(onceReadme),
          stripReadmeSections(originalReadme)
        );

        const agentPrefix = makeArbitraryProse(
          nextRandom,
          `agent-head-${String(iteration)}`
        );
        const agentSuffix = makeArbitraryProse(
          nextRandom,
          `agent-tail-${String(iteration)}`
        );
        const originalAgents = `${agentPrefix}\n\n${startMarkerTag(AGENTS_CORE_MARKER)}\nold core\n${endMarkerTag(AGENTS_CORE_MARKER)}\n\n${agentSuffix}\n`;
        const newCore = `Always use TypeScript strict mode (${String(iteration)}).`;
        const onceAgents = updateAgentsCoreSection(originalAgents, newCore);
        const twiceAgents = updateAgentsCoreSection(onceAgents, newCore);
        assert.equal(twiceAgents, onceAgents);
        assert.equal(onceAgents.startsWith(`${agentPrefix}\n\n`), true);
        assert.equal(onceAgents.endsWith(`\n\n${agentSuffix}\n`), true);
        assert.equal(onceAgents.includes(newCore), true);
      }

      const withoutMarkers = "# Project\n\nCustom paragraph.\n";
      assert.equal(
        updateMarkedSection(withoutMarkers, "badges", "new badges"),
        withoutMarkers
      );
      const appended = updateReadmeMarkedSections(withoutMarkers, bodies, {
        appendMissing: true,
      });
      assert.equal(appended.startsWith(withoutMarkers), true);
      for (const marker of README_SECTION_MARKERS) {
        assert.equal(appended.includes(startMarkerTag(marker)), true);
        assert.equal(appended.includes(endMarkerTag(marker)), true);
      }
    })
);

testEffect(
  "detectTemplateSyncDrift gates by tier, rust-cli skill set, and overrides",
  () =>
    Effect.sync(() => {
      const incompleteFiles = makeSnapshot({
        repo: "Hebilicious/demo",
      }).files;

      for (const inactiveTier of [
        "maintenance",
        "unmaintained",
        "archived",
      ] satisfies readonly DerivedTier[]) {
        const result = detectTemplateSyncDrift({
          blueprint: "heb-stack",
          files: incompleteFiles,
          overrides: null,
          tier: inactiveTier,
        });
        assert.equal(result.needsSkillsSync, false);
        assert.equal(result.needsReadmeSync, false);
      }

      const rustResult = detectTemplateSyncDrift({
        blueprint: "rust-cli",
        files: {
          ...incompleteFiles,
          skillNames: [...RUST_CANONICAL_SKILLS],
        },
        overrides: null,
        tier: "active",
      });
      assert.deepEqual(rustResult.missingSkills, []);
      assert.equal(rustResult.missingAgentsCore, true);
      assert.equal(rustResult.needsSkillsSync, true);

      const skippedSkillsResult = detectTemplateSyncDrift({
        blueprint: "heb-stack",
        files: incompleteFiles,
        overrides: { skipChecks: ["skills_and_agents"] },
        tier: "active",
      });
      assert.equal(skippedSkillsResult.needsSkillsSync, false);
      assert.equal(skippedSkillsResult.needsReadmeSync, true);

      const skippedAllResult = detectTemplateSyncDrift({
        blueprint: "heb-stack",
        files: incompleteFiles,
        overrides: { skipCompliance: true },
        tier: "wip",
      });
      assert.equal(skippedAllResult.needsSkillsSync, false);
      assert.equal(skippedAllResult.needsReadmeSync, false);

      const fullyAligned = detectTemplateSyncDrift({
        blueprint: "heb-stack",
        files: {
          ...incompleteFiles,
          agentsMdText: `# AGENTS\n\n${startMarkerTag(AGENTS_CORE_MARKER)}\nok\n${endMarkerTag(AGENTS_CORE_MARKER)}\n`,
          readmeText: updateReadmeMarkedSections(
            "# Demo",
            {
              badges: "ok",
              docs: "ok",
              install: "ok",
              license: "ok",
            },
            { appendMissing: true }
          ),
          skillNames: [...CANONICAL_SKILLS],
        },
        overrides: null,
        tier: "active",
      });
      assert.equal(fullyAligned.needsSkillsSync, false);
      assert.equal(fullyAligned.needsReadmeSync, false);
    })
);

const legacySkill =
  "---\nname: nestor\ndescription: Maintenance\n---\nRead the inventory.";

testEffect("Nestor setup requires both a usable skill and a guide link", () =>
  Effect.sync(() => {
    const agentsMdText = "Read [Nestor](.agents/skills/nestor/SKILL.md).";
    assert.equal(
      needsNestorSkill({ agentsMdText, nestorSkillText: legacySkill }),
      true
    );
    assert.equal(needsNestorSkill({ agentsMdText, nestorSkillText }), false);
    assert.ok(nestorSkillText.includes(`  version: "${NESTOR_SKILL_VERSION}"`));
    for (const [version, expected] of [
      [1, true],
      [NESTOR_SKILL_VERSION + 1, false],
    ] as const) {
      assert.equal(
        needsNestorSkill({
          agentsMdText,
          nestorSkillText: nestorSkillText.replace(
            `version: "${NESTOR_SKILL_VERSION}"`,
            `version: "${version}"`
          ),
        }),
        expected
      );
    }
    assert.equal(
      needsNestorSkill({ agentsMdText: "# Guide", nestorSkillText }),
      true
    );
    assert.equal(needsNestorSkill({ agentsMdText, nestorSkillText: "" }), true);
  })
);

testEffect(
  "sweep installs Nestor on maintenance repos without full template or README sync",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const snapshots = new Map<string, GitHubRepoSnapshot>([
        [
          "Hebilicious/active-repo",
          makeSnapshot({ repo: "Hebilicious/active-repo" }),
        ],
        [
          "Hebilicious/wip-repo",
          makeSnapshot({ repo: "Hebilicious/wip-repo" }),
        ],
        [
          "Hebilicious/maint-repo",
          makeSnapshot({
            repo: "Hebilicious/maint-repo",
            files: {
              agentsMdText: "[Nestor](.agents/skills/nestor/SKILL.md)",
              nestorSkillText: legacySkill,
            },
          }),
        ],
        [
          "Hebilicious/unmaint-repo",
          makeSnapshot({ repo: "Hebilicious/unmaint-repo" }),
        ],
      ]);

      const layer = makeSweepLayer(db, snapshots);
      try {
        yield* Effect.gen(function* () {
          const store = yield* NestorStore;
          const policies: readonly {
            readonly blueprint: BlueprintKind;
            readonly repo: string;
            readonly tier: "active" | "maintenance" | "unmaintained" | "wip";
          }[] = [
            {
              blueprint: "heb-stack",
              repo: "Hebilicious/active-repo",
              tier: "active",
            },
            {
              blueprint: "ts-lib",
              repo: "Hebilicious/wip-repo",
              tier: "wip",
            },
            {
              blueprint: "nuxt-module",
              repo: "Hebilicious/maint-repo",
              tier: "maintenance",
            },
            {
              blueprint: "ts-lib",
              repo: "Hebilicious/unmaint-repo",
              tier: "unmaintained",
            },
          ];

          yield* store.withSyncTx((tx) => {
            for (const entry of policies) {
              tx.upsertRepoPolicy({
                blueprint: entry.blueprint,
                docsRepo: null,
                enabled: true,
                overrides: {},
                readmeTemplate: null,
                repo: entry.repo,
                tier: entry.tier,
                updatedAt: "2026-12-09T00:00:00Z",
              });
            }
          });

          const targeted = yield* runMaintenanceSweep({
            repo: "Hebilicious/active-repo",
            skillsOnly: true,
          });
          assert.equal(targeted.jobsEnqueued, 1);
          const firstSweep = yield* runMaintenanceSweep({});
          assert.equal(firstSweep.jobsEnqueued, 4);

          const jobsAfterFirst = yield* store.withSyncTx((tx) =>
            tx.listLedgerJobs()
          );
          const skillsRepos = jobsAfterFirst
            .filter((job) => job.kind === "skills")
            .map((job) => job.repo)
            .toSorted((left, right) => left.localeCompare(right));
          const readmeRepos = jobsAfterFirst
            .filter((job) => job.kind === "readme")
            .map((job) => job.repo)
            .toSorted((left, right) => left.localeCompare(right));

          assert.deepEqual(skillsRepos, [
            "Hebilicious/active-repo",
            "Hebilicious/maint-repo",
            "Hebilicious/wip-repo",
          ]);
          assert.deepEqual(readmeRepos, [
            "Hebilicious/active-repo",
            "Hebilicious/wip-repo",
          ]);

          const maintenance = jobsAfterFirst.find(
            (job) => job.repo === "Hebilicious/maint-repo"
          );
          assert.ok(maintenance);
          assert.notEqual(
            maintenance.idempotencyKey,
            "Hebilicious/maint-repo:skills:main:nestor"
          );
          assert.match(maintenance?.summary ?? "", /nestor.*AGENTS\.md/u);
          assert.doesNotMatch(
            maintenance?.summary ?? "",
            /typescript-best-practices|testing/u
          );
          const secondSweep = yield* runMaintenanceSweep({});
          assert.equal(secondSweep.jobsEnqueued, 0);
          yield* store.withSyncTx((tx) => {
            tx.upsertLedgerObservation({
              ...maintenance,
              status: "failed",
              summary: "Provider failed",
              orchestratorRef: "failed-session",
            });
          });
          assert.equal((yield* runMaintenanceSweep({})).jobsEnqueued, 0);
          assert.equal(
            (yield* runMaintenanceSweep({
              skillsOnly: true,
              repo: maintenance.repo,
            })).jobsEnqueued,
            1
          );
          const retried = yield* store.withSyncTx((tx) =>
            tx.getLedgerJob(maintenance.id)
          );
          assert.equal(retried?.status, "queued");
          assert.equal(retried?.orchestratorRef, null);
          assert.equal(retried?.claimToken, null);
          assert.equal(retried?.summary, maintenance.summary);
        }).pipe(Effect.provide(layer));
      } finally {
        db.close();
      }
    })
);

testEffect(
  "Only a unique owner skills PR for the running round recovers a lost report and queues review of its head",
  () =>
    Effect.gen(function* () {
      const repo = "Hebilicious/maintenance";
      const db = new DatabaseSync(":memory:");
      const snapshot = makeSnapshot({ repo });
      const snapshots = new Map([[repo, snapshot]]);
      const sweep = { repo, skillsOnly: true };
      try {
        yield* Effect.gen(function* () {
          const store = yield* NestorStore;
          yield* store.withSyncTx((tx) =>
            tx.upsertRepoPolicy({
              blueprint: "nuxt-module",
              docsRepo: null,
              enabled: true,
              overrides: {},
              readmeTemplate: null,
              repo,
              tier: "active",
              updatedAt: "2026-12-09T00:00:00Z",
            })
          );
          yield* runMaintenanceSweep(sweep);
          const { job } = yield* claimNextJob({ repo, orchestrator: "t3" });
          assert.ok(job);
          yield* reportJobOutcome({
            id: job.id,
            claimToken: job.claimToken,
            outcome: "running",
          });
          const pr = {
            additions: 2,
            authorAssociation: "OWNER",
            authorLogin: "Hebilicious",
            autoMergeEnabled: false,
            baseRefName: "main",
            body: `ClientRequestId: ${job.clientRequestId}`,
            changedFiles: 1,
            checkContexts: [],
            checksState: null,
            createdAt: "2026-12-09T00:00:00Z",
            deletions: 0,
            files: [".agents/skills/nestor/SKILL.md"],
            hasUnresolvedReviewThreads: false,
            headRefName: "sync",
            headRefOid: "abc123",
            id: "p",
            isCrossRepository: false,
            isDraft: false,
            labels: [],
            mergeStateStatus: "CLEAN",
            mergeable: "MERGEABLE",
            number: 42,
            title: "Install skill",
            updatedAt: "2026-12-09T00:00:00Z",
          };
          for (const pullRequests of [
            [{ ...pr, isCrossRepository: true }],
            [{ ...pr, body: `${pr.body}0` }],
            [pr, { ...pr, number: 43 }],
          ]) {
            snapshots.set(repo, { ...snapshot, pullRequests });
            assert.equal((yield* runMaintenanceSweep(sweep)).jobsEnqueued, 0);
          }
          snapshots.set(repo, { ...snapshot, pullRequests: [pr] });
          assert.equal((yield* runMaintenanceSweep(sweep)).jobsEnqueued, 1);
          assert.equal((yield* runMaintenanceSweep(sweep)).jobsEnqueued, 0);
          snapshots.set(repo, {
            ...snapshot,
            files: { ...snapshot.files, skillNames: [...CANONICAL_SKILLS] },
            pullRequests: [pr],
          });
          assert.equal((yield* runMaintenanceSweep(sweep)).jobsEnqueued, 0);
          const review = (yield* claimNextJob({ repo, orchestrator: "t3" }))
            .job;
          assert.equal(review?.kind, "review");
          assert.equal(review?.refNumber, 42);
          assert.equal(review?.headSha, "abc123");
          const existing = yield* store.withSyncTx((tx) =>
            tx.getLedgerJob(job.id)
          );
          assert.ok(existing);
          yield* store.withSyncTx((tx) =>
            tx.enqueueLedgerJob({
              ...existing,
              id: "next-skills",
              idempotencyKey: "new-version",
              refNumber: null,
              headSha: "main",
              status: "queued",
              attempts: 0,
            })
          );
          const reuse = (yield* claimNextJob({
            repo,
            orchestrator: "t3",
            jobId: "next-skills",
          })).job;
          assert.ok(reuse);
          const report = yield* reportJobOutcome({
            id: reuse.id,
            claimToken: reuse.claimToken,
            outcome: "pr_opened",
            refNumber: 42,
            headSha: "abc123",
          });
          assert.equal(report.status, "done");
          assert.equal(report.nextJobId, null);
          const jobs = yield* store.withSyncTx((tx) => tx.listLedgerJobs());
          assert.equal(jobs.filter((row) => row.kind === "review").length, 1);
          assert.equal(
            jobs.find((row) => row.id === job.id)?.status,
            "needs_review"
          );
          assert.notEqual(
            review?.assignedModel?.family,
            job.assignedModel?.family
          );
        }).pipe(Effect.provide(makeSweepLayer(db, snapshots)));
      } finally {
        db.close();
      }
    })
);

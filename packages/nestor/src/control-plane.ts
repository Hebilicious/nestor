import { Effect, Layer } from "effect";

import { DecisionClassifier } from "./classifier.ts";
import { NestorUpstreamErrorSchema } from "./contracts.ts";
import { ackProjectDigest, getProjectDigest } from "./digest.ts";
import { GitHubClient } from "./github.ts";
import {
  RegistryMetricsClient,
  collectPortfolioMetrics,
  getMetricsOverview,
} from "./metrics.ts";
import {
  ClaimTokenGenerator,
  NestorAlarmScheduler,
  approveExternalIssueJob,
  claimNextJob,
  getRuntimeConfig,
  reportJobOutcome,
  setRuntimeConfig,
} from "./queue.ts";
import { PackageVersionChecker } from "./release-verify.ts";
import { NestorControlPlane } from "./service.ts";
import { NestorStore } from "./store.ts";
import {
  auditCompliance,
  listRepoInventory,
  runMaintenanceSweep,
  setRepoPolicy,
  syncRepoInventory,
} from "./sweep.ts";
import { WorkspaceFileFetcher } from "./workspace-discovery.ts";

/**
 * Full Nestor control-plane Effect Layer binding SQLite storage, lease/alarm scheduler,
 * GitHub App client, System One classifier, registry verifier, metrics, sweep engine, and digests.
 */
export const nestorControlPlaneLayer: Layer.Layer<
  NestorControlPlane,
  never,
  | NestorStore
  | NestorAlarmScheduler
  | ClaimTokenGenerator
  | GitHubClient
  | DecisionClassifier
  | PackageVersionChecker
  | WorkspaceFileFetcher
  | RegistryMetricsClient
> = Layer.effect(
  NestorControlPlane,
  Effect.gen(function* () {
    const store = yield* NestorStore;
    const scheduler = yield* NestorAlarmScheduler;
    const tokenGen = yield* ClaimTokenGenerator;
    const github = yield* GitHubClient;
    const classifier = yield* DecisionClassifier;
    const versionChecker = yield* PackageVersionChecker;
    const fileFetcher = yield* WorkspaceFileFetcher;
    const registryMetrics = yield* RegistryMetricsClient;

    const depsLayer = Layer.mergeAll(
      Layer.succeed(NestorStore, store),
      Layer.succeed(NestorAlarmScheduler, scheduler),
      Layer.succeed(ClaimTokenGenerator, tokenGen),
      Layer.succeed(GitHubClient, github),
      Layer.succeed(DecisionClassifier, classifier),
      Layer.succeed(PackageVersionChecker, versionChecker),
      Layer.succeed(WorkspaceFileFetcher, fileFetcher),
      Layer.succeed(RegistryMetricsClient, registryMetrics)
    );

    return NestorControlPlane.of({
      complianceAudit: (input) =>
        auditCompliance(input).pipe(Effect.provide(depsLayer)),
      configGet: (input) =>
        getRuntimeConfig(input).pipe(Effect.provide(depsLayer)),
      configSet: (input) =>
        setRuntimeConfig(input).pipe(Effect.provide(depsLayer)),
      digestAck: (input) =>
        ackProjectDigest(input).pipe(Effect.provide(depsLayer)),
      digestGet: (input) =>
        getProjectDigest(input).pipe(Effect.provide(depsLayer)),
      inventoryList: (input) =>
        listRepoInventory(input).pipe(Effect.provide(depsLayer)),
      inventorySync: (input) =>
        syncRepoInventory(input).pipe(Effect.provide(depsLayer)),
      jobsApprove: (input) =>
        approveExternalIssueJob(input).pipe(Effect.provide(depsLayer)),
      jobsClaim: (input) => claimNextJob(input).pipe(Effect.provide(depsLayer)),
      jobsReport: (input) =>
        reportJobOutcome(input).pipe(Effect.provide(depsLayer)),
      metricsCollect: (input) =>
        collectPortfolioMetrics(input).pipe(Effect.provide(depsLayer)),
      metricsOverview: (input) =>
        getMetricsOverview(input).pipe(Effect.provide(depsLayer)),
      policySet: (input) =>
        setRepoPolicy(input).pipe(Effect.provide(depsLayer)),
      sweepRun: (input) =>
        runMaintenanceSweep(input).pipe(Effect.provide(depsLayer)),
    });
  })
);

function unconfiguredUpstream(service: string, message: string) {
  return Effect.fail(
    NestorUpstreamErrorSchema.make({
      message,
      service,
      status: 503,
    })
  );
}

export const unconfiguredGitHubClientLayer: Layer.Layer<GitHubClient> =
  Layer.succeed(
    GitHubClient,
    GitHubClient.of({
      addIssueComment: () =>
        unconfiguredUpstream(
          "github",
          "GitHubClient requires heb-release credentials."
        ),
      addLabels: () =>
        unconfiguredUpstream(
          "github",
          "GitHubClient requires heb-release credentials."
        ),
      enablePullRequestAutoMerge: () =>
        unconfiguredUpstream(
          "github",
          "GitHubClient requires heb-release credentials."
        ),
      fetchRepoReleases: () =>
        unconfiguredUpstream(
          "github",
          "GitHubClient requires heb-release credentials."
        ),
      fetchRepoSnapshots: () =>
        unconfiguredUpstream(
          "github",
          "GitHubClient requires heb-release credentials."
        ),
      fetchRepoTraffic: () =>
        unconfiguredUpstream(
          "github",
          "GitHubClient requires heb-release credentials."
        ),
    })
  );

export const unconfiguredDecisionClassifierLayer: Layer.Layer<DecisionClassifier> =
  Layer.succeed(
    DecisionClassifier,
    DecisionClassifier.of({
      classifyDocsImpact: () =>
        unconfiguredUpstream(
          "classifier",
          "DecisionClassifier requires Cloudflare env.AI or Jev binding."
        ),
      classifyPr: () =>
        unconfiguredUpstream(
          "classifier",
          "DecisionClassifier requires Cloudflare env.AI or Jev binding."
        ),
      triageIssue: () =>
        unconfiguredUpstream(
          "classifier",
          "DecisionClassifier requires Cloudflare env.AI or Jev binding."
        ),
    })
  );

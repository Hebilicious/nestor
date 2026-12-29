import {
  Clock,
  DateTime,
  Effect,
  Option,
  Predicate,
  Result,
  Schema,
} from "effect";

import type { DeterministicPrPolicyOutcome } from "./automerge-policy.ts";
import { evaluatePullRequestPolicy, isBotActor } from "./automerge-policy.ts";
import {
  applyStoredComplianceOverrides,
  evaluateBlueprintDrift,
  getBlueprintProfile,
  hasCompliantReleaseSetup,
  hasShaPinnedWorkflowActions,
  parseUpstreamSourceOverride,
} from "./blueprints.ts";
import { recordPrClassificationSync } from "./classifier-ledger.ts";
import {
  DecisionClassifier,
  PrAutomergeClassificationSchema,
  parseAutomergeConfig,
  toClassifierJson,
} from "./classifier.ts";
import type {
  AutomergeConfig,
  AutomergeGateOutcome,
  PrAutomergeClassification,
} from "./classifier.ts";
import type {
  AgentLedgerRecord,
  BlueprintKind,
  ComplianceAuditEntry,
  ComplianceAuditInput,
  ComplianceAuditOutput,
  ComplianceFlags,
  DerivedTier,
  InventoryListInput,
  InventoryListOutput,
  InventorySyncInput,
  InventorySyncOutput,
  MaintenanceTier,
  NestorInvariantError,
  NestorStorageError,
  NestorUpstreamError,
  NestorValidationError,
  PackageSnapshot,
  PolicySetInput,
  PolicySetOutput,
  RenovateBatchItem,
  RepoInventoryEntry,
  RepoPolicyRecord,
  RepoSnapshotRecord,
  SweepRunInput,
  SweepRunOutput,
  UpstreamSource,
} from "./contracts.ts";
import {
  NestorInvariantErrorSchema,
  NestorValidationErrorSchema,
} from "./contracts.ts";
import {
  DEFAULT_CONVENTIONS_CONFIG,
  parseConventionsConfig,
} from "./conventions.ts";
import type { ConventionsConfig } from "./conventions.ts";
import {
  buildDocsCheckIdempotencyKey,
  buildDocsSyncIdempotencyKey,
  isDocsFilePath,
} from "./docs-sync.ts";
import { GitHubClient } from "./github.ts";
import type {
  GitHubPullRequestSummary,
  GitHubRepoFilesSummary,
  GitHubRepoSnapshot,
} from "./github.ts";
import {
  buildExternalIssueClassifierJson,
  buildOwnerIssueClassifierJson,
  evaluateIssueAuthorPolicy,
} from "./issue-policy.ts";
import { canRetrySkillsJob } from "./job-lease.machine.ts";
import {
  ClaimTokenGenerator,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_ROUNDS,
  reapExpiredLeasesSync,
  reportJobOutcome,
} from "./queue.ts";
import {
  PackageVersionChecker,
  selectReleaseTargets,
} from "./release-verify.ts";
import {
  SUPERSEDED_RENOVATE_BATCH_PREFIX,
  buildRenovateBatchSpec,
  encodeRenovateBatchMetadata,
  findQueuedRenovateBatchJobs,
  hasInFlightRenovateBatchJob,
  isBlockedRenovatePr,
  toRenovateBatchItem,
} from "./renovate-batch.ts";
import { NestorStore } from "./store.ts";
import type { SyncStoreTx } from "./store.ts";
import {
  AGENTS_CORE_MARKER,
  detectTemplateSyncDrift,
  needsNestorSkill,
  NESTOR_SKILL_VERSION,
  README_SECTION_MARKERS,
} from "./templates.ts";

const RootPackageJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    private: Schema.optionalKey(Schema.Boolean),
    version: Schema.optionalKey(Schema.String),
  })
);
const decodeRootPackageJson = Schema.decodeUnknownOption(RootPackageJsonSchema);

function nowIsoEffect(): Effect.Effect<string> {
  return Clock.currentTimeMillis.pipe(
    Effect.map((millis) => DateTime.formatIso(DateTime.makeUnsafe(millis)))
  );
}

export function deriveEffectiveTier(
  tier: MaintenanceTier,
  isArchived: boolean
): DerivedTier {
  return isArchived ? "archived" : tier;
}

export function deriveComplianceFlags(
  files: GitHubRepoFilesSummary,
  blueprint: BlueprintKind | null = null,
  overrides: Schema.JsonObject | null = null,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): ComplianceFlags {
  const hebRelease = hasCompliantReleaseSetup(files, conventions);
  const shaPinnedActions = hasShaPinnedWorkflowActions(files);
  const drift = evaluateBlueprintDrift(
    blueprint,
    files,
    overrides,
    conventions
  );
  return {
    blueprintDrift: drift.hasDrift,
    hebRelease,
    missingChecks: [...drift.missingChecks],
    readme: files.readmeText !== null && files.readmeText.trim().length > 0,
    renovate: files.renovateConfigText !== null,
    shaPinnedActions,
    skills: files.hasSkillsDir && files.agentsMdText !== null,
    skippedChecks: [...drift.skippedChecks],
  };
}

function inferRootPackages(
  files: GitHubRepoFilesSummary,
  existing: readonly PackageSnapshot[]
): readonly PackageSnapshot[] {
  if (existing.length > 0) {
    return existing;
  }
  if (files.packageJsonText === null) {
    return [];
  }
  const parsed = decodeRootPackageJson(files.packageJsonText);
  if (Option.isNone(parsed) || parsed.value.private === true) {
    return [];
  }
  return [
    {
      dl30d: 0,
      name: parsed.value.name,
      path: "package.json",
      registry: "npm",
      version: parsed.value.version ?? "0.0.0",
    },
  ];
}

function buildSnapshotUpsertInput(
  snapshot: GitHubRepoSnapshot,
  existingSnapshot: RepoSnapshotRecord | null,
  syncedAt: string,
  blueprint: BlueprintKind | null = null,
  overrides: Schema.JsonObject | null = null,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
) {
  return {
    compliance: deriveComplianceFlags(
      snapshot.files,
      blueprint,
      overrides,
      conventions
    ),
    defaultBranch: snapshot.defaultBranch,
    isArchived: snapshot.isArchived,
    isMoonrepo: snapshot.files.moonWorkspaceText !== null,
    latestRelease: snapshot.latestRelease,
    openIssues: snapshot.openIssuesCount,
    openPrs: snapshot.openPrsCount,
    packages: inferRootPackages(
      snapshot.files,
      existingSnapshot?.packages ?? []
    ),
    repo: snapshot.repo,
    stars: snapshot.stars,
    syncedAt,
  };
}

export function listRepoInventory(
  input: InventoryListInput
): Effect.Effect<InventoryListOutput, NestorStorageError, NestorStore> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const rows = yield* store.withSyncTx((tx) => {
      const policies = tx.listRepoPolicies();
      const snapshots = new Map(
        tx.listRepoSnapshots().map((entry) => [entry.repo, entry])
      );
      return { policies, snapshots };
    });

    const items: RepoInventoryEntry[] = [];
    for (const policy of rows.policies) {
      if (input.enabledOnly === true && !policy.enabled) {
        continue;
      }
      const snapshot = rows.snapshots.get(policy.repo) ?? null;
      const effectiveTier = deriveEffectiveTier(
        policy.tier,
        snapshot?.isArchived ?? false
      );
      if (input.tier !== undefined && effectiveTier !== input.tier) {
        continue;
      }
      items.push({
        blueprint: policy.blueprint,
        docsRepo: policy.docsRepo,
        effectiveTier,
        enabled: policy.enabled,
        readmeTemplate: policy.readmeTemplate,
        repo: policy.repo,
        snapshot,
        tier: policy.tier,
        upstreamSource: parseUpstreamSourceOverride(policy.overrides),
      });
    }

    return { items };
  });
}

export function setRepoPolicy(
  input: PolicySetInput
): Effect.Effect<
  PolicySetOutput,
  NestorStorageError | NestorValidationError,
  NestorStore
> {
  return Effect.gen(function* () {
    const trimmedRepo = input.repo.trim();
    if (!trimmedRepo.includes("/")) {
      return yield* Effect.fail(
        NestorValidationErrorSchema.make({
          message: `Repository policy slug "${input.repo}" must be formatted as owner/name.`,
        })
      );
    }

    const store = yield* NestorStore;
    const updatedAt = yield* nowIsoEffect();
    const policy = yield* store.withSyncTx((tx) => {
      const existing = tx.getRepoPolicy(trimmedRepo);
      return tx.upsertRepoPolicy({
        blueprint:
          input.blueprint === undefined
            ? (existing?.blueprint ?? null)
            : input.blueprint,
        docsRepo:
          input.docsRepo === undefined
            ? (existing?.docsRepo ?? null)
            : input.docsRepo,
        enabled: input.enabled ?? existing?.enabled ?? false,
        overrides: input.overrides ?? existing?.overrides ?? {},
        readmeTemplate:
          input.readmeTemplate === undefined
            ? (existing?.readmeTemplate ?? null)
            : input.readmeTemplate,
        repo: trimmedRepo,
        tier: input.tier,
        updatedAt,
      });
    });

    return { policy };
  });
}

function isFullyCompliant(
  flags: ComplianceFlags,
  blueprint: BlueprintKind | null
): boolean {
  if (flags.blueprintDrift || !flags.readme) {
    return false;
  }
  if (blueprint !== null && flags.missingChecks !== undefined) {
    return flags.missingChecks.length === 0;
  }
  return flags.renovate && flags.hebRelease && flags.skills;
}

export function auditCompliance(
  input: ComplianceAuditInput
): Effect.Effect<ComplianceAuditOutput, NestorStorageError, NestorStore> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    return yield* store.withSyncTx((tx) => {
      const conventions = parseConventionsConfig(
        tx.getRuntimeConfig("conventions")?.value ?? null
      );
      const policies = tx.listRepoPolicies();
      const snapshots = new Map(
        tx.listRepoSnapshots().map((entry) => [entry.repo, entry])
      );

      const items: ComplianceAuditEntry[] = [];
      for (const policy of policies) {
        if (input.repo !== undefined && policy.repo !== input.repo) {
          continue;
        }
        const snapshot = snapshots.get(policy.repo);
        if (snapshot === undefined) {
          continue;
        }

        const effectiveCompliance = applyStoredComplianceOverrides(
          snapshot.compliance,
          policy.blueprint,
          policy.overrides,
          conventions
        );
        const persisted = tx.upsertRepoSnapshot({
          compliance: effectiveCompliance,
          defaultBranch: snapshot.defaultBranch,
          isArchived: snapshot.isArchived,
          isMoonrepo: snapshot.isMoonrepo,
          latestRelease: snapshot.latestRelease,
          openIssues: snapshot.openIssues,
          openPrs: snapshot.openPrs,
          packages: snapshot.packages,
          repo: snapshot.repo,
          stars: snapshot.stars,
          syncedAt: snapshot.syncedAt,
        });

        if (
          input.onlyNonCompliant === true &&
          isFullyCompliant(persisted.compliance, policy.blueprint)
        ) {
          continue;
        }

        const profile = getBlueprintProfile(policy.blueprint, conventions);
        items.push({
          blueprint: policy.blueprint,
          compliance: persisted.compliance,
          effectiveTier: deriveEffectiveTier(policy.tier, persisted.isArchived),
          isMoonrepo: persisted.isMoonrepo,
          missingChecks: persisted.compliance.missingChecks ?? [],
          repo: policy.repo,
          skippedChecks: persisted.compliance.skippedChecks ?? [],
          templateRepo: profile?.templateRepo ?? null,
        });
      }

      return { items };
    });
  });
}

function toInvariantOrUpstream(
  cause: NestorUpstreamError | NestorValidationError
): NestorUpstreamError | NestorInvariantError {
  if (Predicate.isTagged(cause, "NestorUpstreamError")) {
    return cause;
  }
  return NestorInvariantErrorSchema.make({ message: cause.message });
}

export function syncRepoInventory(
  input: InventorySyncInput
): Effect.Effect<
  InventorySyncOutput,
  NestorStorageError | NestorUpstreamError | NestorValidationError,
  NestorStore | GitHubClient
> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const github = yield* GitHubClient;
    const syncedAt = yield* nowIsoEffect();

    const initial = yield* store.withSyncTx((tx) => {
      const conventions = parseConventionsConfig(
        tx.getRuntimeConfig("conventions")?.value ?? null
      );
      if (input.repo !== undefined) {
        const single = tx.getRepoPolicy(input.repo);
        return { conventions, policies: single === null ? [] : [single] };
      }
      return { conventions, policies: tx.listRepoPolicies() };
    });

    if (initial.policies.length === 0) {
      return { skippedArchived: 0, syncedRepos: 0 };
    }

    const snapshots = yield* github.fetchRepoSnapshots(
      initial.policies.map((entry) => entry.repo),
      { conventions: initial.conventions }
    );

    const policyByRepo = new Map(
      initial.policies.map((entry) => [entry.repo, entry])
    );

    return yield* store.withSyncTx((tx) => {
      let skippedArchived = 0;
      let syncedRepos = 0;
      for (const remote of snapshots) {
        const existing = tx.getRepoSnapshot(remote.repo);
        const policy = policyByRepo.get(remote.repo);
        tx.upsertRepoSnapshot(
          buildSnapshotUpsertInput(
            remote,
            existing,
            syncedAt,
            policy?.blueprint ?? null,
            policy?.overrides ?? null,
            initial.conventions
          )
        );
        if (remote.isArchived) {
          skippedArchived += 1;
        } else {
          syncedRepos += 1;
        }
      }
      return { skippedArchived, syncedRepos };
    });
  });
}

function hasApprovedCrossModelReview(
  ledgerRows: readonly AgentLedgerRecord[],
  repo: string,
  pr: GitHubPullRequestSummary
): boolean {
  const reviews = ledgerRows.filter(
    (row) =>
      row.repo === repo && row.kind === "review" && row.refNumber === pr.number
  );
  if (reviews.length === 0) {
    return false;
  }
  const [latest] = reviews.toSorted((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt)
  );
  return (
    latest !== undefined &&
    latest.status === "done" &&
    latest.headSha === pr.headRefOid &&
    latest.implFamily !== null &&
    latest.reviewFamily !== null &&
    latest.implFamily !== latest.reviewFamily
  );
}

interface SweepStats {
  automerged: number;
  jobsEnqueued: number;
  needsReview: number;
  releasesVerified: number;
  shadowLogged: number;
}

function recordNonClassifiedPrSync(params: {
  readonly automergeConfig: AutomergeConfig;
  readonly existing: AgentLedgerRecord | null;
  readonly id: string;
  readonly nowIso: string;
  readonly outcome: DeterministicPrPolicyOutcome;
  readonly pr: GitHubPullRequestSummary;
  readonly repo: string;
  readonly stats: SweepStats;
}) {
  const { existing, outcome, pr, repo, stats } = params;
  const idempotencyKey = `${repo}:${outcome.kind}:${pr.number}:${pr.headRefOid}`;
  const isShadowRelease =
    outcome.outcome === "deterministic_automerge_release" &&
    params.automergeConfig.mode === "shadow";

  if (outcome.outcome === "renovate_owns_security") {
    return null;
  }

  if (isShadowRelease) {
    stats.shadowLogged += 1;
  } else {
    stats.needsReview += 1;
  }

  const preservedStatus =
    existing !== null &&
    (existing.status === "claimed" || existing.status === "running")
      ? existing.status
      : ("needs_review" as const);

  return {
    ...leaseFieldsOrDefaults(existing),
    classifierJson: {
      deterministicOutcome: outcome.outcome,
      mode: params.automergeConfig.mode,
      prClass: outcome.prClass,
      reason: outcome.reason,
    },
    createdAt: existing?.createdAt ?? params.nowIso,
    headSha: pr.headRefOid,
    id: existing?.id ?? params.id,
    idempotencyKey,
    kind: outcome.kind,
    refNumber: pr.number,
    repo,
    shadowDecision: isShadowRelease ? "automerge" : null,
    status: preservedStatus,
    summary: `PR #${pr.number} (${outcome.prClass}): ${outcome.reason}`,
    updatedAt: params.nowIso,
  };
}

function leaseFieldsOrDefaults(existing: AgentLedgerRecord | null) {
  if (existing === null) {
    return {
      attempts: 0,
      claimToken: null,
      claimedUntil: null,
      digestSeenAt: null,
      implFamily: null,
      implModel: null,
      orchestrator: null,
      orchestratorRef: null,
      reviewFamily: null,
      reviewModel: null,
      round: 1,
    };
  }
  return {
    attempts: existing.attempts,
    claimToken: existing.claimToken,
    claimedUntil: existing.claimedUntil,
    digestSeenAt: existing.digestSeenAt,
    implFamily: existing.implFamily,
    implModel: existing.implModel,
    orchestrator: existing.orchestrator,
    orchestratorRef: existing.orchestratorRef,
    reviewFamily: existing.reviewFamily,
    reviewModel: existing.reviewModel,
    round: existing.round,
  };
}

function confirmAutoMergeOnGitHub(params: {
  readonly classification: PrAutomergeClassification | null;
  readonly dryRun: boolean;
  readonly gate: AutomergeGateOutcome | null;
  readonly id: string;
  readonly idempotencyKey: string;
  readonly kind: AgentLedgerRecord["kind"];
  readonly nowIso: string;
  readonly pr: GitHubPullRequestSummary;
  readonly repo: string;
  readonly stats: SweepStats;
}): Effect.Effect<
  void,
  NestorStorageError | NestorUpstreamError | NestorInvariantError,
  NestorStore | GitHubClient
> {
  return Effect.gen(function* () {
    const github = yield* GitHubClient;
    const store = yield* NestorStore;

    if (params.dryRun) {
      params.stats.shadowLogged += 1;
      return;
    }

    if (!params.pr.autoMergeEnabled) {
      yield* github
        .enablePullRequestAutoMerge({
          expectedHeadOid: params.pr.headRefOid,
          pullRequestId: params.pr.id,
        })
        .pipe(Effect.mapError(toInvariantOrUpstream));
    }

    const classifierJson =
      params.classification !== null && params.gate !== null
        ? toClassifierJson(params.classification, params.gate)
        : { deterministicOutcome: "deterministic_automerge_release" };

    const summaryPrefix = params.pr.autoMergeEnabled
      ? "Auto-merge already enabled"
      : "Auto-merge enabled";

    yield* store.withSyncTx((tx) => {
      const existing = tx.getLedgerJobByKey(params.idempotencyKey);
      tx.upsertLedgerObservation({
        ...leaseFieldsOrDefaults(existing),
        classifierJson,
        createdAt: existing?.createdAt ?? params.nowIso,
        headSha: params.pr.headRefOid,
        id: existing?.id ?? params.id,
        idempotencyKey: params.idempotencyKey,
        kind: params.kind,
        refNumber: params.pr.number,
        repo: params.repo,
        shadowDecision: null,
        status: "automerged",
        summary: `${summaryPrefix} for PR #${params.pr.number} (${params.pr.title})`,
        updatedAt: params.nowIso,
      });
    });

    params.stats.automerged += 1;
  });
}

// BOUNDARY: Decode repo policy overrides JSON for sweep behavior.
const RepoPolicySweepOverridesSchema = Schema.Struct({
  dispatchIssues: Schema.optionalKey(Schema.Boolean),
  summarizeExternalPrs: Schema.optionalKey(Schema.Boolean),
});

// BOUNDARY: Decode persisted external PR advisory metadata to preserve cached Clef summary on same-SHA refreshes.
const PersistedExternalPrMetadataSchema = Schema.Struct({
  advisoryAttempted: Schema.optionalKey(Schema.Boolean),
  advisorySummary: Schema.optionalKey(
    Schema.NullOr(PrAutomergeClassificationSchema)
  ),
});

interface ExternalPrAdvisoryState {
  readonly attempted: boolean;
  readonly classification: PrAutomergeClassification | null;
}

function readCachedExternalPrAdvisory(
  existing: AgentLedgerRecord | null
): ExternalPrAdvisoryState {
  if (existing === null || existing.classifierJson === null) {
    return { attempted: false, classification: null };
  }
  const parsed = Schema.decodeUnknownOption(PersistedExternalPrMetadataSchema)(
    existing.classifierJson
  );
  if (Option.isNone(parsed)) {
    return { attempted: false, classification: null };
  }
  const classification = parsed.value.advisorySummary ?? null;
  return {
    attempted: parsed.value.advisoryAttempted ?? classification !== null,
    classification,
  };
}

function shouldSummarizeExternalPrs(overrides: Schema.JsonObject): boolean {
  const parsed = Schema.decodeUnknownOption(RepoPolicySweepOverridesSchema)(
    overrides
  );
  return Option.isSome(parsed) && parsed.value.summarizeExternalPrs === true;
}

function shouldDispatchWipIssues(overrides: Schema.JsonObject): boolean {
  const parsed = Schema.decodeUnknownOption(RepoPolicySweepOverridesSchema)(
    overrides
  );
  return Option.isSome(parsed) && parsed.value.dispatchIssues === true;
}

function formatExternalPrSummary(
  pr: GitHubPullRequestSummary,
  advisory: ExternalPrAdvisoryState,
  outcomeReason?: string
): string {
  const author = pr.authorLogin ?? "unknown";
  const checks = pr.checksState ?? "UNKNOWN";
  const unresolved = String(pr.hasUnresolvedReviewThreads);
  const botGuidance =
    outcomeReason !== undefined &&
    !pr.isCrossRepository &&
    pr.authorLogin !== null &&
    isBotActor(pr.authorLogin, pr.authorIsBot)
      ? ` — ${outcomeReason}`
      : "";
  const base = `[external-pr] PR #${String(pr.number)} (@${author}, ${pr.authorAssociation}): ${pr.title} [CI=${checks} unresolved=${unresolved} diff=${String(pr.changedFiles)}f +${String(pr.additions)}/-${String(pr.deletions)}]${botGuidance}`;
  if (!advisory.attempted) {
    return base;
  }
  if (advisory.classification === null) {
    return `${base} — Clef unavailable (fail-closed needs_review)`;
  }
  const flags = [
    advisory.classification.breakingChange ? "breaking" : null,
    advisory.classification.hasRedFlags ? "red-flags" : null,
  ].filter((flag): flag is string => flag !== null);
  const flagSuffix = flags.length > 0 ? `, ${flags.join(", ")}` : "";
  return `${base} — Clef(${advisory.classification.category}, risk=${advisory.classification.risk}, conf=${advisory.classification.confidence.toFixed(2)}${flagSuffix})`;
}

function buildExternalPrObservation(params: {
  readonly advisory: ExternalPrAdvisoryState;
  readonly automergeConfig: AutomergeConfig;
  readonly existing: AgentLedgerRecord | null;
  readonly id: string;
  readonly nowIso: string;
  readonly outcome: DeterministicPrPolicyOutcome;
  readonly pr: GitHubPullRequestSummary;
  readonly repo: string;
}) {
  const { advisory, existing, outcome, pr, repo } = params;
  const idempotencyKey = `${repo}:${outcome.kind}:${String(pr.number)}:${pr.headRefOid}`;
  const advisoryJson: Schema.Json =
    advisory.classification === null
      ? null
      : {
          breakingChange: advisory.classification.breakingChange,
          category: advisory.classification.category,
          confidence: advisory.classification.confidence,
          decision: "needs_review",
          docsImpact: advisory.classification.docsImpact,
          hasRedFlags: advisory.classification.hasRedFlags,
          modelUsed: advisory.classification.modelUsed,
          provider: advisory.classification.provider,
          risk: advisory.classification.risk,
        };

  return {
    ...leaseFieldsOrDefaults(existing),
    classifierJson: {
      advisoryAttempted: advisory.attempted,
      advisorySummary: advisoryJson,
      checksState: pr.checksState,
      deterministicOutcome: outcome.outcome,
      diffStats: {
        additions: pr.additions,
        changedFiles: pr.changedFiles,
        deletions: pr.deletions,
      },
      externalAuthor: pr.authorLogin ?? "unknown",
      hasUnresolvedReviewThreads: pr.hasUnresolvedReviewThreads,
      mode: params.automergeConfig.mode,
      prClass: outcome.prClass,
      reason: outcome.reason,
    },
    createdAt: existing?.createdAt ?? params.nowIso,
    headSha: pr.headRefOid,
    id: existing?.id ?? params.id,
    idempotencyKey,
    kind: outcome.kind,
    refNumber: pr.number,
    repo,
    shadowDecision: null,
    status: "needs_review" as const,
    summary: formatExternalPrSummary(pr, advisory, outcome.reason),
    updatedAt: params.nowIso,
  };
}

function isTrackedNestorLedgerRow(row: AgentLedgerRecord): boolean {
  return (
    row.refNumber !== null &&
    row.refNumber > 0 &&
    row.kind !== "pr" &&
    row.kind !== "release" &&
    (row.orchestratorRef !== null || row.kind === "review")
  );
}

function collectTrackedNestorPrNumbersByRepo(
  ledgerRows: readonly AgentLedgerRecord[]
): ReadonlyMap<string, ReadonlySet<number>> {
  const byRepo = new Map<string, Set<number>>();
  for (const row of ledgerRows) {
    if (!isTrackedNestorLedgerRow(row) || row.refNumber === null) {
      continue;
    }
    let set = byRepo.get(row.repo);
    if (set === undefined) {
      set = new Set<number>();
      byRepo.set(row.repo, set);
    }
    set.add(row.refNumber);
  }
  return byRepo;
}

function isTrackedByNestorLedger(
  ledgerRows: readonly AgentLedgerRecord[],
  repo: string,
  prNumber: number
): boolean {
  return ledgerRows.some(
    (row) =>
      row.repo === repo &&
      row.refNumber === prNumber &&
      isTrackedNestorLedgerRow(row)
  );
}

function isMirrorNonExternalOutcome(
  upstreamSource: UpstreamSource | null,
  policyOutcome: DeterministicPrPolicyOutcome
): upstreamSource is UpstreamSource {
  return (
    upstreamSource !== null && policyOutcome.outcome !== "external_needs_review"
  );
}

function recordCopybaraMirrorPr(params: {
  readonly automergeConfig: AutomergeConfig;
  readonly nowIso: string;
  readonly policyOutcome: DeterministicPrPolicyOutcome;
  readonly pr: GitHubPullRequestSummary;
  readonly repo: string;
  readonly stats: SweepStats;
  readonly upstreamSource: UpstreamSource;
}): Effect.Effect<void, NestorStorageError, NestorStore | ClaimTokenGenerator> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const tokenGen = yield* ClaimTokenGenerator;
    const generatedMirrorId = yield* tokenGen.nextToken();
    const mirrorRowId = `job-${generatedMirrorId}`;
    const mirrorOutcome: DeterministicPrPolicyOutcome = {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: params.policyOutcome.kind,
      outcome: "needs_review",
      prClass: params.policyOutcome.prClass,
      reason: `Read-only Copybara mirror (published from ${params.upstreamSource.repo} at ${params.upstreamSource.path}/): port changes upstream and close this PR instead of merging directly.`,
    };
    yield* store.withSyncTx((tx) => {
      const key = `${params.repo}:${mirrorOutcome.kind}:${params.pr.number}:${params.pr.headRefOid}`;
      const existing = tx.getLedgerJobByKey(key);
      const obs = recordNonClassifiedPrSync({
        automergeConfig: params.automergeConfig,
        existing,
        id: mirrorRowId,
        nowIso: params.nowIso,
        outcome: mirrorOutcome,
        pr: params.pr,
        repo: params.repo,
        stats: params.stats,
      });
      if (obs !== null) {
        tx.upsertLedgerObservation(obs);
      }
    });
  });
}

function handleSinglePullRequest(params: {
  readonly allowReleaseAutomerge: boolean;
  readonly automergeConfig: AutomergeConfig;
  readonly conventions: ConventionsConfig;
  readonly dryRun: boolean;
  readonly ledgerRows: readonly AgentLedgerRecord[];
  readonly nowIso: string;
  readonly pr: GitHubPullRequestSummary;
  readonly repo: string;
  readonly requiresVaporPressBuildCheck: boolean;
  readonly stats: SweepStats;
  readonly summarizeExternalPrs: boolean;
  readonly upstreamSource: UpstreamSource | null;
}): Effect.Effect<
  {
    readonly blockedRenovate: RenovateBatchItem | null;
    readonly ownerIgnored: boolean;
  },
  NestorStorageError | NestorUpstreamError | NestorInvariantError,
  NestorStore | GitHubClient | DecisionClassifier | ClaimTokenGenerator
> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const classifier = yield* DecisionClassifier;
    const tokenGen = yield* ClaimTokenGenerator;
    const { automergeConfig, conventions, pr, repo, stats, upstreamSource } =
      params;

    const crossModelReviewApproved = hasApprovedCrossModelReview(
      params.ledgerRows,
      repo,
      pr
    );
    const trackedByNestorLedger = isTrackedByNestorLedger(
      params.ledgerRows,
      repo,
      pr.number
    );
    const policyOutcome = evaluatePullRequestPolicy(pr, {
      conventions,
      crossModelReviewApproved,
      requiresVaporPressBuildCheck: params.requiresVaporPressBuildCheck,
      trackedByNestorLedger,
    });

    if (policyOutcome.outcome === "owner_ignored") {
      return { blockedRenovate: null, ownerIgnored: true };
    }

    if (isMirrorNonExternalOutcome(upstreamSource, policyOutcome)) {
      yield* recordCopybaraMirrorPr({
        automergeConfig,
        nowIso: params.nowIso,
        policyOutcome,
        pr,
        repo,
        stats,
        upstreamSource,
      });
      return { blockedRenovate: null, ownerIgnored: false };
    }

    if (isBlockedRenovatePr(pr, policyOutcome)) {
      return {
        blockedRenovate: toRenovateBatchItem(pr, policyOutcome),
        ownerIgnored: false,
      };
    }

    const generatedId = yield* tokenGen.nextToken();
    const rowId = `job-${generatedId}`;

    if (policyOutcome.outcome === "deterministic_automerge_release") {
      if (automergeConfig.mode === "live" && params.allowReleaseAutomerge) {
        const key = `${repo}:release:${pr.number}:${pr.headRefOid}`;
        yield* confirmAutoMergeOnGitHub({
          classification: null,
          dryRun: params.dryRun,
          gate: null,
          id: rowId,
          idempotencyKey: key,
          kind: "release",
          nowIso: params.nowIso,
          pr,
          repo,
          stats,
        });
        return { blockedRenovate: null, ownerIgnored: false };
      }
      const effectiveOutcome: DeterministicPrPolicyOutcome =
        params.allowReleaseAutomerge
          ? policyOutcome
          : {
              enqueueClassifier: false,
              enqueueLocalJob: false,
              kind: "release",
              outcome: "needs_review",
              prClass: "release",
              reason: "WIP tier disables release auto-merge.",
            };
      yield* store.withSyncTx((tx) => {
        const key = `${repo}:${effectiveOutcome.kind}:${pr.number}:${pr.headRefOid}`;
        const existing = tx.getLedgerJobByKey(key);
        const shadowObs = recordNonClassifiedPrSync({
          automergeConfig,
          existing,
          id: rowId,
          nowIso: params.nowIso,
          outcome: effectiveOutcome,
          pr,
          repo,
          stats,
        });
        if (shadowObs !== null) {
          tx.upsertLedgerObservation(shadowObs);
        }
      });
      return { blockedRenovate: null, ownerIgnored: false };
    }

    if (policyOutcome.outcome === "external_needs_review") {
      const key = `${repo}:${policyOutcome.kind}:${String(pr.number)}:${pr.headRefOid}`;
      const existing = yield* store.withSyncTx((tx) =>
        tx.getLedgerJobByKey(key)
      );
      const isSameSha = existing !== null && existing.headSha === pr.headRefOid;
      const shouldRunAdvisory = params.summarizeExternalPrs && !isSameSha;
      let advisory: ExternalPrAdvisoryState = isSameSha
        ? readCachedExternalPrAdvisory(existing)
        : { attempted: false, classification: null };

      if (shouldRunAdvisory) {
        const advisoryResult = yield* classifier
          .classifyPr({
            author: pr.authorLogin ?? "unknown",
            body: pr.body,
            changedFiles: pr.files,
            checksPassed: pr.checksState === "SUCCESS",
            crossModelReviewApproved: false,
            diffLines: pr.additions + pr.deletions,
            diffSummary: `${String(pr.changedFiles)} files (+${String(pr.additions)}/-${String(pr.deletions)})`,
            isExternalContributor: true,
            isRenovate: false,
            labels: pr.labels,
            mergeable: pr.mergeable === "MERGEABLE",
            number: pr.number,
            repo,
            title: pr.title,
          })
          .pipe(Effect.result);
        advisory = {
          attempted: true,
          classification: Result.isSuccess(advisoryResult)
            ? advisoryResult.success
            : null,
        };
      }

      yield* store.withSyncTx((tx) => {
        const latestExisting = tx.getLedgerJobByKey(key);
        const observation = buildExternalPrObservation({
          advisory,
          automergeConfig,
          existing: latestExisting,
          id: rowId,
          nowIso: params.nowIso,
          outcome: policyOutcome,
          pr,
          repo,
        });
        if (
          latestExisting !== null &&
          latestExisting.status === "needs_review" &&
          latestExisting.summary === observation.summary
        ) {
          return;
        }
        tx.upsertLedgerObservation(observation);
      });
      stats.needsReview += 1;
      return { blockedRenovate: null, ownerIgnored: false };
    }

    const recordOutcome = (outcome: DeterministicPrPolicyOutcome) =>
      store.withSyncTx((tx) => {
        const key = `${repo}:${policyOutcome.kind}:${pr.number}:${pr.headRefOid}`;
        const existing = tx.getLedgerJobByKey(key);
        const obs = recordNonClassifiedPrSync({
          automergeConfig,
          existing,
          id: rowId,
          nowIso: params.nowIso,
          outcome,
          pr,
          repo,
          stats,
        });
        if (obs !== null) {
          tx.upsertLedgerObservation(obs);
        }
      });
    if (!policyOutcome.enqueueClassifier) {
      yield* recordOutcome(policyOutcome);
      return { blockedRenovate: null, ownerIgnored: false };
    }

    const { diff } = policyOutcome;
    const verdict = yield* classifier
      .classifyPr({
        author: pr.authorLogin ?? "unknown",
        body: pr.body,
        changedFiles: diff.files,
        checksPassed: pr.checksState === "SUCCESS",
        crossModelReviewApproved,
        diffLines: diff.additions + diff.deletions,
        diff: diff.patch,
        diffSummary: `${diff.files.length} files (+${diff.additions}/-${diff.deletions})`,
        isExternalContributor: false,
        isRenovate: policyOutcome.kind === "renovate",
        labels: pr.labels,
        mergeable: pr.mergeable === "MERGEABLE",
        number: pr.number,
        repo,
        title: pr.title,
      })
      .pipe(Effect.result);

    if (Result.isFailure(verdict)) {
      yield* recordOutcome({
        kind: policyOutcome.kind,
        prClass: policyOutcome.prClass,
        enqueueClassifier: false,
        enqueueLocalJob: false,
        outcome: "needs_review",
        reason: "Classification unavailable for this revision.",
      });
      return { blockedRenovate: null, ownerIgnored: false };
    }
    const classification = verdict.success;
    const idempotencyKey = `${repo}:${policyOutcome.kind}:${pr.number}:${pr.headRefOid}`;
    const recorded = yield* store.withSyncTx((tx) =>
      recordPrClassificationSync({
        automergeConfig,
        input: {
          classification,
          headSha: pr.headRefOid,
          id: rowId,
          idempotencyKey,
          kind: policyOutcome.kind,
          refNumber: pr.number,
          repo,
          statusWhenRecorded: "needs_review",
          summary: `PR #${pr.number}: ${pr.title} [${classification.modelUsed} decision=${classification.decision} risk=${classification.risk} confidence=${classification.confidence.toFixed(4)} breaking=${String(classification.breakingChange)} redFlags=${String(classification.hasRedFlags)}]`,
        },
        nowIso: params.nowIso,
        tx,
      })
    );

    if (recorded.gate.mode === "shadow") {
      stats.shadowLogged += 1;
      return { blockedRenovate: null, ownerIgnored: false };
    }

    if (recorded.gate.shouldEnableAutoMerge) {
      yield* confirmAutoMergeOnGitHub({
        classification,
        dryRun: params.dryRun,
        gate: recorded.gate,
        id: recorded.record.id,
        idempotencyKey,
        kind: policyOutcome.kind,
        nowIso: params.nowIso,
        pr,
        repo,
        stats,
      });
      return { blockedRenovate: null, ownerIgnored: false };
    }

    stats.needsReview += 1;
    return { blockedRenovate: null, ownerIgnored: false };
  });
}

const reconcileSkillsDelivery = Effect.fn("Nestor.reconcileSkillsDelivery")(
  function* (
    snapshot: GitHubRepoSnapshot,
    ledger: readonly AgentLedgerRecord[],
    stats: SweepStats
  ) {
    const job = ledger.find(
      (row) =>
        row.repo === snapshot.repo &&
        row.kind === "skills" &&
        row.status === "running"
    );
    if (job === undefined || job.claimToken === null) {
      return;
    }
    const marker = `ClientRequestId: ${job.id}:r${String(job.round)}`;
    const matches = snapshot.pullRequests.filter(
      (pr) =>
        !pr.isCrossRepository &&
        !pr.isDraft &&
        pr.authorAssociation === "OWNER" &&
        pr.baseRefName === snapshot.defaultBranch &&
        pr.body.split(/\r?\n/u).some((line) => line.trim() === marker) &&
        pr.files.some(
          (file) => file === "AGENTS.md" || file.startsWith(".agents/skills/")
        )
    );
    const [pr] = matches;
    if (matches.length !== 1 || pr === undefined) {
      return;
    }
    const result = yield* reportJobOutcome({
      claimToken: job.claimToken,
      headSha: pr.headRefOid,
      id: job.id,
      outcome: "pr_opened",
      refNumber: pr.number,
      summary: `Reconciled skills PR #${String(pr.number)} at ${pr.headRefOid}`,
    }).pipe(
      Effect.catchTag(["NestorValidationError", "NestorNotFoundError"], () =>
        Effect.succeed(null)
      )
    );
    if (result?.nextJobId !== undefined && result.nextJobId !== null) {
      stats.jobsEnqueued += 1;
    }
  }
);

const ACTIVE_TEMPLATE_LEDGER_STATUSES = new Set<AgentLedgerRecord["status"]>([
  "queued",
  "claimed",
  "running",
]);

interface PendingTemplateSyncJob {
  readonly classifierJson: Schema.JsonObject;
  readonly fingerprint: string;
  readonly idempotencyKey: string;
  readonly kind: "readme" | "skills";
  readonly summary: string;
}

function enqueueTemplateSyncJobs(params: {
  readonly skillsOnly: boolean;
  readonly blueprint: BlueprintKind | null;
  readonly conventions: ConventionsConfig;
  readonly dryRun: boolean;
  readonly nowIso: string;
  readonly overrides: Schema.JsonObject | null;
  readonly snapshot: GitHubRepoSnapshot;
  readonly stats: SweepStats;
  readonly tier: DerivedTier;
}): Effect.Effect<void, NestorStorageError, NestorStore | ClaimTokenGenerator> {
  return Effect.gen(function* () {
    if (params.dryRun) {
      return;
    }

    const drift = detectTemplateSyncDrift({
      blueprint: params.blueprint,
      conventions: params.conventions,
      files: params.snapshot.files,
      overrides: params.overrides,
      tier: params.tier,
    });

    const candidates: PendingTemplateSyncJob[] = [];
    const installNestor = needsNestorSkill(params.snapshot.files);
    if (drift.needsSkillsSync || installNestor) {
      const sigParts = [
        ...(installNestor ? [`nestor-v${NESTOR_SKILL_VERSION}`] : []),
        ...drift.missingSkills,
        ...(drift.missingAgentsCore ? [AGENTS_CORE_MARKER] : []),
      ].toSorted((left, right) => left.localeCompare(right));
      const fingerprint = sigParts.join(",");
      const summaryParts: string[] = [];
      if (installNestor) {
        summaryParts.push(
          `nestor skill v${NESTOR_SKILL_VERSION} and AGENTS.md link`
        );
      }
      if (drift.missingSkills.length > 0) {
        summaryParts.push(
          `canonical skills (${drift.missingSkills.join(", ")})`
        );
      }
      if (drift.missingAgentsCore) {
        summaryParts.push(`AGENTS.md (${AGENTS_CORE_MARKER} marker)`);
      }
      candidates.push({
        classifierJson: {
          templateSync: {
            installNestor,
            missingAgentsCore: drift.missingAgentsCore,
            missingSkills: [...drift.missingSkills],
          },
        },
        fingerprint,
        idempotencyKey: `${params.snapshot.repo}:skills:${params.snapshot.defaultBranch}:${fingerprint}`,
        kind: "skills",
        summary: `Sync ${summaryParts.join(" and ")}`,
      });
    }

    if (!params.skillsOnly && drift.needsReadmeSync) {
      const sortedMarkers = [...drift.missingReadmeMarkers].toSorted(
        (left, right) => left.localeCompare(right)
      );
      const fingerprint =
        sortedMarkers.length === 0
          ? README_SECTION_MARKERS.join(",")
          : sortedMarkers.join(",");
      candidates.push({
        classifierJson: {
          templateSync: {
            missingReadmeMarkers: [...drift.missingReadmeMarkers],
          },
        },
        fingerprint,
        idempotencyKey: `${params.snapshot.repo}:readme:${params.snapshot.defaultBranch}:${fingerprint}`,
        kind: "readme",
        summary: `Sync marker-managed README sections (${drift.missingReadmeMarkers.join(", ")})`,
      });
    }

    if (candidates.length === 0) {
      return;
    }

    const store = yield* NestorStore;
    const tokenGen = yield* ClaimTokenGenerator;

    for (const candidate of candidates) {
      const generated = yield* tokenGen.nextToken();
      const enqueued = yield* store.withSyncTx((tx) => {
        const previous = tx.getLedgerJobByKey(candidate.idempotencyKey);
        if (
          previous !== null &&
          !(
            params.skillsOnly &&
            previous.kind === "skills" &&
            canRetrySkillsJob({
              attempts: previous.attempts,
              currentStatus: previous.status,
              maxAttempts: DEFAULT_MAX_ATTEMPTS,
              maxRounds: DEFAULT_MAX_ROUNDS,
              round: previous.round,
            })
          )
        ) {
          return false;
        }
        const activeSameKind = tx
          .listLedgerJobs()
          .some(
            (row) =>
              row.repo === params.snapshot.repo &&
              row.kind === candidate.kind &&
              (ACTIVE_TEMPLATE_LEDGER_STATUSES.has(row.status) ||
                (row.kind === "skills" &&
                  row.status === "needs_review" &&
                  params.snapshot.pullRequests.some(
                    (pr) => pr.number === row.refNumber
                  )))
          );
        if (activeSameKind) {
          return false;
        }
        if (previous !== null) {
          tx.upsertLedgerObservation({
            ...previous,
            orchestratorRef: null,
            status: "queued",
            summary: candidate.summary,
            updatedAt: params.nowIso,
          });
          return true;
        }
        tx.enqueueLedgerJob({
          attempts: 0,
          claimToken: null,
          claimedUntil: null,
          classifierJson: candidate.classifierJson,
          createdAt: params.nowIso,
          digestSeenAt: null,
          headSha: params.snapshot.defaultBranch,
          id: `job-${generated}`,
          idempotencyKey: candidate.idempotencyKey,
          implFamily: null,
          implModel: null,
          kind: candidate.kind,
          orchestrator: null,
          orchestratorRef: null,
          refNumber: null,
          repo: params.snapshot.repo,
          reviewFamily: null,
          reviewModel: null,
          round: 1,
          shadowDecision: null,
          status: "queued",
          summary: candidate.summary,
          updatedAt: params.nowIso,
        });
        return true;
      });
      if (enqueued) {
        params.stats.jobsEnqueued += 1;
      }
    }
  });
}

function enqueueDocsSyncJobs(params: {
  readonly conventions: ConventionsConfig;
  readonly docsRepo: string | null;
  readonly dryRun: boolean;
  readonly nowIso: string;
  readonly snapshot: GitHubRepoSnapshot;
  readonly stats: SweepStats;
  readonly tier: DerivedTier;
}): Effect.Effect<
  void,
  NestorStorageError,
  NestorStore | ClaimTokenGenerator | DecisionClassifier
> {
  return Effect.gen(function* () {
    if (
      params.dryRun ||
      params.conventions.docs.tool === "none" ||
      params.tier !== "active" ||
      params.snapshot.mergedPullRequests.length === 0
    ) {
      return;
    }

    const store = yield* NestorStore;
    const tokenGen = yield* ClaimTokenGenerator;
    const classifier = yield* DecisionClassifier;

    for (const pr of params.snapshot.mergedPullRequests) {
      if (
        pr.files.some((filePath) =>
          isDocsFilePath(filePath, params.conventions.docs)
        )
      ) {
        continue;
      }
      const checkKey = buildDocsCheckIdempotencyKey(
        params.snapshot.repo,
        pr.number,
        pr.mergeCommitOid
      );
      const alreadyChecked = yield* store.withSyncTx(
        (tx) => tx.getLedgerJobByKey(checkKey) !== null
      );
      if (alreadyChecked) {
        continue;
      }

      const classificationResult = yield* classifier
        .classifyDocsImpact({
          changedFiles: pr.files,
          commitMessage: pr.body,
          mergedPrNumber: pr.number,
          prTitle: pr.title,
          repo: params.snapshot.repo,
        })
        .pipe(Effect.result);
      if (Result.isFailure(classificationResult)) {
        continue;
      }

      const classification = classificationResult.success;
      const checkToken = yield* tokenGen.nextToken();
      const syncToken = classification.docsImpact
        ? yield* tokenGen.nextToken()
        : null;

      const enqueued = yield* store.withSyncTx((tx) => {
        if (tx.getLedgerJobByKey(checkKey) === null) {
          tx.upsertLedgerObservation({
            attempts: 0,
            claimToken: null,
            claimedUntil: null,
            classifierJson: {
              docsCheck: {
                affectedArea: classification.affectedArea,
                confidence: classification.confidence,
                docsImpact: classification.docsImpact,
                mergeCommitOid: pr.mergeCommitOid,
                mergedPrNumber: pr.number,
              },
            },
            createdAt: params.nowIso,
            digestSeenAt: params.nowIso,
            headSha: `docs-check:${pr.mergeCommitOid}`,
            id: `job-${checkToken}`,
            idempotencyKey: checkKey,
            implFamily: null,
            implModel: null,
            kind: "docs",
            orchestrator: null,
            orchestratorRef: null,
            refNumber: pr.number,
            repo: params.snapshot.repo,
            reviewFamily: null,
            reviewModel: null,
            round: 1,
            shadowDecision: null,
            status: "done",
            summary: `Evaluated merged PR #${String(pr.number)} docs impact (${String(classification.docsImpact)})`,
            updatedAt: params.nowIso,
          });
        }

        if (!classification.docsImpact || syncToken === null) {
          return false;
        }

        const targetRepo = params.docsRepo ?? params.snapshot.repo;
        const syncKey = buildDocsSyncIdempotencyKey(
          targetRepo,
          params.snapshot.repo,
          pr.number,
          pr.mergeCommitOid
        );
        if (tx.getLedgerJobByKey(syncKey) !== null) {
          return false;
        }

        const areaSuffix =
          classification.affectedArea === null
            ? ""
            : ` (${classification.affectedArea})`;
        tx.enqueueLedgerJob({
          attempts: 0,
          claimToken: null,
          claimedUntil: null,
          classifierJson: {
            docsSync: {
              affectedArea: classification.affectedArea,
              confidence: classification.confidence,
              mergeCommitOid: pr.mergeCommitOid,
              mergedPrNumber: pr.number,
              sourceRepo: params.snapshot.repo,
              targetRepo,
            },
          },
          createdAt: params.nowIso,
          digestSeenAt: null,
          headSha: pr.mergeCommitOid,
          id: `job-${syncToken}`,
          idempotencyKey: syncKey,
          implFamily: null,
          implModel: null,
          kind: "docs",
          orchestrator: null,
          orchestratorRef: null,
          refNumber: pr.number,
          repo: targetRepo,
          reviewFamily: null,
          reviewModel: null,
          round: 1,
          shadowDecision: null,
          status: "queued",
          summary: `Sync ${params.conventions.docs.label} docs for ${params.snapshot.repo}#${String(pr.number)}: ${pr.title}${areaSuffix}`,
          updatedAt: params.nowIso,
        });
        return true;
      });

      if (enqueued) {
        params.stats.jobsEnqueued += 1;
      }
    }
  });
}

function retireStaleQueuedRenovateBatchesSync(params: {
  readonly nowIso: string;
  readonly queuedBatches: readonly AgentLedgerRecord[];
  readonly reason: string;
  readonly tx: SyncStoreTx;
}): void {
  for (const stale of params.queuedBatches) {
    params.tx.upsertLedgerObservation({
      ...stale,
      digestSeenAt: params.nowIso,
      status: "done",
      summary: params.reason,
      updatedAt: params.nowIso,
    });
  }
}

function enqueueRenovateBatchJob(params: {
  readonly dryRun: boolean;
  readonly items: readonly RenovateBatchItem[];
  readonly nowIso: string;
  readonly repo: string;
  readonly stats: SweepStats;
}): Effect.Effect<void, NestorStorageError, NestorStore | ClaimTokenGenerator> {
  return Effect.gen(function* () {
    if (params.dryRun) {
      return;
    }
    const store = yield* NestorStore;
    const tokenGen = yield* ClaimTokenGenerator;
    const spec =
      params.items.length > 0
        ? buildRenovateBatchSpec(params.repo, params.items)
        : null;
    const generated = spec === null ? null : yield* tokenGen.nextToken();

    const enqueued = yield* store.withSyncTx((tx) => {
      const ledgerRows = tx.listLedgerJobs();
      if (hasInFlightRenovateBatchJob(ledgerRows, params.repo)) {
        return false;
      }
      const queuedBatches = findQueuedRenovateBatchJobs(
        ledgerRows,
        params.repo
      );
      if (spec === null || generated === null) {
        retireStaleQueuedRenovateBatchesSync({
          nowIso: params.nowIso,
          queuedBatches,
          reason: `${SUPERSEDED_RENOVATE_BATCH_PREFIX}: no blocked Renovate PRs remain`,
          tx,
        });
        return false;
      }
      if (
        queuedBatches.some((row) => row.idempotencyKey === spec.idempotencyKey)
      ) {
        return false;
      }
      retireStaleQueuedRenovateBatchesSync({
        nowIso: params.nowIso,
        queuedBatches,
        reason: `${SUPERSEDED_RENOVATE_BATCH_PREFIX} by ${spec.summary}`,
        tx,
      });
      if (tx.getLedgerJobByKey(spec.idempotencyKey) !== null) {
        return false;
      }
      tx.enqueueLedgerJob({
        attempts: 0,
        claimToken: null,
        claimedUntil: null,
        classifierJson: encodeRenovateBatchMetadata(spec.context),
        createdAt: params.nowIso,
        digestSeenAt: null,
        headSha: spec.fingerprint,
        id: `job-${generated}`,
        idempotencyKey: spec.idempotencyKey,
        implFamily: null,
        implModel: null,
        kind: "renovate",
        orchestrator: null,
        orchestratorRef: null,
        refNumber: null,
        repo: params.repo,
        reviewFamily: null,
        reviewModel: null,
        round: 1,
        shadowDecision: null,
        status: "queued",
        summary: spec.summary,
        updatedAt: params.nowIso,
      });
      return true;
    });

    if (enqueued) {
      params.stats.jobsEnqueued += 1;
    }
  });
}

function verifyLatestReleaseEffect(params: {
  readonly latestRelease: string | null;
  readonly nowIso: string;
  readonly packages: readonly PackageSnapshot[];
  readonly repo: string;
  readonly stats: SweepStats;
}): Effect.Effect<
  void,
  NestorStorageError | NestorUpstreamError,
  NestorStore | PackageVersionChecker | ClaimTokenGenerator
> {
  return Effect.gen(function* () {
    const { latestRelease } = params;
    const targets = selectReleaseTargets(params.packages, latestRelease);
    if (targets.length === 0) {
      return;
    }

    const checker = yield* PackageVersionChecker;
    const store = yield* NestorStore;
    const tokenGen = yield* ClaimTokenGenerator;

    const releaseMarker =
      latestRelease ??
      targets
        .map((t) => `${t.name}@${t.expectedVersion}`)
        .toSorted()
        .join(",");
    const releaseKey = `${params.repo}:release:0:${releaseMarker}`;
    const alreadyRecorded = yield* store.withSyncTx(
      (tx) => tx.getLedgerJobByKey(releaseKey) !== null
    );
    if (alreadyRecorded) {
      return;
    }

    let allPublished = true;
    for (const target of targets) {
      const check = yield* checker.verifyPublished(target);
      if (!check.published) {
        allPublished = false;
        break;
      }
    }
    if (!allPublished) {
      return;
    }

    const token = yield* tokenGen.nextToken();
    yield* store.withSyncTx((tx) => {
      tx.upsertLedgerObservation({
        attempts: 0,
        claimToken: null,
        claimedUntil: null,
        classifierJson: {
          packages: targets.map((t) => `${t.name}@${t.expectedVersion}`),
          verifiedRelease: releaseMarker,
        },
        createdAt: params.nowIso,
        digestSeenAt: null,
        headSha: releaseMarker,
        id: `job-${token}`,
        idempotencyKey: releaseKey,
        implFamily: null,
        implModel: null,
        kind: "release",
        orchestrator: null,
        orchestratorRef: null,
        refNumber: 0,
        repo: params.repo,
        reviewFamily: null,
        reviewModel: null,
        round: 1,
        shadowDecision: null,
        status: "released",
        summary: `Verified published release ${releaseMarker} (${targets.map((t) => `${t.name}@${t.expectedVersion}`).join(", ")})`,
        updatedAt: params.nowIso,
      });
    });

    params.stats.releasesVerified += 1;
  });
}

function enqueueTriagedIssues(params: {
  readonly conventions: ConventionsConfig;
  readonly dryRun: boolean;
  readonly nowIso: string;
  readonly snapshot: GitHubRepoSnapshot;
  readonly stats: SweepStats;
}): Effect.Effect<
  void,
  NestorStorageError,
  NestorStore | ClaimTokenGenerator | DecisionClassifier
> {
  return Effect.gen(function* () {
    if (params.dryRun || params.snapshot.issues.length === 0) {
      return;
    }
    const store = yield* NestorStore;
    const tokenGen = yield* ClaimTokenGenerator;
    const classifier = yield* DecisionClassifier;

    for (const issue of params.snapshot.issues) {
      const policyOutcome = evaluateIssueAuthorPolicy(
        params.snapshot.repo,
        issue,
        params.conventions
      );
      if (policyOutcome.kind === "ignore_bot_dashboard") {
        continue;
      }

      const key = `${params.snapshot.repo}:issue:${issue.number}:${params.snapshot.defaultBranch}`;
      const alreadyTracked = yield* store.withSyncTx(
        (tx) => tx.getLedgerJobByKey(key) !== null
      );
      if (alreadyTracked) {
        continue;
      }

      const generated = yield* tokenGen.nextToken();
      if (policyOutcome.kind === "enqueue_owner") {
        const outcome = yield* store.withSyncTx((tx) => {
          if (tx.getLedgerJobByKey(key) !== null) {
            return "existing" as const;
          }
          tx.enqueueLedgerJob({
            attempts: 0,
            claimToken: null,
            claimedUntil: null,
            classifierJson: buildOwnerIssueClassifierJson(issue),
            createdAt: params.nowIso,
            digestSeenAt: null,
            headSha: params.snapshot.defaultBranch,
            id: `job-${generated}`,
            idempotencyKey: key,
            implFamily: null,
            implModel: null,
            kind: "issue",
            orchestrator: null,
            orchestratorRef: null,
            refNumber: issue.number,
            repo: params.snapshot.repo,
            reviewFamily: null,
            reviewModel: null,
            round: 1,
            shadowDecision: null,
            status: "queued",
            summary: `Issue #${issue.number}: ${issue.title}`,
            updatedAt: params.nowIso,
          });
          return "queued" as const;
        });
        if (outcome === "queued") {
          params.stats.jobsEnqueued += 1;
        }
        continue;
      }

      const triageResult = yield* classifier
        .triageIssue({
          author: issue.authorLogin ?? "unknown",
          body: issue.body,
          isExternalAuthor: true,
          labels: issue.labels,
          number: issue.number,
          repo: params.snapshot.repo,
          title: issue.title,
        })
        .pipe(Effect.result);

      const triage = Result.isSuccess(triageResult)
        ? triageResult.success
        : null;
      const triageError = Result.isFailure(triageResult)
        ? triageResult.failure.message
        : null;
      const authorLabel =
        issue.authorLogin === null ? "unknown" : `@${issue.authorLogin}`;
      const botGuidance =
        issue.authorLogin !== null &&
        isBotActor(issue.authorLogin, issue.authorIsBot)
          ? ` — ${policyOutcome.reason}`
          : "";
      const triageTag =
        triage === null
          ? ""
          : ` [triage=${triage.kind}/${triage.priority} actionable=${String(triage.actionable)} conf=${triage.confidence.toFixed(2)}]`;
      const summary = `[external-issue] Issue #${issue.number} (${authorLabel}, ${issue.authorAssociation}): ${issue.title}${botGuidance}${triageTag}`;

      const outcome = yield* store.withSyncTx((tx) => {
        if (tx.getLedgerJobByKey(key) !== null) {
          return "existing" as const;
        }
        tx.enqueueLedgerJob({
          attempts: 0,
          claimToken: null,
          claimedUntil: null,
          classifierJson: buildExternalIssueClassifierJson({
            issue,
            reason: policyOutcome.reason,
            triage,
            triageError,
          }),
          createdAt: params.nowIso,
          digestSeenAt: null,
          headSha: params.snapshot.defaultBranch,
          id: `job-${generated}`,
          idempotencyKey: key,
          implFamily: null,
          implModel: null,
          kind: "issue",
          orchestrator: null,
          orchestratorRef: null,
          refNumber: issue.number,
          repo: params.snapshot.repo,
          reviewFamily: null,
          reviewModel: null,
          round: 1,
          shadowDecision: null,
          status: "needs_review",
          summary,
          updatedAt: params.nowIso,
        });
        return "needs_review" as const;
      });
      if (outcome === "needs_review") {
        params.stats.needsReview += 1;
      }
    }
  });
}

/**
 * Execute one Nestor maintenance sweep:
 * 1) Reap expired claim leases synchronously
 * 2) Sync enabled non-archived repositories from GitHub
 * 3) Evaluate deterministic preconditions BEFORE System One DecisionClassifier
 * 4) Isolate external contributor PRs as remote-only `needs_review` (never queued locally)
 * 5) Execute guarded native `enablePullRequestAutoMerge` only when `mode === "live"` and `!dryRun`
 * 6) Verify published npm package versions for Changesets releases and enqueue open issues
 */
function isDocsSyncLedgerRow(row: AgentLedgerRecord): boolean {
  return (
    row.kind === "docs" &&
    (row.idempotencyKey.startsWith(`${row.repo}:docs-sync:`) ||
      row.idempotencyKey.startsWith(`${row.repo}:docs-check:`))
  );
}

function isStalePrObservation(
  row: AgentLedgerRecord,
  repo: string,
  openPrHeads: ReadonlyMap<number, string>,
  ignoredOwnerPrNumbers: ReadonlySet<number>,
  completeOpenPrList: boolean,
  hasReplacementPrRow: (refNumber: number, headSha: string) => boolean
): boolean {
  if (
    row.repo !== repo ||
    row.status !== "needs_review" ||
    row.digestSeenAt !== null ||
    row.kind === "issue" ||
    isDocsSyncLedgerRow(row) ||
    row.refNumber === null ||
    row.refNumber <= 0
  ) {
    return false;
  }
  if (ignoredOwnerPrNumbers.has(row.refNumber)) {
    return true;
  }
  const currentHead = openPrHeads.get(row.refNumber);
  if (currentHead === undefined) {
    return completeOpenPrList;
  }
  if (row.headSha !== null && row.headSha !== currentHead) {
    return true;
  }
  return row.kind === "docs" && hasReplacementPrRow(row.refNumber, currentHead);
}

function retireStalePrObservations(params: {
  readonly dryRun: boolean;
  readonly ignoredOwnerPrNumbers: ReadonlySet<number>;
  readonly nowIso: string;
  readonly snapshot: GitHubRepoSnapshot;
}): Effect.Effect<void, NestorStorageError, NestorStore> {
  return Effect.gen(function* () {
    if (params.dryRun) {
      return;
    }
    const openPrHeads = new Map(
      params.snapshot.pullRequests.map((pr) => [pr.number, pr.headRefOid])
    );
    const completeOpenPrList =
      params.snapshot.openPrsCount <= params.snapshot.pullRequests.length;
    const store = yield* NestorStore;
    yield* store.withSyncTx((tx) => {
      const hasReplacementPrRow = (refNumber: number, headSha: string) =>
        tx.getLedgerJobByKey(
          `${params.snapshot.repo}:pr:${String(refNumber)}:${headSha}`
        ) !== null;
      for (const row of tx.listUnseenDigestJobs()) {
        if (
          isStalePrObservation(
            row,
            params.snapshot.repo,
            openPrHeads,
            params.ignoredOwnerPrNumbers,
            completeOpenPrList,
            hasReplacementPrRow
          )
        ) {
          tx.ackDigestJob(row.id, params.nowIso, params.nowIso);
        }
      }
    });
  });
}

function requiresVaporPressDocsCheck(
  policy: RepoPolicyRecord | undefined
): boolean {
  return policy !== undefined && policy.docsRepo !== null;
}

function sweepRepositoryPullRequests(params: {
  readonly allowReleaseAutomerge: boolean;
  readonly automergeConfig: AutomergeConfig;
  readonly conventions: ConventionsConfig;
  readonly dryRun: boolean;
  readonly ledgerRows: readonly AgentLedgerRecord[];
  readonly nowIso: string;
  readonly requiresVaporPressBuildCheck: boolean;
  readonly snapshot: GitHubRepoSnapshot;
  readonly stats: SweepStats;
  readonly summarizeExternalPrs: boolean;
  readonly upstreamSource: UpstreamSource | null;
}): Effect.Effect<
  void,
  NestorStorageError | NestorUpstreamError | NestorInvariantError,
  NestorStore | GitHubClient | DecisionClassifier | ClaimTokenGenerator
> {
  return Effect.gen(function* () {
    const blockedRenovateItems: RenovateBatchItem[] = [];
    const ignoredOwnerPrNumbers = new Set<number>();
    for (const pr of params.snapshot.pullRequests) {
      const result = yield* handleSinglePullRequest({
        allowReleaseAutomerge: params.allowReleaseAutomerge,
        automergeConfig: params.automergeConfig,
        conventions: params.conventions,
        dryRun: params.dryRun,
        ledgerRows: params.ledgerRows,
        nowIso: params.nowIso,
        pr,
        repo: params.snapshot.repo,
        requiresVaporPressBuildCheck: params.requiresVaporPressBuildCheck,
        stats: params.stats,
        summarizeExternalPrs: params.summarizeExternalPrs,
        upstreamSource: params.upstreamSource,
      });
      if (result.ownerIgnored) {
        ignoredOwnerPrNumbers.add(pr.number);
      }
      if (result.blockedRenovate !== null) {
        blockedRenovateItems.push(result.blockedRenovate);
      }
    }

    yield* retireStalePrObservations({
      dryRun: params.dryRun,
      ignoredOwnerPrNumbers,
      nowIso: params.nowIso,
      snapshot: params.snapshot,
    });

    if (params.upstreamSource === null) {
      yield* enqueueRenovateBatchJob({
        dryRun: params.dryRun,
        items: blockedRenovateItems,
        nowIso: params.nowIso,
        repo: params.snapshot.repo,
        stats: params.stats,
      });
    }
  });
}

function sweepDirectRepoPostPrWork(params: {
  readonly conventions: ConventionsConfig;
  readonly dryRun: boolean;
  readonly effectiveTier: Exclude<DerivedTier, "archived" | "unmaintained">;
  readonly nowIso: string;
  readonly policy: RepoPolicyRecord | undefined;
  readonly remote: GitHubRepoSnapshot;
  readonly stats: SweepStats;
}): Effect.Effect<
  void,
  NestorStorageError | NestorUpstreamError | NestorInvariantError,
  NestorStore | DecisionClassifier | ClaimTokenGenerator
> {
  return Effect.gen(function* () {
    const canDispatchIssues =
      params.effectiveTier !== "wip" ||
      (params.policy !== undefined &&
        shouldDispatchWipIssues(params.policy.overrides));
    if (canDispatchIssues) {
      yield* enqueueTriagedIssues({
        conventions: params.conventions,
        dryRun: params.dryRun,
        nowIso: params.nowIso,
        snapshot: params.remote,
        stats: params.stats,
      });
    }
    yield* enqueueDocsSyncJobs({
      conventions: params.conventions,
      docsRepo: params.policy?.docsRepo ?? null,
      dryRun: params.dryRun,
      nowIso: params.nowIso,
      snapshot: params.remote,
      stats: params.stats,
      tier: params.effectiveTier,
    });
  });
}

function sweepSingleRepository(params: {
  readonly automergeConfig: AutomergeConfig;
  readonly conventions: ConventionsConfig;
  readonly dryRun: boolean;
  readonly ledgerRows: readonly AgentLedgerRecord[];
  readonly nowIso: string;
  readonly policy: RepoPolicyRecord | undefined;
  readonly remote: GitHubRepoSnapshot;
  readonly skillsOnly: boolean;
  readonly stats: SweepStats;
  readonly stored: RepoSnapshotRecord;
}): Effect.Effect<
  void,
  NestorStorageError | NestorUpstreamError | NestorInvariantError,
  | NestorStore
  | GitHubClient
  | DecisionClassifier
  | PackageVersionChecker
  | ClaimTokenGenerator
> {
  return Effect.gen(function* () {
    const { policy, remote, stored } = params;
    const effectiveTier =
      policy === undefined
        ? ("maintenance" as const)
        : deriveEffectiveTier(policy.tier, remote.isArchived);
    if (effectiveTier === "unmaintained" || effectiveTier === "archived") {
      return;
    }

    const upstreamSource = parseUpstreamSourceOverride(
      policy?.overrides ?? null
    );
    if (upstreamSource === null) {
      yield* enqueueTemplateSyncJobs({
        blueprint: policy?.blueprint ?? null,
        conventions: params.conventions,
        dryRun: params.dryRun,
        nowIso: params.nowIso,
        overrides: policy?.overrides ?? null,
        skillsOnly: params.skillsOnly,
        snapshot: remote,
        stats: params.stats,
        tier: effectiveTier,
      });
    }
    if (params.skillsOnly) {
      if (!params.dryRun && upstreamSource === null) {
        yield* reconcileSkillsDelivery(remote, params.ledgerRows, params.stats);
      }
      return;
    }

    const allowReleaseAutomerge =
      effectiveTier !== "wip" && upstreamSource === null;
    const requiresVaporPressBuildCheck = requiresVaporPressDocsCheck(policy);
    const summarizeExternalPrs =
      policy !== undefined && shouldSummarizeExternalPrs(policy.overrides);
    yield* sweepRepositoryPullRequests({
      allowReleaseAutomerge,
      automergeConfig: params.automergeConfig,
      conventions: params.conventions,
      dryRun: params.dryRun,
      ledgerRows: params.ledgerRows,
      nowIso: params.nowIso,
      requiresVaporPressBuildCheck,
      snapshot: remote,
      stats: params.stats,
      summarizeExternalPrs,
      upstreamSource,
    });

    yield* verifyLatestReleaseEffect({
      latestRelease: remote.latestRelease,
      nowIso: params.nowIso,
      packages: stored.packages,
      repo: remote.repo,
      stats: params.stats,
    });

    if (upstreamSource === null) {
      yield* sweepDirectRepoPostPrWork({
        conventions: params.conventions,
        dryRun: params.dryRun,
        effectiveTier,
        nowIso: params.nowIso,
        policy,
        remote,
        stats: params.stats,
      });
    }
  });
}

export function runMaintenanceSweep(
  input: SweepRunInput
): Effect.Effect<
  SweepRunOutput,
  NestorStorageError | NestorUpstreamError | NestorInvariantError,
  | NestorStore
  | GitHubClient
  | DecisionClassifier
  | PackageVersionChecker
  | ClaimTokenGenerator
> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const github = yield* GitHubClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    const dryRun = input.dryRun === true;

    const initial = yield* store.withSyncTx((tx) => {
      const recovery = reapExpiredLeasesSync(tx, nowMs);
      const policies = tx
        .listRepoPolicies()
        .filter(
          (policy) =>
            policy.enabled &&
            (input.repo === undefined || policy.repo === input.repo)
        );
      const cachedSnapshots = new Map(
        tx.listRepoSnapshots().map((entry) => [entry.repo, entry])
      );
      const automergeConfig = parseAutomergeConfig(
        tx.getRuntimeConfig("automerge")?.value ?? null
      );
      const conventions = parseConventionsConfig(
        tx.getRuntimeConfig("conventions")?.value ?? null
      );
      const targetPolicies = policies.filter(
        (policy) => cachedSnapshots.get(policy.repo)?.isArchived !== true
      );
      const ledgerRows = tx.listLedgerJobs();
      return {
        automergeConfig,
        conventions,
        ledgerRows,
        recovery,
        targetPolicies,
      };
    });

    if (initial.targetPolicies.length === 0) {
      return {
        automerged: 0,
        expiredFailed: initial.recovery.failedIds.length,
        expiredRequeued: initial.recovery.requeuedIds.length,
        jobsEnqueued: 0,
        needsReview: 0,
        releasesVerified: 0,
        shadowLogged: 0,
        sweptRepos: 0,
      };
    }

    const trackedPrNumbersByRepo = collectTrackedNestorPrNumbersByRepo(
      initial.ledgerRows
    );
    const remoteSnapshots = yield* github
      .fetchRepoSnapshots(
        initial.targetPolicies.map((entry) => entry.repo),
        {
          conventions: initial.conventions,
          includeDiffs: input.skillsOnly !== true,
          trackedPrNumbersByRepo,
        }
      )
      .pipe(Effect.mapError(toInvariantOrUpstream));

    const targetPolicyByRepo = new Map(
      initial.targetPolicies.map((entry) => [entry.repo, entry])
    );

    const persistedSnapshots = yield* store.withSyncTx((tx) => {
      const saved: {
        readonly remote: GitHubRepoSnapshot;
        readonly stored: RepoSnapshotRecord;
      }[] = [];
      for (const remote of remoteSnapshots) {
        const existing = tx.getRepoSnapshot(remote.repo);
        const policy = targetPolicyByRepo.get(remote.repo);
        const stored = tx.upsertRepoSnapshot(
          buildSnapshotUpsertInput(
            remote,
            existing,
            nowIso,
            policy?.blueprint ?? null,
            policy?.overrides ?? null,
            initial.conventions
          )
        );
        if (!remote.isArchived) {
          saved.push({ remote, stored });
        }
      }
      return saved;
    });

    const stats: SweepStats = {
      automerged: 0,
      jobsEnqueued: 0,
      needsReview: 0,
      releasesVerified: 0,
      shadowLogged: 0,
    };

    for (const { remote, stored } of persistedSnapshots) {
      yield* sweepSingleRepository({
        automergeConfig: initial.automergeConfig,
        conventions: initial.conventions,
        dryRun,
        ledgerRows: initial.ledgerRows,
        nowIso,
        policy: targetPolicyByRepo.get(remote.repo),
        remote,
        skillsOnly: input.skillsOnly === true,
        stats,
        stored,
      });
    }

    return {
      automerged: stats.automerged,
      expiredFailed: initial.recovery.failedIds.length,
      expiredRequeued: initial.recovery.requeuedIds.length,
      jobsEnqueued: stats.jobsEnqueued,
      needsReview: stats.needsReview,
      releasesVerified: stats.releasesVerified,
      shadowLogged: stats.shadowLogged,
      sweptRepos: persistedSnapshots.length,
    };
  });
}

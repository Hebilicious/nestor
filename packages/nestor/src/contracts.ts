import { Schema } from "effect";

export const MaintenanceTierSchema = Schema.Literals([
  "active",
  "wip",
  "maintenance",
  "unmaintained",
]);
export type MaintenanceTier = typeof MaintenanceTierSchema.Type;

export const DerivedTierSchema = Schema.Literals([
  "active",
  "wip",
  "maintenance",
  "unmaintained",
  "archived",
]);
export type DerivedTier = typeof DerivedTierSchema.Type;

export const BUILTIN_BLUEPRINT_KINDS = [
  "heb-stack",
  "ts-lib",
  "rust-cli",
  "nuxt-module",
] as const;

export const BlueprintKindSchema = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,63}$/u)
);
export type BlueprintKind = typeof BlueprintKindSchema.Type;

export const JobKindSchema = Schema.Literals([
  "issue",
  "pr",
  "review",
  "renovate",
  "tooling",
  "skills",
  "readme",
  "docs",
  "release",
]);
export type JobKind = typeof JobKindSchema.Type;

export const JobStatusSchema = Schema.Literals([
  "queued",
  "claimed",
  "running",
  "needs_review",
  "automerged",
  "released",
  "done",
  "blocked",
  "failed",
]);
export type JobStatus = typeof JobStatusSchema.Type;

export const JobOutcomeSchema = Schema.Literals([
  "running",
  "pr_opened",
  "needs_review",
  "changes_requested",
  "approved",
  "automerged",
  "released",
  "done",
  "blocked",
  "failed",
  "quota_limit",
]);
export type JobOutcome = typeof JobOutcomeSchema.Type;

export const RuntimeConfigKeySchema = Schema.Literals([
  "schedules",
  "models",
  "classifier",
  "automerge",
  "conventions",
]);
export type RuntimeConfigKey = typeof RuntimeConfigKeySchema.Type;

export const AutomergeModeSchema = Schema.Literals(["shadow", "live"]);
export type AutomergeMode = typeof AutomergeModeSchema.Type;

export const RegistryKindSchema = Schema.Literals([
  "npm",
  "crates",
  "pypi",
  "jsr",
]);
export type RegistryKind = typeof RegistryKindSchema.Type;

export const NestorStorageErrorSchema = Schema.TaggedStruct(
  "NestorStorageError",
  {
    reason: Schema.String,
  }
);
export type NestorStorageError = typeof NestorStorageErrorSchema.Type;

export const NestorValidationErrorSchema = Schema.TaggedStruct(
  "NestorValidationError",
  {
    message: Schema.String,
  }
);
export type NestorValidationError = typeof NestorValidationErrorSchema.Type;

export const NestorNotFoundErrorSchema = Schema.TaggedStruct(
  "NestorNotFoundError",
  {
    id: Schema.String,
    resource: Schema.String,
  }
);
export type NestorNotFoundError = typeof NestorNotFoundErrorSchema.Type;

export const NestorUpstreamErrorSchema = Schema.TaggedStruct(
  "NestorUpstreamError",
  {
    message: Schema.String,
    service: Schema.String,
    status: Schema.Int,
  }
);
export type NestorUpstreamError = typeof NestorUpstreamErrorSchema.Type;

export const NestorInvariantErrorSchema = Schema.TaggedStruct(
  "NestorInvariantError",
  {
    message: Schema.String,
  }
);
export type NestorInvariantError = typeof NestorInvariantErrorSchema.Type;

export const PackageSnapshotSchema = Schema.Struct({
  dl30d: Schema.Int,
  name: Schema.String,
  path: Schema.String,
  registry: RegistryKindSchema,
  version: Schema.String,
});
export type PackageSnapshot = typeof PackageSnapshotSchema.Type;

export const BlueprintCheckIdSchema = Schema.Literals([
  "cargo_toml",
  "heb_release_workflow",
  "moon_workspace",
  "oxfmt_config",
  "oxlint_config",
  "pnpm_workspace",
  "release_workflow",
  "renovate_preset",
  "sha_pinned_actions",
  "skills_and_agents",
]);
export type BlueprintCheckId = typeof BlueprintCheckIdSchema.Type;

export const ComplianceFlagsSchema = Schema.Struct({
  blueprintDrift: Schema.Boolean,
  hebRelease: Schema.Boolean,
  missingChecks: Schema.optionalKey(Schema.Array(BlueprintCheckIdSchema)),
  readme: Schema.Boolean,
  renovate: Schema.Boolean,
  shaPinnedActions: Schema.optionalKey(Schema.Boolean),
  skills: Schema.Boolean,
  skippedChecks: Schema.optionalKey(Schema.Array(BlueprintCheckIdSchema)),
});
export type ComplianceFlags = typeof ComplianceFlagsSchema.Type;

export const RepoPolicyRecordSchema = Schema.Struct({
  blueprint: Schema.NullOr(BlueprintKindSchema),
  docsRepo: Schema.NullOr(Schema.String),
  enabled: Schema.Boolean,
  overrides: Schema.JsonObject,
  readmeTemplate: Schema.NullOr(Schema.String),
  repo: Schema.String,
  tier: MaintenanceTierSchema,
  updatedAt: Schema.String,
});
export type RepoPolicyRecord = typeof RepoPolicyRecordSchema.Type;

export const RepoSnapshotRecordSchema = Schema.Struct({
  compliance: ComplianceFlagsSchema,
  defaultBranch: Schema.String,
  isArchived: Schema.Boolean,
  isMoonrepo: Schema.Boolean,
  latestRelease: Schema.NullOr(Schema.String),
  openIssues: Schema.Int,
  openPrs: Schema.Int,
  packages: Schema.Array(PackageSnapshotSchema),
  repo: Schema.String,
  stars: Schema.Int,
  syncedAt: Schema.String,
});
export type RepoSnapshotRecord = typeof RepoSnapshotRecordSchema.Type;

export const UpstreamSourceSchema = Schema.Struct({
  kind: Schema.Literals(["copybara"]),
  path: Schema.String,
  publishSkill: Schema.optionalKey(Schema.String),
  repo: Schema.String,
});
export type UpstreamSource = typeof UpstreamSourceSchema.Type;

export const RepoInventoryEntrySchema = Schema.Struct({
  blueprint: Schema.NullOr(BlueprintKindSchema),
  docsRepo: Schema.NullOr(Schema.String),
  effectiveTier: DerivedTierSchema,
  enabled: Schema.Boolean,
  readmeTemplate: Schema.NullOr(Schema.String),
  repo: Schema.String,
  snapshot: Schema.NullOr(RepoSnapshotRecordSchema),
  tier: MaintenanceTierSchema,
  upstreamSource: Schema.optionalKey(Schema.NullOr(UpstreamSourceSchema)),
});
export type RepoInventoryEntry = typeof RepoInventoryEntrySchema.Type;

export const InventoryListInputSchema = Schema.Struct({
  enabledOnly: Schema.optionalKey(Schema.Boolean),
  tier: Schema.optionalKey(DerivedTierSchema),
});
export type InventoryListInput = typeof InventoryListInputSchema.Type;

export const InventoryListOutputSchema = Schema.Struct({
  items: Schema.Array(RepoInventoryEntrySchema),
});
export type InventoryListOutput = typeof InventoryListOutputSchema.Type;

export const InventorySyncInputSchema = Schema.Struct({
  repo: Schema.optionalKey(Schema.String),
});
export type InventorySyncInput = typeof InventorySyncInputSchema.Type;

export const InventorySyncOutputSchema = Schema.Struct({
  skippedArchived: Schema.Int,
  syncedRepos: Schema.Int,
});
export type InventorySyncOutput = typeof InventorySyncOutputSchema.Type;

export const PolicySetInputSchema = Schema.Struct({
  blueprint: Schema.optionalKey(Schema.NullOr(BlueprintKindSchema)),
  docsRepo: Schema.optionalKey(Schema.NullOr(Schema.String)),
  enabled: Schema.optionalKey(Schema.Boolean),
  overrides: Schema.optionalKey(Schema.JsonObject),
  readmeTemplate: Schema.optionalKey(Schema.NullOr(Schema.String)),
  repo: Schema.String,
  tier: MaintenanceTierSchema,
});
export type PolicySetInput = typeof PolicySetInputSchema.Type;

export const PolicySetOutputSchema = Schema.Struct({
  policy: RepoPolicyRecordSchema,
});
export type PolicySetOutput = typeof PolicySetOutputSchema.Type;

export const MetricPointSchema = Schema.Struct({
  clones1d: Schema.Int,
  date: Schema.String,
  downloads1d: Schema.Int,
  downloads30d: Schema.Int,
  openIssues: Schema.Int,
  openPrs: Schema.Int,
  stars: Schema.Int,
  views1d: Schema.Int,
});
export type MetricPoint = typeof MetricPointSchema.Type;

export const RepoMetricsSummarySchema = Schema.Struct({
  downloads30d: Schema.Int,
  effectiveTier: DerivedTierSchema,
  openIssues: Schema.Int,
  openPrs: Schema.Int,
  packages: Schema.Array(PackageSnapshotSchema),
  repo: Schema.String,
  series: Schema.optionalKey(Schema.Array(MetricPointSchema)),
  stars: Schema.Int,
});
export type RepoMetricsSummary = typeof RepoMetricsSummarySchema.Type;

export const MetricsOverviewInputSchema = Schema.Struct({
  days: Schema.optionalKey(Schema.Int),
  repo: Schema.optionalKey(Schema.String),
});
export type MetricsOverviewInput = typeof MetricsOverviewInputSchema.Type;

export const MetricsOverviewOutputSchema = Schema.Struct({
  repos: Schema.Array(RepoMetricsSummarySchema),
  series: Schema.Array(MetricPointSchema),
  totals: Schema.Struct({
    activeRepos: Schema.Int,
    automergedCount: Schema.Int,
    downloads30d: Schema.Int,
    openIssues: Schema.Int,
    stars: Schema.Int,
  }),
});
export type MetricsOverviewOutput = typeof MetricsOverviewOutputSchema.Type;

export const MetricsCollectInputSchema = Schema.Struct({
  repo: Schema.optionalKey(Schema.String),
  snapshotDate: Schema.optionalKey(Schema.String),
});
export type MetricsCollectInput = typeof MetricsCollectInputSchema.Type;

export const PartialCollectorFailureSchema = Schema.Struct({
  collector: Schema.String,
  message: Schema.String,
  repo: Schema.String,
});
export type PartialCollectorFailure = typeof PartialCollectorFailureSchema.Type;

export const MetricsCollectOutputSchema = Schema.Struct({
  collectedRepos: Schema.Int,
  partialFailures: Schema.optionalKey(
    Schema.Array(PartialCollectorFailureSchema)
  ),
  snapshotDate: Schema.String,
});
export type MetricsCollectOutput = typeof MetricsCollectOutputSchema.Type;

export const ComplianceAuditEntrySchema = Schema.Struct({
  blueprint: Schema.NullOr(BlueprintKindSchema),
  compliance: ComplianceFlagsSchema,
  effectiveTier: DerivedTierSchema,
  isMoonrepo: Schema.Boolean,
  missingChecks: Schema.optionalKey(Schema.Array(BlueprintCheckIdSchema)),
  repo: Schema.String,
  skippedChecks: Schema.optionalKey(Schema.Array(BlueprintCheckIdSchema)),
  templateRepo: Schema.NullOr(Schema.String),
});
export type ComplianceAuditEntry = typeof ComplianceAuditEntrySchema.Type;

export const ComplianceAuditInputSchema = Schema.Struct({
  onlyNonCompliant: Schema.optionalKey(Schema.Boolean),
  repo: Schema.optionalKey(Schema.String),
});
export type ComplianceAuditInput = typeof ComplianceAuditInputSchema.Type;

export const ComplianceAuditOutputSchema = Schema.Struct({
  items: Schema.Array(ComplianceAuditEntrySchema),
});
export type ComplianceAuditOutput = typeof ComplianceAuditOutputSchema.Type;

export const SweepRunInputSchema = Schema.Struct({
  skillsOnly: Schema.optionalKey(Schema.Boolean),
  dryRun: Schema.optionalKey(Schema.Boolean),
  repo: Schema.optionalKey(Schema.String),
});
export type SweepRunInput = typeof SweepRunInputSchema.Type;

export const SweepRunOutputSchema = Schema.Struct({
  automerged: Schema.Int,
  expiredFailed: Schema.Int,
  expiredRequeued: Schema.Int,
  jobsEnqueued: Schema.Int,
  needsReview: Schema.Int,
  releasesVerified: Schema.Int,
  shadowLogged: Schema.Int,
  sweptRepos: Schema.Int,
});
export type SweepRunOutput = typeof SweepRunOutputSchema.Type;

export const ModelCandidateSchema = Schema.Struct({
  family: Schema.String,
  model: Schema.String,
  options: Schema.JsonObject,
  provider: Schema.String,
});
export type ModelCandidate = typeof ModelCandidateSchema.Type;

export const IssueAuthorTrustSchema = Schema.Literals(["owner", "external"]);
export type IssueAuthorTrust = typeof IssueAuthorTrustSchema.Type;

export const IssueExecutionProfileSchema = Schema.Literals([
  "unrestricted",
  "restricted_untrusted",
]);
export type IssueExecutionProfile = typeof IssueExecutionProfileSchema.Type;

export const IssueGateStatusSchema = Schema.Literals([
  "trusted_owner",
  "awaiting_owner_approval",
  "owner_approved",
]);
export type IssueGateStatus = typeof IssueGateStatusSchema.Type;

export const IssueTrustContextSchema = Schema.Struct({
  approvalNote: Schema.optionalKey(Schema.NullOr(Schema.String)),
  approvedAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
  authorAssociation: Schema.NullOr(Schema.String),
  authorLogin: Schema.NullOr(Schema.String),
  authorTrust: IssueAuthorTrustSchema,
  executionProfile: IssueExecutionProfileSchema,
  gateStatus: IssueGateStatusSchema,
  ownerApproved: Schema.Boolean,
});
export type IssueTrustContext = typeof IssueTrustContextSchema.Type;

export const RenovateBatchItemSchema = Schema.Struct({
  checksState: Schema.NullOr(Schema.String),
  headRefName: Schema.String,
  headRefOid: Schema.String,
  isMajor: Schema.Boolean,
  mergeable: Schema.String,
  number: Schema.Int,
  reason: Schema.String,
  title: Schema.String,
});
export type RenovateBatchItem = typeof RenovateBatchItemSchema.Type;

export const RenovateBatchContextSchema = Schema.Struct({
  fingerprint: Schema.String,
  prs: Schema.Array(RenovateBatchItemSchema),
});
export type RenovateBatchContext = typeof RenovateBatchContextSchema.Type;

export const ClaimedJobSchema = Schema.Struct({
  assignedModel: Schema.NullOr(ModelCandidateSchema),
  attempts: Schema.Int,
  claimToken: Schema.String,
  claimedUntil: Schema.String,
  clientRequestId: Schema.String,
  headSha: Schema.NullOr(Schema.String),
  id: Schema.String,
  idempotencyKey: Schema.String,
  implFamily: Schema.NullOr(Schema.String),
  issueTrust: Schema.optionalKey(IssueTrustContextSchema),
  kind: JobKindSchema,
  refNumber: Schema.NullOr(Schema.Int),
  renovateBatch: Schema.optionalKey(RenovateBatchContextSchema),
  repo: Schema.String,
  reviewFamily: Schema.NullOr(Schema.String),
  reviewModel: Schema.NullOr(ModelCandidateSchema),
  round: Schema.Int,
  summary: Schema.NullOr(Schema.String),
});
export type ClaimedJob = typeof ClaimedJobSchema.Type;

export const JobsClaimInputSchema = Schema.Struct({
  jobId: Schema.optionalKey(Schema.String),
  exhaustedProviders: Schema.optionalKey(Schema.Array(Schema.String)),
  orchestrator: Schema.String,
  repo: Schema.optionalKey(Schema.String),
});
export type JobsClaimInput = typeof JobsClaimInputSchema.Type;

export const JobsClaimOutputSchema = Schema.Struct({
  job: Schema.NullOr(ClaimedJobSchema),
});
export type JobsClaimOutput = typeof JobsClaimOutputSchema.Type;

export const JobsReportInputSchema = Schema.Struct({
  claimToken: Schema.String,
  classifierJson: Schema.optionalKey(Schema.JsonObject),
  exhaustedProvider: Schema.optionalKey(Schema.String),
  headSha: Schema.optionalKey(Schema.String),
  id: Schema.String,
  orchestratorRef: Schema.optionalKey(Schema.String),
  outcome: JobOutcomeSchema,
  refNumber: Schema.optionalKey(Schema.Int),
  reviewFamily: Schema.optionalKey(Schema.String),
  reviewModel: Schema.optionalKey(Schema.String),
  shadowDecision: Schema.optionalKey(Schema.String),
  summary: Schema.optionalKey(Schema.String),
});
export type JobsReportInput = typeof JobsReportInputSchema.Type;

export const JobsReportOutputSchema = Schema.Struct({
  id: Schema.String,
  nextJobId: Schema.NullOr(Schema.String),
  round: Schema.Int,
  status: JobStatusSchema,
});
export type JobsReportOutput = typeof JobsReportOutputSchema.Type;

export const JobsApproveInputSchema = Schema.Struct({
  executionProfile: Schema.optionalKey(IssueExecutionProfileSchema),
  id: Schema.String,
  note: Schema.optionalKey(Schema.String),
});
export type JobsApproveInput = typeof JobsApproveInputSchema.Type;

export const JobsApproveOutputSchema = Schema.Struct({
  approvedAt: Schema.String,
  executionProfile: IssueExecutionProfileSchema,
  id: Schema.String,
  status: JobStatusSchema,
});
export type JobsApproveOutput = typeof JobsApproveOutputSchema.Type;

export const DigestItemSchema = Schema.Struct({
  batchRefs: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ number: Schema.Int, headRefOid: Schema.String })
    )
  ),
  headSha: Schema.NullOr(Schema.String),
  id: Schema.String,
  implModel: Schema.NullOr(Schema.String),
  kind: JobKindSchema,
  orchestratorRef: Schema.NullOr(Schema.String),
  refNumber: Schema.NullOr(Schema.Int),
  repo: Schema.String,
  reviewModel: Schema.NullOr(Schema.String),
  shadowDecision: Schema.NullOr(Schema.String),
  status: JobStatusSchema,
  summary: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});
export type DigestItem = typeof DigestItemSchema.Type;

export const ProjectDigestGroupSchema = Schema.Struct({
  pending: Schema.optionalKey(Schema.Array(DigestItemSchema)),
  blocked: Schema.Array(DigestItemSchema),
  repo: Schema.String,
  shipped: Schema.Array(DigestItemSchema),
  worthReview: Schema.Array(DigestItemSchema),
});
export type ProjectDigestGroup = typeof ProjectDigestGroupSchema.Type;

export const DigestGetInputSchema = Schema.Struct({
  includePending: Schema.optionalKey(Schema.Boolean),
  includeSeen: Schema.optionalKey(Schema.Boolean),
  repo: Schema.optionalKey(Schema.String),
});
export type DigestGetInput = typeof DigestGetInputSchema.Type;

export const DigestGetOutputSchema = Schema.Struct({
  projects: Schema.Array(ProjectDigestGroupSchema),
  totalItems: Schema.Int,
});
export type DigestGetOutput = typeof DigestGetOutputSchema.Type;

export const DigestAckInputSchema = Schema.Struct({
  ids: Schema.optionalKey(Schema.Array(Schema.String)),
  repo: Schema.optionalKey(Schema.String),
});
export type DigestAckInput = typeof DigestAckInputSchema.Type;

export const DigestAckOutputSchema = Schema.Struct({
  acknowledged: Schema.Int,
});
export type DigestAckOutput = typeof DigestAckOutputSchema.Type;

export const RuntimeConfigEntrySchema = Schema.Struct({
  key: RuntimeConfigKeySchema,
  updatedAt: Schema.String,
  value: Schema.JsonObject,
});
export type RuntimeConfigEntry = typeof RuntimeConfigEntrySchema.Type;

export const ConfigGetInputSchema = Schema.Struct({
  key: Schema.optionalKey(RuntimeConfigKeySchema),
});
export type ConfigGetInput = typeof ConfigGetInputSchema.Type;

export const ConfigGetOutputSchema = Schema.Struct({
  entries: Schema.Array(RuntimeConfigEntrySchema),
});
export type ConfigGetOutput = typeof ConfigGetOutputSchema.Type;

export const ConfigSetInputSchema = Schema.Struct({
  key: RuntimeConfigKeySchema,
  value: Schema.JsonObject,
});
export type ConfigSetInput = typeof ConfigSetInputSchema.Type;

export const ConfigSetOutputSchema = Schema.Struct({
  key: RuntimeConfigKeySchema,
  updatedAt: Schema.String,
  value: Schema.JsonObject,
});
export type ConfigSetOutput = typeof ConfigSetOutputSchema.Type;

export const MetricSnapshotRecordSchema = Schema.Struct({
  breakdown: Schema.JsonObject,
  clones1d: Schema.Int,
  downloads1d: Schema.Int,
  downloads30d: Schema.Int,
  openIssues: Schema.Int,
  openPrs: Schema.Int,
  repo: Schema.String,
  snapshotDate: Schema.String,
  stars: Schema.Int,
  views1d: Schema.Int,
});
export type MetricSnapshotRecord = typeof MetricSnapshotRecordSchema.Type;

export const AgentLedgerRecordSchema = Schema.Struct({
  attempts: Schema.Int,
  claimToken: Schema.NullOr(Schema.String),
  claimedUntil: Schema.NullOr(Schema.String),
  classifierJson: Schema.NullOr(Schema.JsonObject),
  createdAt: Schema.String,
  digestSeenAt: Schema.NullOr(Schema.String),
  headSha: Schema.NullOr(Schema.String),
  id: Schema.String,
  idempotencyKey: Schema.String,
  implFamily: Schema.NullOr(Schema.String),
  implModel: Schema.NullOr(Schema.String),
  kind: JobKindSchema,
  orchestrator: Schema.NullOr(Schema.String),
  orchestratorRef: Schema.NullOr(Schema.String),
  refNumber: Schema.NullOr(Schema.Int),
  repo: Schema.String,
  reviewFamily: Schema.NullOr(Schema.String),
  reviewModel: Schema.NullOr(Schema.String),
  round: Schema.Int,
  shadowDecision: Schema.NullOr(Schema.String),
  status: JobStatusSchema,
  summary: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});
export type AgentLedgerRecord = typeof AgentLedgerRecordSchema.Type;

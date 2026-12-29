import { Capability } from "@acid-cat/core-effect";

import {
  ComplianceAuditInputSchema,
  ComplianceAuditOutputSchema,
  ConfigGetInputSchema,
  ConfigGetOutputSchema,
  ConfigSetInputSchema,
  ConfigSetOutputSchema,
  DigestAckInputSchema,
  DigestAckOutputSchema,
  DigestGetInputSchema,
  DigestGetOutputSchema,
  InventoryListInputSchema,
  InventoryListOutputSchema,
  InventorySyncInputSchema,
  InventorySyncOutputSchema,
  JobsApproveInputSchema,
  JobsApproveOutputSchema,
  JobsClaimInputSchema,
  JobsClaimOutputSchema,
  JobsReportInputSchema,
  JobsReportOutputSchema,
  MetricsCollectInputSchema,
  MetricsCollectOutputSchema,
  MetricsOverviewInputSchema,
  MetricsOverviewOutputSchema,
  NestorInvariantErrorSchema,
  NestorNotFoundErrorSchema,
  NestorStorageErrorSchema,
  NestorUpstreamErrorSchema,
  NestorValidationErrorSchema,
  PolicySetInputSchema,
  PolicySetOutputSchema,
  SweepRunInputSchema,
  SweepRunOutputSchema,
} from "./contracts.ts";
import { NestorControlPlane } from "./service.ts";

const READ_AUDIENCE = ["mcp", "cli", "web", "rpc"] as const;
const ADMIN_WRITE_AUDIENCE = ["mcp", "cli"] as const;
const DIGEST_ACK_AUDIENCE = ["mcp", "cli", "web", "rpc"] as const;

export const inventoryListCapability = Capability.make({
  audience: READ_AUDIENCE,
  description:
    "List managed repositories, maintenance policies, and cached snapshot metadata.",
  failures: [NestorStorageErrorSchema],
  id: "nestor.inventory.list",
  input: InventoryListInputSchema,
  output: InventoryListOutputSchema,
  readOnly: true,
  run: (input) =>
    NestorControlPlane.use((service) => service.inventoryList(input)),
});

export const inventorySyncCapability = Capability.make({
  audience: ADMIN_WRITE_AUDIENCE,
  description:
    "Refresh repository snapshots and compliance flags from GitHub via the configured GitHub App.",
  destructive: false,
  failures: [
    NestorStorageErrorSchema,
    NestorUpstreamErrorSchema,
    NestorValidationErrorSchema,
  ],
  id: "nestor.inventory.sync",
  idempotent: true,
  input: InventorySyncInputSchema,
  output: InventorySyncOutputSchema,
  readOnly: false,
  run: (input) =>
    NestorControlPlane.use((service) => service.inventorySync(input)),
});

export const policySetCapability = Capability.make({
  audience: ADMIN_WRITE_AUDIENCE,
  description:
    "Create or update a repository maintenance policy tier, pilot flag, or blueprint.",
  destructive: false,
  failures: [NestorStorageErrorSchema, NestorValidationErrorSchema],
  id: "nestor.policy.set",
  idempotent: true,
  input: PolicySetInputSchema,
  output: PolicySetOutputSchema,
  readOnly: false,
  run: (input) => NestorControlPlane.use((service) => service.policySet(input)),
});

export const metricsOverviewCapability = Capability.make({
  audience: READ_AUDIENCE,
  description:
    "Read cached portfolio download totals, stars, and open-issue burndown series.",
  failures: [NestorStorageErrorSchema],
  id: "nestor.metrics.overview",
  input: MetricsOverviewInputSchema,
  output: MetricsOverviewOutputSchema,
  readOnly: true,
  run: (input) =>
    NestorControlPlane.use((service) => service.metricsOverview(input)),
});

export const metricsCollectCapability = Capability.make({
  audience: ADMIN_WRITE_AUDIENCE,
  description:
    "Collect daily and 30-day package download metrics into historical snapshots.",
  destructive: false,
  failures: [
    NestorStorageErrorSchema,
    NestorUpstreamErrorSchema,
    NestorValidationErrorSchema,
  ],
  id: "nestor.metrics.collect",
  idempotent: true,
  input: MetricsCollectInputSchema,
  output: MetricsCollectOutputSchema,
  readOnly: false,
  run: (input) =>
    NestorControlPlane.use((service) => service.metricsCollect(input)),
});

export const complianceAuditCapability = Capability.make({
  audience: READ_AUDIENCE,
  description:
    "Inspect Renovate, release setup, skills, README, and blueprint compliance across repositories.",
  failures: [NestorStorageErrorSchema],
  id: "nestor.compliance.audit",
  input: ComplianceAuditInputSchema,
  output: ComplianceAuditOutputSchema,
  readOnly: true,
  run: (input) =>
    NestorControlPlane.use((service) => service.complianceAudit(input)),
});

export const sweepRunCapability = Capability.make({
  audience: ADMIN_WRITE_AUDIENCE,
  description:
    "Run a maintenance sweep: recover expired leases, sync enabled repos, score PRs, verify releases, and queue jobs.",
  destructive: false,
  failures: [
    NestorStorageErrorSchema,
    NestorUpstreamErrorSchema,
    NestorInvariantErrorSchema,
  ],
  id: "nestor.sweep.run",
  input: SweepRunInputSchema,
  output: SweepRunOutputSchema,
  readOnly: false,
  run: (input) => NestorControlPlane.use((service) => service.sweepRun(input)),
});

export const jobsApproveCapability = Capability.make({
  audience: ADMIN_WRITE_AUDIENCE,
  description:
    "Approve an untrusted external-author issue for restricted laptop execution.",
  destructive: false,
  failures: [
    NestorStorageErrorSchema,
    NestorNotFoundErrorSchema,
    NestorValidationErrorSchema,
    NestorInvariantErrorSchema,
  ],
  id: "nestor.jobs.approve",
  input: JobsApproveInputSchema,
  output: JobsApproveOutputSchema,
  readOnly: false,
  run: (input) =>
    NestorControlPlane.use((service) => service.jobsApprove(input)),
});

export const jobsClaimCapability = Capability.make({
  audience: ADMIN_WRITE_AUDIENCE,
  description:
    "Atomically claim the next queued job with a lease token and Worker-assigned model selection.",
  destructive: false,
  failures: [
    NestorStorageErrorSchema,
    NestorInvariantErrorSchema,
    NestorValidationErrorSchema,
  ],
  id: "nestor.jobs.claim",
  input: JobsClaimInputSchema,
  output: JobsClaimOutputSchema,
  readOnly: false,
  run: (input) => NestorControlPlane.use((service) => service.jobsClaim(input)),
});

export const jobsReportCapability = Capability.make({
  audience: ADMIN_WRITE_AUDIENCE,
  description:
    "Report execution progress, pull request status, quota fallback, or completion for a claimed job.",
  destructive: false,
  failures: [
    NestorStorageErrorSchema,
    NestorNotFoundErrorSchema,
    NestorValidationErrorSchema,
    NestorInvariantErrorSchema,
  ],
  id: "nestor.jobs.report",
  input: JobsReportInputSchema,
  output: JobsReportOutputSchema,
  readOnly: false,
  run: (input) =>
    NestorControlPlane.use((service) => service.jobsReport(input)),
});

export const digestGetCapability = Capability.make({
  audience: READ_AUDIENCE,
  description:
    "Read the per-project digest with shipped, worth review, blocked and optionally pending jobs (includePending).",
  failures: [NestorStorageErrorSchema],
  id: "nestor.digest.get",
  input: DigestGetInputSchema,
  output: DigestGetOutputSchema,
  readOnly: true,
  run: (input) => NestorControlPlane.use((service) => service.digestGet(input)),
});

export const digestAckCapability = Capability.make({
  audience: DIGEST_ACK_AUDIENCE,
  description: "Mark per-project digest items as acknowledged.",
  destructive: false,
  failures: [NestorStorageErrorSchema],
  id: "nestor.digest.ack",
  idempotent: true,
  input: DigestAckInputSchema,
  output: DigestAckOutputSchema,
  readOnly: false,
  run: (input) => NestorControlPlane.use((service) => service.digestAck(input)),
});

export const configGetCapability = Capability.make({
  audience: READ_AUDIENCE,
  description:
    "Read runtime configuration values for schedules, models, classifier, automerge, and conventions.",
  failures: [NestorStorageErrorSchema],
  id: "nestor.config.get",
  input: ConfigGetInputSchema,
  output: ConfigGetOutputSchema,
  readOnly: true,
  run: (input) => NestorControlPlane.use((service) => service.configGet(input)),
});

export const configSetCapability = Capability.make({
  audience: ADMIN_WRITE_AUDIENCE,
  description: "Update runtime configuration without redeploying the Worker.",
  destructive: false,
  failures: [NestorStorageErrorSchema, NestorValidationErrorSchema],
  id: "nestor.config.set",
  idempotent: true,
  input: ConfigSetInputSchema,
  output: ConfigSetOutputSchema,
  readOnly: false,
  run: (input) => NestorControlPlane.use((service) => service.configSet(input)),
});

export const nestorCapabilities = [
  inventoryListCapability,
  inventorySyncCapability,
  policySetCapability,
  metricsOverviewCapability,
  metricsCollectCapability,
  complianceAuditCapability,
  sweepRunCapability,
  jobsApproveCapability,
  jobsClaimCapability,
  jobsReportCapability,
  digestGetCapability,
  digestAckCapability,
  configGetCapability,
  configSetCapability,
] as const;

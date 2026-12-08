import { Context, Effect, Layer } from "effect";

import type {
  ComplianceAuditInput,
  ComplianceAuditOutput,
  ConfigGetInput,
  ConfigGetOutput,
  ConfigSetInput,
  ConfigSetOutput,
  DigestAckInput,
  DigestAckOutput,
  DigestGetInput,
  DigestGetOutput,
  InventoryListInput,
  InventoryListOutput,
  InventorySyncInput,
  InventorySyncOutput,
  JobsApproveInput,
  JobsApproveOutput,
  JobsClaimInput,
  JobsClaimOutput,
  JobsReportInput,
  JobsReportOutput,
  MetricsCollectInput,
  MetricsCollectOutput,
  MetricsOverviewInput,
  MetricsOverviewOutput,
  NestorInvariantError,
  NestorNotFoundError,
  NestorStorageError,
  NestorUpstreamError,
  NestorValidationError,
  PolicySetInput,
  PolicySetOutput,
  SweepRunInput,
  SweepRunOutput,
} from "./contracts.ts";
import { NestorStorageErrorSchema } from "./contracts.ts";

export type NestorError =
  | NestorStorageError
  | NestorValidationError
  | NestorNotFoundError
  | NestorUpstreamError
  | NestorInvariantError;

/** The Nestor control-plane operations exposed across AcidCat targets. */
export class NestorControlPlane extends Context.Service<
  NestorControlPlane,
  {
    readonly inventoryList: (
      input: InventoryListInput
    ) => Effect.Effect<InventoryListOutput, NestorStorageError>;
    readonly inventorySync: (
      input: InventorySyncInput
    ) => Effect.Effect<
      InventorySyncOutput,
      NestorStorageError | NestorUpstreamError | NestorValidationError
    >;
    readonly policySet: (
      input: PolicySetInput
    ) => Effect.Effect<
      PolicySetOutput,
      NestorStorageError | NestorValidationError
    >;
    readonly metricsOverview: (
      input: MetricsOverviewInput
    ) => Effect.Effect<MetricsOverviewOutput, NestorStorageError>;
    readonly metricsCollect: (
      input: MetricsCollectInput
    ) => Effect.Effect<
      MetricsCollectOutput,
      NestorStorageError | NestorUpstreamError | NestorValidationError
    >;
    readonly complianceAudit: (
      input: ComplianceAuditInput
    ) => Effect.Effect<ComplianceAuditOutput, NestorStorageError>;
    readonly sweepRun: (
      input: SweepRunInput
    ) => Effect.Effect<
      SweepRunOutput,
      NestorStorageError | NestorUpstreamError | NestorInvariantError
    >;
    readonly jobsApprove: (
      input: JobsApproveInput
    ) => Effect.Effect<
      JobsApproveOutput,
      | NestorStorageError
      | NestorNotFoundError
      | NestorValidationError
      | NestorInvariantError
    >;
    readonly jobsClaim: (
      input: JobsClaimInput
    ) => Effect.Effect<
      JobsClaimOutput,
      NestorStorageError | NestorInvariantError | NestorValidationError
    >;
    readonly jobsReport: (
      input: JobsReportInput
    ) => Effect.Effect<
      JobsReportOutput,
      | NestorStorageError
      | NestorNotFoundError
      | NestorValidationError
      | NestorInvariantError
    >;
    readonly digestGet: (
      input: DigestGetInput
    ) => Effect.Effect<DigestGetOutput, NestorStorageError>;
    readonly digestAck: (
      input: DigestAckInput
    ) => Effect.Effect<DigestAckOutput, NestorStorageError>;
    readonly configGet: (
      input: ConfigGetInput
    ) => Effect.Effect<ConfigGetOutput, NestorStorageError>;
    readonly configSet: (
      input: ConfigSetInput
    ) => Effect.Effect<
      ConfigSetOutput,
      NestorStorageError | NestorValidationError
    >;
  }
>()("@nestor/nestor/NestorControlPlane") {}

function notConfigured(
  method: string
): Effect.Effect<never, NestorStorageError> {
  return Effect.fail(
    NestorStorageErrorSchema.make({
      reason: `NestorControlPlane.${method} requires a configured storage layer.`,
    })
  );
}

/** Placeholder layer used before storage and network adapters are attached. */
export const unconfiguredControlPlaneLayer: Layer.Layer<NestorControlPlane> =
  Layer.succeed(
    NestorControlPlane,
    NestorControlPlane.of({
      complianceAudit: () => Effect.succeed({ items: [] }),
      configGet: () => Effect.succeed({ entries: [] }),
      configSet: () => notConfigured("configSet"),
      digestAck: () => notConfigured("digestAck"),
      digestGet: () => Effect.succeed({ projects: [], totalItems: 0 }),
      inventoryList: () => Effect.succeed({ items: [] }),
      inventorySync: () => notConfigured("inventorySync"),
      jobsApprove: () => notConfigured("jobsApprove"),
      jobsClaim: () => notConfigured("jobsClaim"),
      jobsReport: () => notConfigured("jobsReport"),
      metricsCollect: () => notConfigured("metricsCollect"),
      metricsOverview: () =>
        Effect.succeed({
          repos: [],
          series: [],
          totals: {
            activeRepos: 0,
            automergedCount: 0,
            downloads30d: 0,
            openIssues: 0,
            stars: 0,
          },
        }),
      policySet: () => notConfigured("policySet"),
      sweepRun: () => notConfigured("sweepRun"),
    })
  );

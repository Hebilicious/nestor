import type { AcidCatServices } from "@nestor/acidcat";
import { unconfiguredControlPlaneLayer } from "@nestor/acidcat/nestor";

import {
  nestorControlPlaneMcpLayer,
  remoteMcpConfigFromEnv,
} from "./mcp-client.ts";

export {
  isAllowedMcpEndpoint,
  mcpEndpointUrl,
  nestorControlPlaneMcpLayer,
  remoteMcpConfigFromEnv,
} from "./mcp-client.ts";
export type { RemoteMcpClientOptions, RemoteMcpConfig } from "./mcp-client.ts";
export {
  LaptopOrchestratorPort,
  OrchestratorAdapterErrorSchema,
  QuotaLimitErrorSchema,
  runPullCycle,
} from "./orchestrator-adapter.ts";
export type {
  ExistingOrchestratorRef,
  ExistingPullRequestRef,
  OrchestratorAdapterError,
  PullCycleOptions,
  PullCycleResult,
  QuotaLimitError,
  ThreadExecutionOutcome,
  ThreadLaunchResult,
  WorktreeLaunchRequest,
} from "./orchestrator-adapter.ts";

export function nodeServices(): AcidCatServices {
  const remoteConfig = remoteMcpConfigFromEnv(process.env);
  if (remoteConfig !== null) {
    return nestorControlPlaneMcpLayer(remoteConfig);
  }
  return unconfiguredControlPlaneLayer;
}

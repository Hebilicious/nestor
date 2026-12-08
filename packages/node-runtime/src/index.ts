import type { AcidCatServices } from "@nestor/acidcat";
import { unconfiguredControlPlaneLayer } from "@nestor/acidcat/nestor";

import {
  nestorControlPlaneMcpLayer,
  remoteMcpConfigFromEnv,
} from "./mcp-client.ts";

export {
  CommandExecutionErrorSchema,
  CommandRunner,
  nodeCommandRunnerLayer,
} from "./command-runner.ts";
export type {
  CommandExecutionError,
  CommandOutput,
  CommandRunRequest,
} from "./command-runner.ts";
export {
  PullRequestInspector,
  githubCliPullRequestInspectorLayer,
  laptopOrchestratorFromHarnessLayer,
} from "./github-cli-inspector.ts";
export {
  OrchestratorHarness,
  buildCorrelationTag,
  buildSessionBranchName,
  buildSessionTitle,
  resolveLocalRepoPath,
} from "./harness.ts";
export type {
  HarnessComposerOptions,
  HarnessSessionLaunchRequest,
} from "./harness.ts";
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
export { t3CliConfigFromEnv, t3CliHarnessLayer } from "./t3-cli-adapter.ts";
export type { T3CliAdapterConfig } from "./t3-cli-adapter.ts";

export function nodeServices(): AcidCatServices {
  const remoteConfig = remoteMcpConfigFromEnv(process.env);
  if (remoteConfig !== null) {
    return nestorControlPlaneMcpLayer(remoteConfig);
  }
  return unconfiguredControlPlaneLayer;
}

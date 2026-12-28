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
  createGithubCliPullRequestInspectorLayer,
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
export {
  DEFAULT_BASE_BACKOFF_MS,
  DEFAULT_DAEMON_POLL_INTERVAL_MS,
  DEFAULT_DRAIN_DELAY_MS,
  DEFAULT_MAX_BACKOFF_MS,
  MIN_REMOTE_POLL_INTERVAL_MS,
  parseDurationMs,
  resolvePollIntervalMs,
  runPullDaemon,
} from "./pull-daemon.ts";
export type {
  PullDaemonErrorEvent,
  PullDaemonOptions,
  PullDaemonResult,
  PullDaemonTelemetryEvent,
  PullDaemonTickEvent,
} from "./pull-daemon.ts";
export {
  decodePullDaemonState,
  pullDaemonMachine,
} from "./pull-daemon.machine.ts";
export type {
  PullCycleAction,
  PullDaemonContext,
  PullDaemonEvent,
  PullDaemonState,
} from "./pull-daemon.machine.ts";
export { t3CliConfigFromEnv, t3CliHarnessLayer } from "./t3-cli-adapter.ts";
export type { T3CliAdapterConfig } from "./t3-cli-adapter.ts";
export type {
  T3CliCommandOptions,
  T3McpClientConfig,
} from "./t3-mcp-client.ts";

export function nodeServices(): AcidCatServices {
  const remoteConfig = remoteMcpConfigFromEnv(process.env);
  if (remoteConfig !== null) {
    return nestorControlPlaneMcpLayer(remoteConfig);
  }
  return unconfiguredControlPlaneLayer;
}
export { readBriefing, readDecisions } from "./briefing.ts";
export { deliverBriefing } from "./t3-mcp-client.ts";
export { acceptsWork } from "./project-policy.ts";

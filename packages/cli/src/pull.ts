import { homedir } from "node:os";
import path from "node:path";

import { NodeRuntime } from "@effect/platform-node";
import type { NestorError } from "@nestor/acidcat/nestor";
import {
  OrchestratorAdapterErrorSchema,
  githubCliPullRequestInspectorLayer,
  laptopOrchestratorFromHarnessLayer,
  nestorControlPlaneMcpLayer,
  nodeCommandRunnerLayer,
  remoteMcpConfigFromEnv,
  runPullCycle,
  t3CliConfigFromEnv,
  t3CliHarnessLayer,
} from "@nestor/node-runtime";
import type {
  CommandRunner,
  OrchestratorAdapterError,
  OrchestratorHarness,
} from "@nestor/node-runtime";
import { Console, Effect, Layer, Predicate } from "effect";

interface PullCliOptions {
  readonly orchestrator: string | undefined;
  readonly repo: string | undefined;
}

function readOptionalEnv(
  env: Readonly<Record<string, string | undefined>>,
  key: string
): string | undefined {
  const value = env[key];
  return Predicate.isString(value) && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function parsePullCliArgs(argv: readonly string[]): PullCliOptions {
  let repo: string | undefined;
  let orchestrator: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) {
      continue;
    }
    if (arg === "--repo" && argv[index + 1] !== undefined) {
      repo = argv[index + 1];
      index += 1;
    } else if (arg.startsWith("--repo=")) {
      repo = arg.slice("--repo=".length);
    } else if (
      (arg === "--harness" || arg === "--orchestrator") &&
      argv[index + 1] !== undefined
    ) {
      orchestrator = argv[index + 1];
      index += 1;
    } else if (arg.startsWith("--harness=")) {
      orchestrator = arg.slice("--harness=".length);
    } else if (arg.startsWith("--orchestrator=")) {
      orchestrator = arg.slice("--orchestrator=".length);
    }
  }
  return { orchestrator, repo };
}

const cliOptions = parsePullCliArgs(process.argv.slice(2));
const remoteConfig = remoteMcpConfigFromEnv(process.env);
const t3Config = t3CliConfigFromEnv(process.env);
const orchestratorName =
  cliOptions.orchestrator ??
  readOptionalEnv(process.env, "NESTOR_ORCHESTRATOR") ??
  "t3";
const reposRoot =
  readOptionalEnv(process.env, "NESTOR_REPOS_ROOT") ??
  path.join(homedir(), "GitHub");

const harnessRegistry = new Map<
  string,
  Layer.Layer<OrchestratorHarness, never, CommandRunner>
>([["t3", t3CliHarnessLayer(t3Config)]]);

function createPullProgram(): Effect.Effect<
  void,
  OrchestratorAdapterError | NestorError
> {
  if (remoteConfig === null) {
    return Effect.fail(
      OrchestratorAdapterErrorSchema.make({
        message:
          "Missing valid HTTPS NESTOR_URL (or loopback http://localhost) and NESTOR_BEARER_TOKEN in environment.",
      })
    );
  }
  const harnessLayer = harnessRegistry.get(orchestratorName);
  if (harnessLayer === undefined) {
    const supported = [...harnessRegistry.keys()].join(", ");
    return Effect.fail(
      OrchestratorAdapterErrorSchema.make({
        message: `Unsupported orchestrator harness "${orchestratorName}". Supported harnesses: ${supported}.`,
      })
    );
  }

  const mcpLayer = nestorControlPlaneMcpLayer(remoteConfig);
  const adapterLayer = laptopOrchestratorFromHarnessLayer({
    defaultBaseBranch: "main",
    reposRoot,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(harnessLayer, githubCliPullRequestInspectorLayer)
    ),
    Layer.provide(nodeCommandRunnerLayer)
  );
  const runtimeLayer = Layer.mergeAll(mcpLayer, adapterLayer);

  return runPullCycle(
    cliOptions.repo === undefined
      ? { orchestratorName }
      : { orchestratorName, repo: cliOptions.repo }
  ).pipe(
    Effect.tap((result) => Console.log(JSON.stringify(result))),
    Effect.provide(runtimeLayer),
    Effect.asVoid
  );
}

NodeRuntime.runMain(createPullProgram());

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
  parseDurationMs,
  remoteMcpConfigFromEnv,
  runPullDaemon,
  t3CliConfigFromEnv,
  t3CliHarnessLayer,
} from "@nestor/node-runtime";
import type {
  CommandRunner,
  OrchestratorAdapterError,
  OrchestratorHarness,
  PullDaemonOptions,
  PullDaemonTelemetryEvent,
} from "@nestor/node-runtime";
import { Console, Effect, Layer, Predicate } from "effect";

interface PullCliOptions {
  readonly help: boolean;
  readonly intervalRaw: string | undefined;
  readonly once: boolean;
  readonly orchestrator: string | undefined;
  readonly repo: string | undefined;
}

const HELP_TEXT = `Usage: pull.js [options]

Self-contained external Nestor pull service.

Options:
  --once                    Run one claim/dispatch cycle and exit (prints cycle JSON)
  --interval <duration>     Override poll interval (e.g. 500ms, 30s, 15m, 1h);
                            defaults to NESTOR_POLL_INTERVAL or nestor.config.get("schedules")
  --harness <name>          Orchestrator harness name (default: NESTOR_ORCHESTRATOR or "t3")
  --orchestrator <name>     Alias for --harness
  --repo <owner/name>       Restrict claim requests to one repository
  -h, --help                Show this help text`;

function readOptionalEnv(
  env: Readonly<Record<string, string | undefined>>,
  key: string
): string | undefined {
  const value = env[key];
  return Predicate.isString(value) && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function readNextValue(
  argv: readonly string[],
  index: number
): string | undefined {
  return argv[index + 1];
}

function parsePullCliArgs(argv: readonly string[]): PullCliOptions {
  let help = false;
  let once = false;
  let intervalRaw: string | undefined;
  let repo: string | undefined;
  let orchestrator: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) {
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--once") {
      once = true;
    } else if (arg === "--interval") {
      intervalRaw = readNextValue(argv, index);
      index += 1;
    } else if (arg.startsWith("--interval=")) {
      intervalRaw = arg.slice("--interval=".length);
    } else if (arg === "--repo") {
      repo = readNextValue(argv, index);
      index += 1;
    } else if (arg.startsWith("--repo=")) {
      repo = arg.slice("--repo=".length);
    } else if (arg === "--harness" || arg === "--orchestrator") {
      orchestrator = readNextValue(argv, index);
      index += 1;
    } else if (arg.startsWith("--harness=")) {
      orchestrator = arg.slice("--harness=".length);
    } else if (arg.startsWith("--orchestrator=")) {
      orchestrator = arg.slice("--orchestrator=".length);
    }
  }

  return { help, intervalRaw, once, orchestrator, repo };
}

const cliOptions = parsePullCliArgs(process.argv.slice(2));
const remoteConfig = remoteMcpConfigFromEnv(process.env);
const t3Config = t3CliConfigFromEnv(process.env);
const orchestratorName =
  cliOptions.orchestrator ??
  readOptionalEnv(process.env, "NESTOR_ORCHESTRATOR") ??
  "t3";
const intervalSource =
  cliOptions.intervalRaw ??
  readOptionalEnv(process.env, "NESTOR_POLL_INTERVAL");
const reposRoot =
  readOptionalEnv(process.env, "NESTOR_REPOS_ROOT") ??
  path.join(homedir(), "GitHub");

const harnessRegistry = new Map<
  string,
  Layer.Layer<OrchestratorHarness, never, CommandRunner>
>([["t3", t3CliHarnessLayer(t3Config)]]);

function logTelemetryEvent(
  once: boolean,
  event: PullDaemonTelemetryEvent
): Effect.Effect<void> {
  if (event.type === "tick") {
    return Console.log(JSON.stringify(once ? event.result : event));
  }
  return Console.error(JSON.stringify(event));
}

function createPullProgram(): Effect.Effect<
  void,
  OrchestratorAdapterError | NestorError
> {
  if (cliOptions.help) {
    return Console.log(HELP_TEXT);
  }

  let fixedPollIntervalMs: number | undefined;
  if (intervalSource !== undefined) {
    const parsed = parseDurationMs(intervalSource);
    if (parsed === null) {
      return Effect.fail(
        OrchestratorAdapterErrorSchema.make({
          message: `Invalid poll interval "${intervalSource}". Expected <integer>(ms|s|m|h), e.g. 30s or 15m.`,
        })
      );
    }
    fixedPollIntervalMs = parsed;
  }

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

  let daemonOptions: PullDaemonOptions = {
    failOnSingleCycleError: cliOptions.once,
    maxCycles: cliOptions.once ? 1 : null,
    onEvent: (event) => logTelemetryEvent(cliOptions.once, event),
    orchestratorName,
  };
  if (fixedPollIntervalMs !== undefined) {
    daemonOptions = { ...daemonOptions, fixedPollIntervalMs };
  }
  if (cliOptions.repo !== undefined) {
    daemonOptions = { ...daemonOptions, repo: cliOptions.repo };
  }

  return runPullDaemon(daemonOptions).pipe(
    Effect.provide(runtimeLayer),
    Effect.asVoid
  );
}

NodeRuntime.runMain(createPullProgram());

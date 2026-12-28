import { homedir } from "node:os";
import path from "node:path";

import { NodeRuntime } from "@effect/platform-node";
import { NestorControlPlane } from "@nestor/acidcat/nestor";
import type { NestorError } from "@nestor/acidcat/nestor";
import {
  DEFAULT_CONVENTIONS_CONFIG,
  parseConventionsConfig,
} from "@nestor/acidcat/nestor-control-plane";
import { parseModelsConfig } from "@nestor/acidcat/nestor-queue";
import {
  OrchestratorAdapterErrorSchema,
  CommandRunner,
  acceptsWork,
  deliverBriefing,
  readBriefing,
  readDecisions,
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
  OrchestratorAdapterError,
  OrchestratorHarness,
  PullDaemonOptions,
  PullDaemonTelemetryEvent,
} from "@nestor/node-runtime";
import { Console, Effect, Layer, Predicate, Result } from "effect";

interface PullCliOptions {
  readonly inbox: boolean;
  readonly jobId: string | undefined;
  readonly briefingOnly: boolean;
  readonly error: string | undefined;
  readonly help: boolean;
  readonly intervalRaw: string | undefined;
  readonly once: boolean;
  readonly orchestrator: string | undefined;
  readonly repo: string | undefined;
}

const HELP_TEXT = `Usage: pull.js [options]

Self-contained external Nestor pull service.

Options:
  --briefing-only           Print one --repo report, or deliver decisions to NESTOR_BRIEFING_THREAD.
  --inbox                   Route decisions to T3 for --repo or all enabled projects. Never claims work.
  --once                    Run one claim/dispatch cycle and exit (prints cycle JSON)
  --interval <duration>     Override poll interval (e.g. 500ms, 30s, 15m, 1h);
                            defaults to NESTOR_POLL_INTERVAL or nestor.config.get("schedules")
  --harness <name>          Orchestrator harness name (default: NESTOR_ORCHESTRATOR or "t3")
  --orchestrator <name>     Alias for --harness
  --repo <owner/name>       Restrict claim requests to one repository
  --job <id>                Claim only this queued job (requires --once and --repo)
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

const FLAG_KEYS = new Map<
  string,
  "intervalRaw" | "orchestrator" | "repo" | "jobId"
>([
  ["--harness", "orchestrator"],
  ["--interval", "intervalRaw"],
  ["--orchestrator", "orchestrator"],
  ["--repo", "repo"],
  ["--job", "jobId"],
]);

function readFlagValue(argv: readonly string[], index: number): string | null {
  const next = argv[index + 1];
  return next !== undefined && !next.startsWith("-") ? next : null;
}

interface ParsedFlagToken {
  readonly inlineValue: string | undefined;
  readonly name: string;
}

function splitFlagAndInlineValue(arg: string): ParsedFlagToken {
  const equalsIndex = arg.indexOf("=");
  if (equalsIndex === -1) {
    return { inlineValue: undefined, name: arg };
  }
  return {
    inlineValue: arg.slice(equalsIndex + 1),
    name: arg.slice(0, equalsIndex),
  };
}

function parsePullCliArgs(argv: readonly string[]): PullCliOptions {
  const parsed = new Map<
    "intervalRaw" | "orchestrator" | "repo" | "jobId",
    string
  >();
  let help = false;
  let inbox = false;
  let briefingOnly = false;
  let once = false;
  let error: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) {
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--inbox") {
      inbox = true;
      briefingOnly = true;
      continue;
    }
    if (arg === "--briefing-only") {
      briefingOnly = true;
      continue;
    }
    if (arg === "--once") {
      once = true;
      continue;
    }
    const { inlineValue, name } = splitFlagAndInlineValue(arg);
    const key = FLAG_KEYS.get(name);
    if (key === undefined) {
      error ??= `Unknown argument "${arg}". Run with --help for usage.`;
      continue;
    }
    if (inlineValue !== undefined) {
      if (inlineValue.length === 0) {
        error ??= `Flag "${name}=" requires a non-empty value.`;
      } else {
        parsed.set(key, inlineValue);
      }
      continue;
    }
    const nextValue = readFlagValue(argv, index);
    if (nextValue === null) {
      error ??= `Flag "${name}" requires a value.`;
    } else {
      parsed.set(key, nextValue);
      index += 1;
    }
  }

  return {
    jobId: parsed.get("jobId"),
    briefingOnly,
    inbox,
    error,
    help,
    intervalRaw: parsed.get("intervalRaw"),
    once,
    orchestrator: parsed.get("orchestrator"),
    repo: parsed.get("repo"),
  };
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
  if (cliOptions.error !== undefined) {
    return Effect.fail(
      OrchestratorAdapterErrorSchema.make({
        message: cliOptions.error,
      })
    );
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

  if (cliOptions.jobId !== undefined) {
    if (
      !cliOptions.once ||
      cliOptions.briefingOnly ||
      cliOptions.repo === undefined
    ) {
      return Effect.fail(
        OrchestratorAdapterErrorSchema.make({
          message: "--job requires --once and --repo in dispatch mode.",
        })
      );
    }
    daemonOptions = { ...daemonOptions, jobId: cliOptions.jobId };
  }
  if (cliOptions.briefingOnly) {
    const { repo } = cliOptions;
    const threadId = readOptionalEnv(process.env, "NESTOR_BRIEFING_THREAD");
    if (repo === undefined && (!cliOptions.inbox || threadId !== undefined)) {
      return Effect.fail(
        OrchestratorAdapterErrorSchema.make({
          message:
            "A printed report or pinned thread requires --repo owner/name.",
        })
      );
    }
    const briefingOnly = Effect.gen(function* () {
      if (!cliOptions.inbox && threadId === undefined && repo !== undefined) {
        return yield* Console.log(yield* readBriefing(repo));
      }
      const plane = yield* NestorControlPlane;
      const inventory = yield* plane.inventoryList({ enabledOnly: true });
      const repos = inventory.items.filter(
        (item) =>
          item.enabled &&
          (repo === undefined || item.repo.toLowerCase() === repo.toLowerCase())
      );
      if (repo !== undefined && repos.length === 0) {
        return yield* Effect.fail(
          OrchestratorAdapterErrorSchema.make({
            message: `No enabled Nestor policy for ${repo}.`,
          })
        );
      }
      const runner = yield* CommandRunner;
      const models = yield* plane.configGet({ key: "models" });
      const conventionsResponse = yield* Effect.result(
        plane.configGet({ key: "conventions" })
      );
      // BOUNDARY: Worker model configuration controls the available T3 providers.
      const routing = yield* Effect.try({
        try: () =>
          parseModelsConfig(
            models.entries.find((entry) => entry.key === "models")?.value ??
              null
          ),
        catch: () =>
          OrchestratorAdapterErrorSchema.make({
            message: "Invalid inbox model configuration.",
          }),
      });
      const conventions = (() => {
        if (Result.isFailure(conventionsResponse)) {
          return DEFAULT_CONVENTIONS_CONFIG;
        }
        const value =
          conventionsResponse.success.entries.find(
            (entry) => entry.key === "conventions"
          )?.value ?? null;
        try {
          return parseConventionsConfig(value);
        } catch {
          return DEFAULT_CONVENTIONS_CONFIG;
        }
      })();
      const deliver = (project: (typeof repos)[number]) =>
        Effect.gen(function* () {
          const {
            repo: slug,
            effectiveTier,
            blueprint,
            upstreamSource,
          } = project;
          const decisions = acceptsWork(project)
            ? yield* readDecisions(slug)
            : [];
          const delivery = yield* deliverBriefing(runner, t3Config, {
            conventions,
            directory: path.join(
              process.env.XDG_STATE_HOME ??
                path.join(homedir(), ".local/state"),
              "nestor",
              "inboxes"
            ),
            reposRoot,
            repo: slug,
            effectiveTier,
            blueprint,
            upstreamSource: upstreamSource ?? null,
            candidates: [...routing.impl, ...routing.review],
            decisions,
            threadId,
          });
          yield* Console.log(`${slug} ${delivery}`);
        }).pipe(Effect.result);
      const results = yield* Effect.all(repos.map(deliver));
      for (const result of results) {
        if (Result.isFailure(result)) {
          return yield* Effect.fail(result.failure);
        }
      }
      return yield* Effect.void;
    }).pipe(Effect.provide(nodeCommandRunnerLayer));
    daemonOptions = { ...daemonOptions, briefingOnly };
  }
  return runPullDaemon(daemonOptions).pipe(
    Effect.provide(runtimeLayer),
    Effect.asVoid
  );
}

NodeRuntime.runMain(createPullProgram());

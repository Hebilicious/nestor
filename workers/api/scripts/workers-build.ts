import { spawnSync } from "node:child_process";
import path from "node:path";

export type WorkersBuildMode = "build" | "deploy" | "full";

export interface PlannedBuildStep {
  readonly args: readonly string[];
  readonly command: string;
  readonly cwd: string;
  readonly envOverrides?: Readonly<Record<string, string>>;
  readonly id: string;
}

export interface WorkersBuildPlan {
  readonly dryRun: boolean;
  readonly help: boolean;
  readonly mode: WorkersBuildMode;
  readonly stage: string;
  readonly steps: readonly PlannedBuildStep[];
}

const VALID_STAGE_PATTERN = /^[A-Za-z0-9_-]+$/u;
const DEFAULT_STAGE = "live_heb";
const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

const HELP_TEXT = `Usage: node workers/api/scripts/workers-build.ts [options]

Run Workers Builds build and/or Alchemy deploy steps without proto or moon.

Options:
  --build-only   Run database prepare/generate and web UI build only
  --deploy-only  Run Alchemy Worker deploy only
  --dry-run      Print the planned steps as JSON and exit without executing
  -h, --help     Show this help message`;

export interface WorkersBuildCliOptions {
  readonly dryRun: boolean;
  readonly help: boolean;
  readonly mode: WorkersBuildMode;
}

function pickNonEmptyStage(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveStage(
  env: Readonly<Record<string, string | undefined>>
): string {
  const stage =
    pickNonEmptyStage(env.NESTOR_STAGE) ??
    pickNonEmptyStage(env.ALCHEMY_STAGE) ??
    DEFAULT_STAGE;
  if (!VALID_STAGE_PATTERN.test(stage)) {
    throw new Error(
      `Invalid Worker stage "${stage}". Expected [A-Za-z0-9_-]+.`
    );
  }
  return stage;
}

function resolveMode(argv: readonly string[]): WorkersBuildCliOptions {
  let buildOnly = false;
  let deployOnly = false;
  let dryRun = false;
  let help = false;

  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--build-only") {
      buildOnly = true;
    } else if (arg === "--deploy-only") {
      deployOnly = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else {
      throw new Error(
        `Unknown workers-build option "${arg}". Run with --help for usage.`
      );
    }
  }

  if (buildOnly && deployOnly) {
    throw new Error("Cannot pass both --build-only and --deploy-only.");
  }

  let mode: WorkersBuildMode = "full";
  if (buildOnly) {
    mode = "build";
  } else if (deployOnly) {
    mode = "deploy";
  }
  return { dryRun, help, mode };
}

/**
 * Resolve deterministic build and deploy command steps for Cloudflare Workers Builds
 * using workspace-local `.bin` executables (zero `proto`/`moon` runtime dependency).
 */
export function planWorkersBuildSteps(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  options: { readonly nodeExecutable?: string; readonly repoRoot?: string } = {}
): WorkersBuildPlan {
  const { dryRun, help, mode } = resolveMode(argv);
  const stage = resolveStage(env);
  const rootDir = options.repoRoot ?? REPO_ROOT;
  const nodeBin = options.nodeExecutable ?? process.execPath;

  const nestorDir = path.join(rootDir, "packages/nestor");
  const webDir = path.join(rootDir, "apps/web");
  const apiDir = path.join(rootDir, "workers/api");

  const steps: PlannedBuildStep[] = [];
  if (mode === "build" || mode === "full") {
    steps.push(
      {
        args: ["scripts/prepare-db.ts"],
        command: nodeBin,
        cwd: nestorDir,
        id: "nestor-db-prepare",
      },
      {
        args: [
          "generate",
          "typescript",
          "src/sql",
          "--out",
          "src/sql/generated.ts",
        ],
        command: path.join(nestorDir, "node_modules/.bin/reylo"),
        cwd: nestorDir,
        id: "nestor-db-generate",
      },
      {
        args: ["build"],
        command: path.join(webDir, "node_modules/.bin/vp"),
        cwd: webDir,
        id: "web-build",
      }
    );
  }

  if (mode === "deploy" || mode === "full") {
    steps.push({
      args: ["deploy", "--stage", stage, "--yes", "--no-input"],
      command: path.join(apiDir, "node_modules/.bin/alchemy"),
      cwd: apiDir,
      envOverrides: { NESTOR_STATE: "cloudflare" },
      id: "alchemy-deploy",
    });
  }

  return { dryRun, help, mode, stage, steps };
}

function executeStep(step: PlannedBuildStep): void {
  const result = spawnSync(step.command, [...step.args], {
    cwd: step.cwd,
    env:
      step.envOverrides === undefined
        ? process.env
        : { ...process.env, ...step.envOverrides },
    stdio: "inherit",
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `Workers build step "${step.id}" failed with exit code ${String(result.status ?? 1)}.`
    );
  }
}

function isExecutedAsEntrypoint(): boolean {
  const [, entry] = process.argv;
  return (
    entry !== undefined &&
    path.resolve(entry) === path.resolve(import.meta.filename)
  );
}

if (isExecutedAsEntrypoint()) {
  const plan = planWorkersBuildSteps(process.argv.slice(2), process.env);
  if (plan.help) {
    process.stdout.write(`${HELP_TEXT}\n`);
    process.exit(0);
  }
  if (plan.dryRun) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    process.exit(0);
  }
  for (const step of plan.steps) {
    executeStep(step);
  }
}

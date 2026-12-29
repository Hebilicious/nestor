import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { NodeRuntime } from "@effect/platform-node";
import {
  InventoryListOutputSchema,
  MetricsOverviewOutputSchema,
  NestorControlPlane,
  NestorStorageErrorSchema,
  parsePortfolioSeedJson,
  seedInitialPortfolio,
} from "@nestor/acidcat/nestor";
import type {
  PortfolioSeedFile,
  SeedPortfolioOptions,
} from "@nestor/acidcat/nestor";
import {
  nestorControlPlaneMcpLayer,
  remoteMcpConfigFromEnv,
} from "@nestor/node-runtime";
import type { RemoteMcpConfig } from "@nestor/node-runtime";
import { NESTOR_RPC_PATH } from "@nestor/rpc";
import type { NestorApi } from "@nestor/rpc";
import { newHttpBatchRpcSession } from "capnweb";
import { Data, Effect, Predicate, Schema } from "effect";

const EXPECTED_MCP_TOOL_NAMES = [
  "nestor_inventory_list",
  "nestor_inventory_sync",
  "nestor_policy_set",
  "nestor_metrics_overview",
  "nestor_metrics_collect",
  "nestor_compliance_audit",
  "nestor_sweep_run",
  "nestor_jobs_approve",
  "nestor_jobs_claim",
  "nestor_jobs_report",
  "nestor_digest_get",
  "nestor_digest_ack",
  "nestor_config_get",
  "nestor_config_set",
] as const;

const PROVIDER_SAFE_MCP_TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/u;

const MCP_PROTOCOL_VERSION = "2026-07-28";

const McpToolsListEnvelopeSchema = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.Struct({
      tools: Schema.Array(Schema.Struct({ name: Schema.String })),
    }),
  })
);

function storageAnswerSchema<Value>(output: Schema.Codec<Value, unknown>) {
  return Schema.Union([
    Schema.Struct({ ok: Schema.Literal(true), value: output }),
    Schema.Struct({
      error: NestorStorageErrorSchema,
      ok: Schema.Literal(false),
    }),
  ]);
}

const RpcInventoryAnswerSchema = storageAnswerSchema(InventoryListOutputSchema);
const RpcMetricsAnswerSchema = storageAnswerSchema(MetricsOverviewOutputSchema);

class LiveOpsError extends Data.TaggedError("LiveOpsError")<{
  readonly message: string;
}> {}

function toLiveOpsError(cause: unknown): LiveOpsError {
  if (
    Predicate.hasProperty(cause, "message") &&
    Predicate.isString(cause.message)
  ) {
    return new LiveOpsError({ message: cause.message });
  }
  if (
    Predicate.hasProperty(cause, "reason") &&
    Predicate.isString(cause.reason)
  ) {
    return new LiveOpsError({ message: cause.reason });
  }
  return new LiveOpsError({ message: String(cause) });
}

function readFlagValue(argv: readonly string[], flag: string): string | null {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === flag) {
      const next = argv[index + 1];
      return next !== undefined && !next.startsWith("-") ? next : null;
    }
    if (arg !== undefined && arg.startsWith(`${flag}=`)) {
      const value = arg.slice(flag.length + 1);
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

function loadPortfolioFile(
  filePath: string
): Effect.Effect<PortfolioSeedFile, LiveOpsError> {
  return Effect.tryPromise({
    catch: toLiveOpsError,
    try: async () => {
      const raw = await readFile(filePath, "utf-8");
      return parsePortfolioSeedJson(raw);
    },
  });
}

function baseOriginFromConfig(config: RemoteMcpConfig): string {
  return new URL(config.endpoint).origin;
}

function extractSseDataLine(bodyText: string): string {
  let lastData = "";
  for (const line of bodyText.split(/\r?\n/u)) {
    if (line.startsWith("data:")) {
      const payload = line.slice(5).trim();
      if (payload.length > 0 && payload !== "[DONE]") {
        lastData = payload;
      }
    }
  }
  return lastData;
}

async function readMcpJsonText(response: Response): Promise<string> {
  const contentType = (
    response.headers.get("Content-Type") ?? ""
  ).toLowerCase();
  const text = await response.text();
  return contentType.includes("text/event-stream")
    ? extractSseDataLine(text)
    : text;
}

interface HttpChecksReport {
  readonly mcpToolCount: number;
  readonly origin: string;
  readonly rpcInventoryCount: number;
  readonly uiHtmlLength: number;
  readonly unauthStatuses: Readonly<Record<string, number>>;
}

async function verifyHttpAndRpcSurface(
  config: RemoteMcpConfig,
  expectedInventoryCount: number,
  expectedOverviewRepos: number
): Promise<HttpChecksReport> {
  const origin = baseOriginFromConfig(config);

  const unauthChecks = await Promise.all([
    fetch(`${origin}/`, { method: "GET" }),
    fetch(`${origin}${NESTOR_RPC_PATH}`, { method: "POST" }),
    fetch(config.endpoint, {
      body: JSON.stringify({
        id: 1,
        jsonrpc: "2.0",
        method: "tools/list",
        params: {},
      }),
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
        "Mcp-Method": "tools/list",
      },
      method: "POST",
    }),
  ]);

  const unauthPaths = ["/", NESTOR_RPC_PATH, "/mcp"];
  const unauthEntries: [string, number][] = [];
  for (const [index, response] of unauthChecks.entries()) {
    const label = unauthPaths[index] ?? String(index);
    assert.equal(
      response.status,
      401,
      `Expected unauthenticated ${label} to return 401, got ${response.status}`
    );
    const challenge = response.headers.get("WWW-Authenticate") ?? "";
    assert.equal(
      challenge.includes("Bearer"),
      true,
      `Expected Bearer WWW-Authenticate header on ${label}`
    );
    unauthEntries.push([label, response.status]);
  }

  const uiResponse = await fetch(`${origin}/`, {
    headers: { Authorization: `Bearer ${config.bearerToken}` },
    method: "GET",
  });
  assert.equal(
    uiResponse.status,
    200,
    `Expected authenticated GET / to return 200, got ${uiResponse.status}`
  );
  const uiType = uiResponse.headers.get("Content-Type") ?? "";
  assert.equal(
    uiType.includes("text/html"),
    true,
    `Expected HTML response for /, got "${uiType}"`
  );
  const uiHtml = await uiResponse.text();
  assert.equal(
    uiHtml.includes('<div id="app">'),
    true,
    'Expected built SPA HTML containing <div id="app">'
  );

  const toolsResponse = await fetch(config.endpoint, {
    body: JSON.stringify({
      id: "verify-list",
      jsonrpc: "2.0",
      method: "tools/list",
      params: {
        _meta: {
          "io.modelcontextprotocol/clientCapabilities": {},
          "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL_VERSION,
        },
      },
    }),
    headers: {
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${config.bearerToken}`,
      "Content-Type": "application/json",
      "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
      "Mcp-Method": "tools/list",
    },
    method: "POST",
  });
  assert.equal(
    toolsResponse.status,
    200,
    `Expected authenticated MCP tools/list to return 200, got ${toolsResponse.status}`
  );
  const toolsJsonText = await readMcpJsonText(toolsResponse);
  // BOUNDARY: Decode remote MCP tools/list payload before asserting advertised capabilities.
  const decodedTools = Schema.decodeUnknownSync(McpToolsListEnvelopeSchema)(
    toolsJsonText
  );
  const advertisedNames = new Set(
    decodedTools.result.tools.map((entry) => entry.name)
  );
  for (const name of advertisedNames) {
    assert.match(
      name,
      PROVIDER_SAFE_MCP_TOOL_NAME,
      `Advertised MCP tool "${name}" violates provider-safe tool name pattern`
    );
  }
  for (const expectedName of EXPECTED_MCP_TOOL_NAMES) {
    assert.equal(
      advertisedNames.has(expectedName),
      true,
      `Missing expected MCP tool "${expectedName}"`
    );
  }

  const rpcEndpoint = `${origin}${NESTOR_RPC_PATH}`;
  const session = newHttpBatchRpcSession<NestorApi>(
    new Request(rpcEndpoint, {
      headers: {
        Authorization: `Bearer ${config.bearerToken}`,
        Origin: origin,
      },
      method: "POST",
    })
  );
  try {
    const [rawInventory, rawMetrics] = await Promise.all([
      session.inventoryList({}),
      session.metricsOverview({}),
    ]);
    // BOUNDARY: Decode capnweb /rpc answers against Nestor schemas.
    const rpcInventory = Schema.decodeUnknownSync(RpcInventoryAnswerSchema)(
      rawInventory
    );
    const rpcMetrics = Schema.decodeUnknownSync(RpcMetricsAnswerSchema)(
      rawMetrics
    );
    assert.equal(
      rpcInventory.ok,
      true,
      "Expected /rpc inventoryList to succeed"
    );
    assert.equal(
      rpcMetrics.ok,
      true,
      "Expected /rpc metricsOverview to succeed"
    );
    if (rpcInventory.ok) {
      assert.equal(
        rpcInventory.value.items.length,
        expectedInventoryCount,
        "Expected /rpc inventory count to match /mcp"
      );
    }
    if (rpcMetrics.ok) {
      assert.equal(
        rpcMetrics.value.repos.length,
        expectedOverviewRepos,
        "Expected /rpc metricsOverview count to match /mcp"
      );
    }
    return {
      mcpToolCount: advertisedNames.size,
      origin,
      rpcInventoryCount: rpcInventory.ok ? rpcInventory.value.items.length : 0,
      uiHtmlLength: uiHtml.length,
      unauthStatuses: Object.fromEntries(unauthEntries),
    };
  } finally {
    session[Symbol.dispose]();
  }
}

function requireConfigFromEnv(): Effect.Effect<RemoteMcpConfig, LiveOpsError> {
  return Effect.suspend(() => {
    const config = remoteMcpConfigFromEnv(process.env);
    if (config === null) {
      return Effect.fail(
        new LiveOpsError({
          message:
            "Missing valid HTTPS NESTOR_URL (or loopback http://localhost) and NESTOR_BEARER_TOKEN in environment.",
        })
      );
    }
    return Effect.succeed(config);
  });
}

function buildSeedOptionsFromFile(
  file: PortfolioSeedFile,
  base: {
    readonly overwriteConfig?: boolean;
    readonly overwriteExisting: boolean;
    readonly preserveRuntimeConfig?: boolean;
  }
): SeedPortfolioOptions {
  if (file.config === undefined) {
    return {
      ...base,
      repos: file.repos,
    };
  }
  return {
    ...base,
    configOverrides: file.config,
    repos: file.repos,
  };
}

function runSeedCommand(overwriteExisting: boolean, filePath: string | null) {
  return Effect.gen(function* () {
    const config = yield* requireConfigFromEnv();
    const portfolioFile =
      filePath === null ? null : yield* loadPortfolioFile(filePath);
    const options: SeedPortfolioOptions =
      portfolioFile === null
        ? { overwriteConfig: overwriteExisting, overwriteExisting }
        : buildSeedOptionsFromFile(portfolioFile, {
            overwriteConfig: false,
            overwriteExisting,
          });
    const result = yield* seedInitialPortfolio(options).pipe(
      Effect.provide(nestorControlPlaneMcpLayer(config)),
      Effect.mapError(toLiveOpsError)
    );
    process.stdout.write(
      `${JSON.stringify({
        action: "seed",
        configKeys: result.configKeys,
        enabledRepos: result.enabledRepos,
        endpoint: config.endpoint,
        seededRepos: result.seededRepos,
        skippedRepos: result.skippedRepos,
      })}\n`
    );
  });
}

function runVerifyCommand(liveSync: boolean, explicitRepo: string | null) {
  return Effect.gen(function* () {
    const config = yield* requireConfigFromEnv();
    const mcpChecks = yield* Effect.gen(function* () {
      const cp = yield* NestorControlPlane;
      const inventory = yield* cp.inventoryList({});
      const configEntries = yield* cp.configGet({});
      const overview = yield* cp.metricsOverview({});
      const digest = yield* cp.digestGet({});
      const compliance = yield* cp.complianceAudit({});

      const enabledRepos = inventory.items
        .filter((item) => item.enabled)
        .map((item) => item.repo)
        .toSorted();

      let syncReport: {
        readonly collectedRepos: number;
        readonly repo: string;
        readonly sweptRepos: number;
      } | null = null;
      if (liveSync) {
        const targetRepo = explicitRepo ?? enabledRepos[0] ?? null;
        if (targetRepo === null) {
          return yield* Effect.fail(
            new LiveOpsError({
              message:
                "Live sync requires --repo <owner/name> or at least one enabled repository in Nestor inventory.",
            })
          );
        }
        const metricsResult = yield* cp.metricsCollect({
          repo: targetRepo,
        });
        const sweepResult = yield* cp.sweepRun({
          dryRun: true,
          repo: targetRepo,
        });
        syncReport = {
          collectedRepos: metricsResult.collectedRepos,
          repo: targetRepo,
          sweptRepos: sweepResult.sweptRepos,
        };
      }

      return {
        complianceCount: compliance.items.length,
        configKeys: configEntries.entries.map((entry) => entry.key),
        digestTotalItems: digest.totalItems,
        enabledRepos,
        inventoryCount: inventory.items.length,
        overviewReposCount: overview.repos.length,
        syncReport,
      };
    }).pipe(
      Effect.provide(nestorControlPlaneMcpLayer(config)),
      Effect.mapError(toLiveOpsError)
    );

    const httpChecks = yield* Effect.tryPromise({
      catch: toLiveOpsError,
      try: async () =>
        await verifyHttpAndRpcSurface(
          config,
          mcpChecks.inventoryCount,
          mcpChecks.overviewReposCount
        ),
    });

    process.stdout.write(
      `${JSON.stringify({
        action: "verify",
        http: httpChecks,
        mcp: mcpChecks,
        ok: true,
      })}\n`
    );
  });
}

function runOnboardFleetCommand(
  filePath: string | null,
  apply: boolean,
  runSync: boolean
) {
  return Effect.gen(function* () {
    if (filePath === null) {
      return yield* Effect.fail(
        new LiveOpsError({
          message:
            "Missing --file <portfolio.json>. Copy portfolio.example.json and pass --file <path>.",
        })
      );
    }
    const portfolio = yield* loadPortfolioFile(filePath);
    const active = portfolio.repos
      .filter((entry) => entry.tier === "active")
      .map((entry) => entry.repo);
    const wip = portfolio.repos
      .filter((entry) => entry.tier === "wip")
      .map((entry) => entry.repo);
    const maintenance = portfolio.repos
      .filter((entry) => entry.tier === "maintenance")
      .map((entry) => entry.repo);
    const unmaintained = portfolio.repos
      .filter((entry) => entry.tier === "unmaintained")
      .map((entry) => entry.repo);
    const enabledCount = portfolio.repos.filter(
      (entry) => entry.enabled === true
    ).length;

    if (!apply) {
      process.stdout.write(
        `${JSON.stringify({
          action: "onboard-fleet",
          apply: false,
          enabledCount,
          file: filePath,
          passiveCount: portfolio.repos.length - enabledCount,
          reposByTier: {
            active,
            maintenance,
            unmaintained,
            wip,
          },
          totalRepos: portfolio.repos.length,
        })}\n`
      );
      return yield* Effect.void;
    }

    const config = yield* requireConfigFromEnv();
    const outcome = yield* Effect.gen(function* () {
      const seeded = yield* seedInitialPortfolio(
        buildSeedOptionsFromFile(portfolio, {
          overwriteConfig: false,
          overwriteExisting: true,
          preserveRuntimeConfig: portfolio.config === undefined,
        })
      );
      if (!runSync) {
        return { metrics: null, seeded, synced: null };
      }
      const cp = yield* NestorControlPlane;
      const synced = yield* cp.inventorySync({});
      const metrics = yield* cp.metricsCollect({});
      return { metrics, seeded, synced };
    }).pipe(
      Effect.provide(nestorControlPlaneMcpLayer(config)),
      Effect.mapError(toLiveOpsError)
    );

    process.stdout.write(
      `${JSON.stringify({
        action: "onboard-fleet",
        apply: true,
        endpoint: config.endpoint,
        file: filePath,
        metrics: outcome.metrics,
        seededRepos: outcome.seeded.seededRepos,
        synced: outcome.synced,
      })}\n`
    );
    return yield* Effect.void;
  });
}

function selectLiveOpsProgram(argv: readonly string[]) {
  const [subcommand] = argv;
  const filePath = readFlagValue(argv, "--file");
  const repo = readFlagValue(argv, "--repo");
  if (subcommand === "seed") {
    return runSeedCommand(argv.includes("--overwrite"), filePath);
  }
  if (subcommand === "verify") {
    return runVerifyCommand(argv.includes("--live-sync"), repo);
  }
  if (subcommand === "onboard-fleet") {
    return runOnboardFleetCommand(
      filePath,
      argv.includes("--apply"),
      argv.includes("--sync")
    );
  }
  return Effect.fail(
    new LiveOpsError({
      message:
        "Usage: node scripts/live-ops.ts <seed [--file <portfolio.json>] [--overwrite] | verify [--repo <owner/name>] [--live-sync] | onboard-fleet --file <portfolio.json> [--apply] [--sync]>",
    })
  );
}

const program = selectLiveOpsProgram(process.argv.slice(2));

NodeRuntime.runMain(program);

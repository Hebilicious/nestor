import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

import {
  NestorControlPlane,
  NestorStorageErrorSchema,
} from "@nestor/acidcat/nestor";
import type {
  ComplianceAuditOutput,
  ConfigGetOutput,
  DigestGetOutput,
  InventoryListOutput,
  MetricsOverviewOutput,
  ProjectDigestGroup,
  RepoInventoryEntry,
  RepoMetricsSummary,
} from "@nestor/acidcat/nestor";
import { edgeRpcResponse } from "@nestor/edge-runtime";
import { NESTOR_RPC_PATH } from "@nestor/rpc";
import { Effect, Layer, Predicate } from "effect";

const DIST_DIR = path.resolve(import.meta.dirname, "../apps/web/dist");

const CONTENT_TYPES = new Map<string, string>([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".js", "application/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
]);

const SEED_INVENTORY: readonly RepoInventoryEntry[] = [
  {
    blueprint: "heb-stack",
    docsRepo: null,
    effectiveTier: "active",
    enabled: true,
    readmeTemplate: null,
    repo: "Hebilicious/gommage",
    snapshot: {
      compliance: {
        blueprintDrift: false,
        hebRelease: true,
        readme: true,
        renovate: true,
        shaPinnedActions: true,
        skills: true,
      },
      defaultBranch: "main",
      isArchived: false,
      isMoonrepo: true,
      latestRelease: "v0.1.0",
      openIssues: 2,
      openPrs: 1,
      packages: [
        {
          dl30d: 1200,
          name: "@gommage/core",
          path: "packages/core/package.json",
          registry: "npm",
          version: "0.1.0",
        },
        {
          dl30d: 520,
          name: "@gommage/cli",
          path: "apps/cli/package.json",
          registry: "jsr",
          version: "0.1.0",
        },
      ],
      repo: "Hebilicious/gommage",
      stars: 18,
      syncedAt: "2026-12-08T00:00:00Z",
    },
    tier: "active",
  },
  {
    blueprint: "heb-stack",
    docsRepo: null,
    effectiveTier: "wip",
    enabled: false,
    readmeTemplate: null,
    repo: "Hebilicious/shelfkit",
    snapshot: {
      compliance: {
        blueprintDrift: false,
        hebRelease: false,
        readme: true,
        renovate: false,
        skills: true,
      },
      defaultBranch: "main",
      isArchived: false,
      isMoonrepo: true,
      latestRelease: null,
      openIssues: 8,
      openPrs: 1,
      packages: [
        {
          dl30d: 0,
          name: "shelfkit",
          path: "Cargo.toml",
          registry: "crates",
          version: "0.0.1",
        },
        {
          dl30d: 0,
          name: "shelfkit-py",
          path: "pyproject.toml",
          registry: "pypi",
          version: "0.0.1",
        },
      ],
      repo: "Hebilicious/shelfkit",
      stars: 0,
      syncedAt: "2026-12-08T00:00:00Z",
    },
    tier: "wip",
  },
  {
    blueprint: "nuxt-module",
    docsRepo: null,
    effectiveTier: "maintenance",
    enabled: false,
    readmeTemplate: null,
    repo: "Hebilicious/vue-query-nuxt",
    snapshot: {
      compliance: {
        blueprintDrift: true,
        hebRelease: true,
        readme: true,
        renovate: true,
        shaPinnedActions: false,
        skills: false,
      },
      defaultBranch: "main",
      isArchived: false,
      isMoonrepo: false,
      latestRelease: "v0.3.0",
      openIssues: 9,
      openPrs: 19,
      packages: [
        {
          dl30d: 9237,
          name: "@hebilicious/vue-query-nuxt",
          path: "package.json",
          registry: "npm",
          version: "0.3.0",
        },
      ],
      repo: "Hebilicious/vue-query-nuxt",
      stars: 110,
      syncedAt: "2026-12-08T00:00:00Z",
    },
    tier: "maintenance",
  },
  {
    blueprint: "ts-lib",
    docsRepo: null,
    effectiveTier: "unmaintained",
    enabled: false,
    readmeTemplate: null,
    repo: "Hebilicious/nuxtpress",
    snapshot: {
      compliance: {
        blueprintDrift: false,
        hebRelease: false,
        readme: true,
        renovate: true,
        skills: false,
      },
      defaultBranch: "main",
      isArchived: false,
      isMoonrepo: false,
      latestRelease: "v0.0.1",
      openIssues: 1,
      openPrs: 0,
      packages: [
        {
          dl30d: 23,
          name: "nuxtpress",
          path: "package.json",
          registry: "npm",
          version: "0.0.1",
        },
      ],
      repo: "Hebilicious/nuxtpress",
      stars: 2,
      syncedAt: "2026-12-08T00:00:00Z",
    },
    tier: "unmaintained",
  },
  {
    blueprint: null,
    docsRepo: null,
    effectiveTier: "archived",
    enabled: false,
    readmeTemplate: null,
    repo: "Hebilicious/authjs-nuxt",
    snapshot: {
      compliance: {
        blueprintDrift: false,
        hebRelease: false,
        readme: true,
        renovate: false,
        skills: false,
      },
      defaultBranch: "main",
      isArchived: true,
      isMoonrepo: false,
      latestRelease: "v0.3.5",
      openIssues: 38,
      openPrs: 6,
      packages: [
        {
          dl30d: 1500,
          name: "authjs-nuxt",
          path: "package.json",
          registry: "npm",
          version: "0.3.5",
        },
      ],
      repo: "Hebilicious/authjs-nuxt",
      stars: 243,
      syncedAt: "2026-12-08T00:00:00Z",
    },
    tier: "unmaintained",
  },
];

const SEED_OVERVIEW: MetricsOverviewOutput = {
  repos: SEED_INVENTORY.map((entry): RepoMetricsSummary => {
    const snap = entry.snapshot;
    const downloads30d =
      snap?.packages.reduce((sum, pkg) => sum + pkg.dl30d, 0) ?? 0;
    return {
      downloads30d,
      effectiveTier: entry.effectiveTier,
      openIssues: snap?.openIssues ?? 0,
      openPrs: snap?.openPrs ?? 0,
      packages: snap?.packages ?? [],
      repo: entry.repo,
      series: [],
      stars: snap?.stars ?? 0,
    };
  }),
  series: [
    {
      clones1d: 14,
      date: "2026-12-06",
      downloads1d: 390,
      downloads30d: 11_200,
      openIssues: 18,
      openPrs: 23,
      stars: 371,
      views1d: 82,
    },
    {
      clones1d: 18,
      date: "2026-12-07",
      downloads1d: 410,
      downloads30d: 12_100,
      openIssues: 15,
      openPrs: 22,
      stars: 372,
      views1d: 94,
    },
    {
      clones1d: 21,
      date: "2026-12-08",
      downloads1d: 445,
      downloads30d: 12_480,
      openIssues: 12,
      openPrs: 21,
      stars: 373,
      views1d: 105,
    },
  ],
  totals: {
    activeRepos: 1,
    automergedCount: 3,
    downloads30d: 12_480,
    openIssues: 12,
    stars: 373,
  },
};

const SEED_DIGEST_GROUPS: readonly ProjectDigestGroup[] = [
  {
    blocked: [],
    repo: "Hebilicious/gommage",
    shipped: [
      {
        headSha: "abc1234",
        id: "job-gommage-shipped",
        implModel: "claude-opus-5-5",
        kind: "renovate",
        orchestratorRef: "t3://thread/gommage-renovate",
        refNumber: 4,
        repo: "Hebilicious/gommage",
        reviewModel: "gpt-6.3-astra",
        shadowDecision: null,
        status: "automerged",
        summary: "Auto-merged minor dependency update",
        updatedAt: "2026-12-08T01:00:00Z",
      },
    ],
    worthReview: [
      {
        headSha: "def5678",
        id: "job-gommage-review",
        implModel: "gemini-4-neon",
        kind: "issue",
        orchestratorRef: "t3://thread/gommage-issue-7",
        refNumber: 7,
        repo: "Hebilicious/gommage",
        reviewModel: "gpt-6.3-astra",
        shadowDecision: null,
        status: "needs_review",
        summary: "Ready for review: support custom commit rules",
        updatedAt: "2026-12-08T01:10:00Z",
      },
    ],
  },
  {
    blocked: [
      {
        headSha: null,
        id: "job-vue-query-blocked",
        implModel: null,
        kind: "pr",
        orchestratorRef: null,
        refNumber: 12,
        repo: "Hebilicious/vue-query-nuxt",
        reviewModel: null,
        shadowDecision: null,
        status: "blocked",
        summary: "Waiting on upstream test matrix fix",
        updatedAt: "2026-12-08T01:15:00Z",
      },
    ],
    repo: "Hebilicious/vue-query-nuxt",
    shipped: [],
    worthReview: [],
  },
];

function unsupportedRpcCall() {
  return Effect.fail(
    NestorStorageErrorSchema.make({
      reason: "Not implemented in E2E fixture server.",
    })
  );
}

function createFixtureServices() {
  const acknowledgedRepos = new Set<string>();

  return Layer.succeed(
    NestorControlPlane,
    NestorControlPlane.of({
      complianceAudit: (): Effect.Effect<ComplianceAuditOutput> =>
        Effect.succeed({ items: [] }),
      configGet: (): Effect.Effect<ConfigGetOutput> =>
        Effect.succeed({ entries: [] }),
      configSet: unsupportedRpcCall,
      digestAck: (input) =>
        Effect.sync(() => {
          let count = 0;
          if (input.repo === undefined) {
            for (const group of SEED_DIGEST_GROUPS) {
              acknowledgedRepos.add(group.repo);
              count += 1;
            }
          } else {
            acknowledgedRepos.add(input.repo);
            count = 1;
          }
          return { acknowledged: count };
        }),
      digestGet: (input): Effect.Effect<DigestGetOutput> =>
        Effect.sync(() => {
          const projects = SEED_DIGEST_GROUPS.filter((group) => {
            if (input.repo !== undefined && group.repo !== input.repo) {
              return false;
            }
            if (
              input.includeSeen !== true &&
              acknowledgedRepos.has(group.repo)
            ) {
              return false;
            }
            return true;
          });
          const totalItems = projects.reduce(
            (sum, group) =>
              sum +
              group.shipped.length +
              group.worthReview.length +
              group.blocked.length,
            0
          );
          return { projects, totalItems };
        }),
      inventoryList: (input): Effect.Effect<InventoryListOutput> =>
        Effect.succeed({
          items: SEED_INVENTORY.filter((item) => {
            if (input.enabledOnly === true && !item.enabled) {
              return false;
            }
            if (input.tier !== undefined && item.effectiveTier !== input.tier) {
              return false;
            }
            return true;
          }),
        }),
      inventorySync: unsupportedRpcCall,
      jobsApprove: unsupportedRpcCall,
      jobsClaim: unsupportedRpcCall,
      jobsReport: unsupportedRpcCall,
      metricsCollect: unsupportedRpcCall,
      metricsOverview: () => Effect.succeed(SEED_OVERVIEW),
      policySet: unsupportedRpcCall,
      sweepRun: unsupportedRpcCall,
    })
  );
}

async function readBodyBytes(request: IncomingMessage): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of request) {
    if (chunk instanceof Uint8Array) {
      chunks.push(chunk);
    } else {
      chunks.push(Buffer.from(String(chunk)));
    }
  }
  return Buffer.concat(chunks);
}

function toHeaders(incoming: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(incoming.headers)) {
    if (Predicate.isString(value)) {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      headers.set(key, value.join(", "));
    }
  }
  return headers;
}

async function writeWebResponse(
  res: ServerResponse,
  webResponse: Response
): Promise<void> {
  res.statusCode = webResponse.status;
  for (const [key, value] of webResponse.headers.entries()) {
    res.setHeader(key, value);
  }
  const bytes = new Uint8Array(await webResponse.arrayBuffer());
  res.end(bytes);
}

async function readStaticAsset(pathname: string): Promise<{
  readonly bytes: Buffer;
  readonly contentType: string;
}> {
  const normalized = pathname === "/" ? "/index.html" : pathname;
  const candidate = path.resolve(DIST_DIR, normalized.replace(/^\/+/u, ""));
  if (candidate.startsWith(DIST_DIR)) {
    try {
      const bytes = await readFile(candidate);
      const ext = path.extname(candidate);
      return {
        bytes,
        contentType: CONTENT_TYPES.get(ext) ?? "application/octet-stream",
      };
    } catch {
      // Fall through to SPA index.html for client-side routes such as /repos.
    }
  }
  return {
    bytes: await readFile(path.join(DIST_DIR, "index.html")),
    contentType: "text/html; charset=utf-8",
  };
}

const port = Number(process.env.NESTOR_PORT ?? "4173");
const services = createFixtureServices();

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const host = req.headers.host ?? `localhost:${String(port)}`;
  const url = new URL(req.url ?? "/", `http://${host}`);

  if (url.pathname === "/healthz") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("ok");
    return;
  }

  if (url.pathname === NESTOR_RPC_PATH) {
    const init: RequestInit = {
      headers: toHeaders(req),
      method: req.method ?? "GET",
    };
    if (req.method !== "GET" && req.method !== "HEAD") {
      init.body = Buffer.from(await readBodyBytes(req));
    }
    const webRes = await edgeRpcResponse(new Request(url.href, init), {
      origin: url.origin,
      services,
    });
    await writeWebResponse(res, webRes);
    return;
  }

  const asset = await readStaticAsset(url.pathname);
  res.writeHead(200, { "Content-Type": asset.contentType });
  res.end(asset.bytes);
}

const server = createServer((req, res) => {
  handleRequest(req, res).catch(() => {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Fixture server error");
  });
});

server.listen(port, "127.0.0.1", () => {
  process.stdout.write(
    `Nestor mocked Web UI running at http://127.0.0.1:${String(port)}\n`
  );
});

function shutdown(): void {
  server.close(() => {
    process.exit(0);
  });
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

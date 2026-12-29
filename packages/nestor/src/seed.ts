import { Effect } from "effect";
import type { Schema } from "effect";

import {
  DEFAULT_AUTOMERGE_CONFIG,
  DEFAULT_CLASSIFIER_CONFIG,
} from "./classifier.ts";
import type {
  ModelCandidate,
  NestorStorageError,
  NestorValidationError,
  PolicySetInput,
  RuntimeConfigKey,
} from "./contracts.ts";
import {
  DEFAULT_CONVENTIONS_CONFIG,
  conventionsConfigToJson,
} from "./conventions.ts";
import { DEFAULT_MODELS_CONFIG } from "./model-routing.ts";
import { DEFAULT_SCHEDULES_CONFIG } from "./schedule.ts";
import { NestorControlPlane } from "./service.ts";
import type { SyncStoreTx } from "./store.ts";

export type SeedPortfolioProfile = "fleet" | "pilot";

/**
 * Initial 29 managed non-archived repositories from `prd/nestor.md` §2.
 * `Hebilicious/gommage` (Pilot Phase 1) and `Hebilicious/vue-query-nuxt` (Pilot Phase 2)
 * start with `enabled: true`.
 */
export const INITIAL_PORTFOLIO_SEEDS: readonly PolicySetInput[] = [
  // Active (8)
  {
    blueprint: "heb-stack",
    enabled: true,
    repo: "Hebilicious/gommage",
    tier: "active",
  },
  {
    blueprint: "heb-stack",
    enabled: false,
    repo: "Hebilicious/acidcat",
    tier: "active",
  },
  {
    blueprint: "heb-stack",
    enabled: false,
    repo: "Hebilicious/cssforge",
    tier: "active",
  },
  {
    blueprint: "heb-stack",
    enabled: false,
    repo: "Hebilicious/vaporpress",
    tier: "active",
  },
  {
    blueprint: "heb-stack",
    enabled: false,
    repo: "Hebilicious/joki-ui",
    tier: "active",
  },
  {
    blueprint: "heb-stack",
    enabled: false,
    repo: "Hebilicious/quadratique",
    tier: "active",
  },
  {
    blueprint: "heb-stack",
    enabled: false,
    repo: "Hebilicious/heb-stack",
    tier: "active",
  },
  {
    blueprint: null,
    enabled: false,
    repo: "Hebilicious/renovate-config",
    tier: "active",
  },

  // WIP (1)
  {
    blueprint: "heb-stack",
    enabled: false,
    repo: "Hebilicious/shelfkit",
    tier: "wip",
  },

  // Maintenance (16)
  {
    blueprint: "nuxt-module",
    enabled: true,
    overrides: { summarizeExternalPrs: true },
    repo: "Hebilicious/vue-query-nuxt",
    tier: "maintenance",
  },
  {
    blueprint: "nuxt-module",
    enabled: false,
    repo: "Hebilicious/server-block-nuxt",
    tier: "maintenance",
  },
  {
    blueprint: "nuxt-module",
    enabled: false,
    repo: "Hebilicious/form-actions-nuxt",
    tier: "maintenance",
  },
  {
    blueprint: "ts-lib",
    enabled: false,
    repo: "Hebilicious/vue-switch-match",
    tier: "maintenance",
  },
  {
    blueprint: "nuxt-module",
    enabled: false,
    repo: "Hebilicious/dom-snapshot-nuxt",
    tier: "maintenance",
  },
  {
    blueprint: "nuxt-module",
    enabled: false,
    repo: "Hebilicious/nuxt-module-template",
    tier: "maintenance",
  },
  {
    blueprint: "rust-cli",
    enabled: false,
    repo: "Hebilicious/proto-plugins",
    tier: "maintenance",
  },
  {
    blueprint: "ts-lib",
    enabled: false,
    repo: "Hebilicious/wrangler-builds",
    tier: "maintenance",
  },
  {
    blueprint: "ts-lib",
    enabled: false,
    repo: "Hebilicious/nitro-deploys",
    tier: "maintenance",
  },
  {
    blueprint: "ts-lib",
    enabled: false,
    repo: "Hebilicious/reproduire",
    tier: "maintenance",
  },
  {
    blueprint: "ts-lib",
    enabled: false,
    repo: "Hebilicious/detect-browser-es",
    tier: "maintenance",
  },
  {
    blueprint: "ts-lib",
    enabled: false,
    repo: "Hebilicious/ungraphql-parse-info",
    tier: "maintenance",
  },
  {
    blueprint: null,
    enabled: false,
    overrides: {
      upstreamSource: {
        kind: "copybara",
        path: "hebmedia/kodi-dual-subtitles/addon",
        publishSkill: ".agents/skills/publish/SKILL.md",
        repo: "Hebilicious/house",
      },
    },
    repo: "Hebilicious/kodi-dual-subtitles",
    tier: "maintenance",
  },
  {
    blueprint: "rust-cli",
    enabled: false,
    overrides: {
      upstreamSource: {
        kind: "copybara",
        path: "aircon",
        publishSkill: ".agents/skills/publish/SKILL.md",
        repo: "Hebilicious/house",
      },
    },
    repo: "Hebilicious/xiaomi-aircon",
    tier: "maintenance",
  },
  {
    blueprint: null,
    enabled: false,
    repo: "Hebilicious/talos-rpi5-radio",
    tier: "maintenance",
  },
  {
    blueprint: null,
    enabled: false,
    repo: "Hebilicious/nats-ml",
    tier: "maintenance",
  },

  // Unmaintained (4)
  {
    blueprint: "ts-lib",
    enabled: false,
    repo: "Hebilicious/mnemonic-to-private-key",
    tier: "unmaintained",
  },
  {
    blueprint: "ts-lib",
    enabled: false,
    repo: "Hebilicious/hebilicious-eslint",
    tier: "unmaintained",
  },
  {
    blueprint: "ts-lib",
    enabled: false,
    repo: "Hebilicious/nuxtpress",
    tier: "unmaintained",
  },
  {
    blueprint: "ts-lib",
    enabled: false,
    repo: "Hebilicious/serverless-esbuild-template",
    tier: "unmaintained",
  },
];

/**
 * Archived repositories derived from `repo_snapshots.is_archived` per `prd/nestor.md` §2.
 * Intentionally excluded from active automation policy seeds.
 */
export const INITIAL_ARCHIVED_REPOS = [
  "Hebilicious/authjs-nuxt",
  "Hebilicious/gatsby-remark-component",
] as const;

/**
 * Full 31-repository fleet rollout policies from `prd/nestor.md` §2:
 * enables all 25 active, wip, and maintenance repositories while keeping
 * unmaintained and derived archived repositories passive (`enabled: false`).
 */
export const FLEET_PORTFOLIO_SEEDS: readonly PolicySetInput[] = [
  ...INITIAL_PORTFOLIO_SEEDS.map((entry) => ({
    ...entry,
    enabled: entry.tier !== "unmaintained",
  })),
  ...INITIAL_ARCHIVED_REPOS.map((repo): PolicySetInput => ({
    blueprint: null,
    enabled: false,
    repo,
    tier: "unmaintained",
  })),
];

function candidateToJson(candidate: ModelCandidate): Schema.JsonObject {
  return {
    family: candidate.family,
    model: candidate.model,
    options: candidate.options,
    provider: candidate.provider,
  };
}

/** Pilot Phase 1 default `runtime_config` entries (`automerge.mode = "shadow"`). */
export const PILOT_RUNTIME_CONFIG: Readonly<
  Record<RuntimeConfigKey, Schema.JsonObject>
> = {
  automerge: {
    minConfidence: DEFAULT_AUTOMERGE_CONFIG.minConfidence,
    mode: DEFAULT_AUTOMERGE_CONFIG.mode,
  },
  classifier: {
    backend: DEFAULT_CLASSIFIER_CONFIG.backend,
    escalateBelowConfidence: DEFAULT_CLASSIFIER_CONFIG.escalateBelowConfidence,
    flashModel: DEFAULT_CLASSIFIER_CONFIG.flashModel,
    fullModel: DEFAULT_CLASSIFIER_CONFIG.fullModel,
    jevModel: DEFAULT_CLASSIFIER_CONFIG.jevModel,
  },
  conventions: conventionsConfigToJson(DEFAULT_CONVENTIONS_CONFIG),
  models: {
    impl: DEFAULT_MODELS_CONFIG.impl.map(candidateToJson),
    review: DEFAULT_MODELS_CONFIG.review.map(candidateToJson),
  },
  schedules: {
    laptopPollIntervalSeconds:
      DEFAULT_SCHEDULES_CONFIG.laptopPollIntervalSeconds,
    leaseReaperMinutes: DEFAULT_SCHEDULES_CONFIG.leaseReaperMinutes,
    metricsCollectHourUtc: DEFAULT_SCHEDULES_CONFIG.metricsCollectHourUtc,
    sweepIntervalMinutes: DEFAULT_SCHEDULES_CONFIG.sweepIntervalMinutes,
  },
};

export interface SeedPortfolioOptions {
  readonly overwriteExisting?: boolean;
  readonly preserveRuntimeConfig?: boolean;
  readonly profile?: SeedPortfolioProfile;
}

export interface SeedPortfolioResult {
  readonly configKeys: readonly RuntimeConfigKey[];
  readonly enabledRepos: readonly string[];
  readonly seededRepos: number;
  readonly skippedRepos: number;
}

const RUNTIME_CONFIG_KEYS: readonly RuntimeConfigKey[] = [
  "automerge",
  "classifier",
  "conventions",
  "models",
  "schedules",
];

function seedsForProfile(
  profile: SeedPortfolioProfile
): readonly PolicySetInput[] {
  return profile === "fleet" ? FLEET_PORTFOLIO_SEEDS : INITIAL_PORTFOLIO_SEEDS;
}

/**
 * Synchronously and idempotently seed managed repo policies and Pilot Phase 1
 * runtime config inside an active `SyncStoreTx` (e.g. `NestorDO` cold-start init).
 * Existing entries are preserved unless `overwriteExisting` is true.
 */
export function seedInitialPortfolioSync(
  tx: SyncStoreTx,
  nowIso: string,
  options: SeedPortfolioOptions = {}
): SeedPortfolioResult {
  const overwriteExisting = options.overwriteExisting === true;
  const preserveRuntimeConfig = options.preserveRuntimeConfig === true;
  const seeds = seedsForProfile(options.profile ?? "pilot");
  const existingRepos = new Set(tx.listRepoPolicies().map((item) => item.repo));
  const existingConfigKeys = new Set(
    tx.listRuntimeConfig().map((entry) => entry.key)
  );

  let seededRepos = 0;
  let skippedRepos = 0;

  for (const seed of seeds) {
    if (!overwriteExisting && existingRepos.has(seed.repo)) {
      skippedRepos += 1;
      continue;
    }
    tx.upsertRepoPolicy({
      blueprint: seed.blueprint ?? null,
      docsRepo: seed.docsRepo ?? null,
      enabled: seed.enabled ?? false,
      overrides: seed.overrides ?? {},
      readmeTemplate: seed.readmeTemplate ?? null,
      repo: seed.repo,
      tier: seed.tier,
      updatedAt: nowIso,
    });
    seededRepos += 1;
  }

  const writtenConfigKeys: RuntimeConfigKey[] = [];
  for (const key of RUNTIME_CONFIG_KEYS) {
    if (
      (preserveRuntimeConfig || !overwriteExisting) &&
      existingConfigKeys.has(key)
    ) {
      continue;
    }
    tx.upsertRuntimeConfig({
      key,
      updatedAt: nowIso,
      value: PILOT_RUNTIME_CONFIG[key],
    });
    writtenConfigKeys.push(key);
  }

  const enabledRepos = tx
    .listRepoPolicies()
    .filter((item) => item.enabled)
    .map((item) => item.repo);

  return {
    configKeys: writtenConfigKeys,
    enabledRepos,
    seededRepos,
    skippedRepos,
  };
}

/**
 * Idempotently seed managed repo policies (`pilot` or `fleet` profile) and runtime config
 * through `NestorControlPlane`. Existing entries are preserved unless `overwriteExisting` is true.
 */
export function seedInitialPortfolio(
  options: SeedPortfolioOptions = {}
): Effect.Effect<
  SeedPortfolioResult,
  NestorStorageError | NestorValidationError,
  NestorControlPlane
> {
  const overwriteExisting = options.overwriteExisting === true;
  const preserveRuntimeConfig = options.preserveRuntimeConfig === true;
  const seeds = seedsForProfile(options.profile ?? "pilot");
  return Effect.gen(function* () {
    const controlPlane = yield* NestorControlPlane;
    const existingInventory = yield* controlPlane.inventoryList({});
    const existingConfig = yield* controlPlane.configGet({});

    const existingRepos = new Set(
      existingInventory.items.map((item) => item.repo)
    );
    const existingConfigKeys = new Set(
      existingConfig.entries.map((entry) => entry.key)
    );

    let seededRepos = 0;
    let skippedRepos = 0;

    for (const seed of seeds) {
      if (!overwriteExisting && existingRepos.has(seed.repo)) {
        skippedRepos += 1;
        continue;
      }
      yield* controlPlane.policySet(seed);
      seededRepos += 1;
    }

    const writtenConfigKeys: RuntimeConfigKey[] = [];
    for (const key of RUNTIME_CONFIG_KEYS) {
      if (
        (preserveRuntimeConfig || !overwriteExisting) &&
        existingConfigKeys.has(key)
      ) {
        continue;
      }
      yield* controlPlane.configSet({
        key,
        value: PILOT_RUNTIME_CONFIG[key],
      });
      writtenConfigKeys.push(key);
    }

    const finalInventory = yield* controlPlane.inventoryList({
      enabledOnly: true,
    });

    return {
      configKeys: writtenConfigKeys,
      enabledRepos: finalInventory.items.map((item) => item.repo),
      seededRepos,
      skippedRepos,
    };
  });
}

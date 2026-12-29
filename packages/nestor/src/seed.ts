import { Effect, Schema } from "effect";

import {
  DEFAULT_AUTOMERGE_CONFIG,
  DEFAULT_CLASSIFIER_CONFIG,
} from "./classifier.ts";
import { PolicySetInputSchema } from "./contracts.ts";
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

export const PortfolioConfigOverridesSchema = Schema.Struct({
  automerge: Schema.optionalKey(Schema.JsonObject),
  classifier: Schema.optionalKey(Schema.JsonObject),
  conventions: Schema.optionalKey(Schema.JsonObject),
  models: Schema.optionalKey(Schema.JsonObject),
  schedules: Schema.optionalKey(Schema.JsonObject),
});

export const PortfolioSeedFileSchema = Schema.Struct({
  config: Schema.optionalKey(PortfolioConfigOverridesSchema),
  repos: Schema.Array(PolicySetInputSchema),
});
export type PortfolioSeedFile = typeof PortfolioSeedFileSchema.Type;

const PortfolioSeedJsonSchema = Schema.fromJsonString(PortfolioSeedFileSchema);

// BOUNDARY: Decode user-supplied portfolio JSON files with Effect Schema before seeding storage.
const decodePortfolioSeedJson = Schema.decodeUnknownSync(
  PortfolioSeedJsonSchema
);

export function parsePortfolioSeedJson(rawJson: string): PortfolioSeedFile {
  return decodePortfolioSeedJson(rawJson);
}

function candidateToJson(candidate: ModelCandidate): Schema.JsonObject {
  return {
    family: candidate.family,
    model: candidate.model,
    options: candidate.options,
    provider: candidate.provider,
  };
}

/** Default `runtime_config` entries (`automerge.mode = "shadow"`). */
export const DEFAULT_RUNTIME_CONFIG: Readonly<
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
  readonly configOverrides?: Partial<
    Record<RuntimeConfigKey, Schema.JsonObject>
  >;
  readonly overwriteConfig?: boolean;
  readonly overwriteExisting?: boolean;
  readonly preserveRuntimeConfig?: boolean;
  readonly repos?: readonly PolicySetInput[];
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

function resolveConfigWriteValue(
  key: RuntimeConfigKey,
  existingConfigKeys: ReadonlySet<RuntimeConfigKey>,
  options: {
    readonly configOverrides: SeedPortfolioOptions["configOverrides"];
    readonly overwriteConfig: boolean;
    readonly preserveRuntimeConfig: boolean;
  }
): Schema.JsonObject | null {
  const explicitOverride = options.configOverrides?.[key];
  if (explicitOverride !== undefined) {
    return options.preserveRuntimeConfig ? null : explicitOverride;
  }
  if (
    existingConfigKeys.has(key) &&
    (options.preserveRuntimeConfig || !options.overwriteConfig)
  ) {
    return null;
  }
  return DEFAULT_RUNTIME_CONFIG[key];
}

function resolveOverwriteConfigFlag(options: SeedPortfolioOptions): boolean {
  if (options.overwriteConfig !== undefined) {
    return options.overwriteConfig;
  }
  return (
    options.overwriteExisting === true && options.configOverrides === undefined
  );
}

/**
 * Synchronously and idempotently seed default runtime config (and optional repo policies)
 * inside an active `SyncStoreTx` (e.g. `NestorDO` cold-start init).
 * Existing repo entries are preserved unless `overwriteExisting` is true.
 * Explicit `configOverrides` keys apply unless `preserveRuntimeConfig` is true, while
 * omitted config keys stay untouched unless `overwriteConfig` is true.
 */
export function seedInitialPortfolioSync(
  tx: SyncStoreTx,
  nowIso: string,
  options: SeedPortfolioOptions = {}
): SeedPortfolioResult {
  const overwriteExisting = options.overwriteExisting === true;
  const overwriteConfig = resolveOverwriteConfigFlag(options);
  const preserveRuntimeConfig = options.preserveRuntimeConfig === true;
  const seeds = options.repos ?? [];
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
    const value = resolveConfigWriteValue(key, existingConfigKeys, {
      configOverrides: options.configOverrides,
      overwriteConfig,
      preserveRuntimeConfig,
    });
    if (value === null) {
      continue;
    }
    tx.upsertRuntimeConfig({
      key,
      updatedAt: nowIso,
      value,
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
 * Idempotently seed default runtime config and optional repository policies
 * through `NestorControlPlane`. Existing repo entries are preserved unless `overwriteExisting` is true.
 * Explicit `configOverrides` keys apply unless `preserveRuntimeConfig` is true, while
 * omitted config keys stay untouched unless `overwriteConfig` is true.
 */
export function seedInitialPortfolio(
  options: SeedPortfolioOptions = {}
): Effect.Effect<
  SeedPortfolioResult,
  NestorStorageError | NestorValidationError,
  NestorControlPlane
> {
  const overwriteExisting = options.overwriteExisting === true;
  const overwriteConfig = resolveOverwriteConfigFlag(options);
  const preserveRuntimeConfig = options.preserveRuntimeConfig === true;
  const seeds = options.repos ?? [];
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
      const value = resolveConfigWriteValue(key, existingConfigKeys, {
        configOverrides: options.configOverrides,
        overwriteConfig,
        preserveRuntimeConfig,
      });
      if (value === null) {
        continue;
      }
      yield* controlPlane.configSet({
        key,
        value,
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
